import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setup, teardown, newClient, registerUser, ADMIN } from './helpers.js';

// Заглушка MyMemory: «переводит», добавляя префикс языка, и запоминает запросы
const calls = [];
let mode = 'ok';
const stub = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://stub');
  const q = u.searchParams.get('q');
  const pair = u.searchParams.get('langpair');
  calls.push({ q, pair, bytes: Buffer.byteLength(q) });
  res.setHeader('Content-Type', 'application/json');
  if (mode === 'quota') return res.end(JSON.stringify({ responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY' }, responseStatus: 429, quotaFinished: true }));
  if (mode === 'down') { res.statusCode = 503; return res.end('{}'); }
  const to = pair.split('|')[1];
  res.end(JSON.stringify({ responseData: { translatedText: `[${to}] ${q.replace(/'/g, '&#39;')}` }, responseStatus: 200 }));
});

let ctx, agent;
before(async () => {
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  process.env.MYMEMORY_URL = `http://127.0.0.1:${stub.address().port}/get`;
  ctx = await setup();
  agent = await newClient(ctx.app, { email: ctx.DEMO_AGENT.email, password: ctx.DEMO_AGENT.password });
});
after(async () => { await teardown(); stub.close(); });

describe('автоперевод карточки объекта', () => {
  test('название с RU → RO и EN; сущности HTML раскодированы', async () => {
    calls.length = 0;
    mode = 'ok';
    const r = await agent.post('/api/agent/translate', { from: 'ru', to: ['ro', 'en'], fields: { title: "Квартира у парка 'Валя Морилор'" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.translations.ro.title, "[ro] Квартира у парка 'Валя Морилор'");
    assert.equal(r.body.translations.en.title, "[en] Квартира у парка 'Валя Морилор'");
    assert.deepEqual(calls.map((c) => c.pair).sort(), ['ru|en', 'ru|ro']);
  });

  test('длинное описание режется на части до 450 байт, абзацы и пустые строки сохраняются', async () => {
    calls.length = 0;
    const sentence = 'Просторная светлая квартира с ремонтом, мебелью и видом на парк. ';
    const para = sentence.repeat(20).trim();
    const text = `${para}\n\nВторой абзац.\nТретья строка.`;
    const r = await agent.post('/api/agent/translate', { from: 'ru', to: ['en'], fields: { description: text } });
    assert.equal(r.status, 200);
    const out = r.body.translations.en.description.split('\n');
    assert.equal(out.length, 4);
    assert.equal(out[1], '');
    assert.equal(out[2], '[en] Второй абзац.');
    assert.ok(calls.length >= 4, `частей: ${calls.length}`);
    assert.ok(calls.every((c) => c.bytes <= 450), 'каждая часть ≤ 450 байт');
  });

  test('повтор того же текста берётся из кэша', async () => {
    await agent.post('/api/agent/translate', { from: 'ro', to: ['en'], fields: { title: 'Casă cu grădină' } });
    calls.length = 0;
    const r = await agent.post('/api/agent/translate', { from: 'ro', to: ['en'], fields: { title: 'Casă cu grădină' } });
    assert.equal(r.body.translations.en.title, '[en] Casă cu grădină');
    assert.equal(calls.length, 0);
  });

  test('лимит MyMemory исчерпан → 429 с понятным текстом; сервис недоступен → 502', async () => {
    mode = 'quota';
    let r = await agent.post('/api/agent/translate', { from: 'en', to: ['ro'], fields: { title: 'Quota test one' } });
    assert.equal(r.status, 429);
    assert.equal(r.body.error, 'translate_quota');
    assert.match(r.body.message, /лимит/i);
    mode = 'down';
    r = await agent.post('/api/agent/translate', { from: 'en', to: ['ro'], fields: { title: 'Down test two' } });
    assert.equal(r.status, 502);
    assert.equal(r.body.error, 'translate_failed');
    mode = 'ok';
  });

  test('проверка запроса: языки, пустой текст', async () => {
    const bad = [
      { from: 'de', to: ['ro'], fields: { title: 'x' } },
      { from: 'ro', to: ['ro'], fields: { title: 'x' } },
      { from: 'ro', to: [], fields: { title: 'x' } },
      { from: 'ro', to: ['en'], fields: { title: '   ' } },
      { from: 'ro', to: ['en'], fields: { notes: 'служебное' } },
    ];
    for (const body of bad) assert.equal((await agent.post('/api/agent/translate', body)).status, 422, JSON.stringify(body));
  });

  test('переводить могут агент и админ, но не обычный пользователь и не гость', async () => {
    const admin = await newClient(ctx.app, ADMIN);
    assert.equal((await admin.post('/api/agent/translate', { from: 'ro', to: ['en'], fields: { title: 'Teren' } })).status, 200);
    const u = await registerUser(ctx.app);
    assert.equal((await u.c.post('/api/agent/translate', { from: 'ro', to: ['en'], fields: { title: 'Teren' } })).status, 403);
    const guest = await newClient(ctx.app);
    assert.equal((await guest.post('/api/agent/translate', { from: 'ro', to: ['en'], fields: { title: 'Teren' } })).status, 401);
  });
});
