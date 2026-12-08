import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import sharp from 'sharp';
import { setup, teardown, newClient, staff, lastAudit, registerUser, ADMIN } from './helpers.js';
import { buildPosts, shareUrl } from '../../public/js/promo.js';

// ---- Заглушка Telegram Bot API: настоящий Telegram в тестах не трогаем ----
const TOKEN = '123456789:AAHfakeTokenForTestsOnly_abcdefghijklmn';
const tg = { sent: [], updates: [], failChat: null };
let server;

function startStub() {
  server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const m = /^\/bot([^/]+)\/(\w+)$/.exec(u.pathname);
      const reply = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (!m || m[1] !== TOKEN) return reply(401, { ok: false, description: 'Unauthorized' });
      const raw = Buffer.concat(chunks);
      const type = req.headers['content-type'] || '';
      const json = type.includes('json') ? JSON.parse(raw.toString() || '{}') : null;
      const field = (name) => {
        if (u.searchParams.has(name)) return u.searchParams.get(name);
        if (json) return json[name];
        const re = new RegExp(`name="${name}"\\r\\n\\r\\n([\\s\\S]*?)\\r\\n--`);
        return re.exec(raw.toString('latin1'))?.[1];
      };
      switch (m[2]) {
        case 'getMe': return reply(200, { ok: true, result: { id: 1, is_bot: true, username: 'zonart_test_bot', first_name: 'ZONART' } });
        case 'getUpdates': {
          const offset = json?.offset || 0;
          return reply(200, { ok: true, result: tg.updates.filter((u) => u.update_id >= offset) });
        }
        case 'sendPhoto':
        case 'sendMessage': {
          const chatId = field('chat_id');
          if (String(chatId) === tg.failChat) return reply(403, { ok: false, description: 'Forbidden: bot was kicked from the group chat' });
          const caption = m[2] === 'sendPhoto' ? field('caption') : field('text');
          tg.sent.push({ method: m[2], chatId: String(chatId), caption, multipart: !json, hasJpeg: raw.includes(Buffer.from([0xff, 0xd8, 0xff])), markup: field('reply_markup') });
          return reply(200, { ok: true, result: { message_id: tg.sent.length } });
        }
        default: return reply(404, { ok: false, description: 'Not Found' });
      }
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
}

let ctx, admin, agent, listingId;
before(async () => {
  const port = await startStub();
  process.env.TELEGRAM_API_URL = `http://127.0.0.1:${port}`;
  ctx = await setup();
  admin = await newClient(ctx.app, ADMIN);
  agent = await newClient(ctx.app, ctx.DEMO_AGENT);
  listingId = (await agent.get('/api/agent/listings')).body.items.find((l) => l.status === 'published').id;
});
after(async () => { server?.close(); await teardown(); });

const promote = (c, id, fields, image) => {
  let r = c.agent.post(`/api/agent/listings/${id}/promote`).set('X-CSRF-Token', c.csrf).set('X-Lang', 'ru');
  for (const [k, v] of Object.entries(fields)) r = r.field(k, typeof v === 'string' ? v : JSON.stringify(v));
  if (image) r = r.attach('image', image, 'card.jpg');
  return r;
};

describe('тексты объявлений', () => {
  const l = {
    id: 1, deal: 'rent', type: 'apartment', title_ru: 'Квартира <у парка>', title_ro: 'Apartament', district: 'Botanica',
    rooms: 2, area: 54, floor: 3, floors_total: 9, price: 450, currency: 'EUR', description_ru: 'Тихий двор. '.repeat(80),
  };
  const posts = buildPosts(l, { full_name: 'Elena Rusu', phone_code: '+373', phone: '69123456' }, { lang: 'ru', url: 'https://zonart.md/listing.html?id=1' });

  test('Telegram: HTML экранирован, подпись влезает в 1024 символа, есть цена, контакт и ссылка', () => {
    assert.match(posts.telegram, /<b>Квартира &lt;у парка&gt;<\/b>/);
    assert.match(posts.telegram, /450\s€\/мес/);
    assert.match(posts.telegram, /Elena Rusu · \+373 69123456/);
    assert.match(posts.telegram, /<a href="https:\/\/zonart\.md\/listing\.html\?id=1">/);
    assert.ok(posts.telegram.replace(/<[^>]+>/g, '').length <= 1024);
    assert.match(posts.telegram, /#ZONART/);
  });

  test('каждая сеть получает свой формат', () => {
    assert.match(posts.whatsapp, /^🏠 \*Квартира <у парка>\*/);
    assert.match(posts.instagram, /Ссылка — в профиле/);
    assert.ok(posts.tiktok.length < 300);
    assert.ok(!/</.test(posts.facebook.replace('<у парка>', '')), 'в Facebook без HTML');
    assert.match(shareUrl('whatsapp', 'a b', 'u'), /^https:\/\/wa\.me\/\?text=a%20b$/);
    assert.equal(shareUrl('instagram', 'x', 'u'), null);
  });
});

describe('Telegram-бот: настройка администратором', () => {
  test('без бота: реклама в Telegram возвращает понятную ошибку', async () => {
    const opts = await agent.get(`/api/agent/listings/${listingId}/promote`);
    assert.ok(opts.body.listing.title_ru && opts.body.agent.full_name);
    assert.ok(!('owner_contact' in opts.body.listing), 'служебные поля не отдаются');
    assert.equal(opts.body.configured, false);
    const r = await promote(agent, listingId, { targets: ['group'], lang: 'ru' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.results, [{ target: 'group', ok: false, error: 'tg_not_configured' }]);
    assert.match(r.body.messages.tg_not_configured, /не настроен/);
  });

  test('неверный токен отклоняется, верный сохраняется и в ответах не возвращается', async () => {
    assert.equal((await admin.put('/api/admin/telegram/token', { token: 'abc' })).status, 422);
    const bad = await admin.put('/api/admin/telegram/token', { token: '123456789:AAHwrongTokenForTestsOnly_abcdefghijk' });
    assert.equal(bad.body.error, 'tg_bad_token');
    tg.updates = [
      { update_id: 10, my_chat_member: { chat: { id: -1001, type: 'supergroup', title: 'ZONART Агенты' }, new_chat_member: { status: 'administrator' } } },
      { update_id: 11, message: { message_id: 1, chat: { id: 555, type: 'private', first_name: 'Sergiu', username: 'Rakhuba_S' }, from: { id: 555, username: 'Rakhuba_S' }, text: 'привет' } },
    ];
    const ok = await admin.put('/api/admin/telegram/token', { token: TOKEN });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.configured, true);
    assert.equal(ok.body.bot.username, 'zonart_test_bot');
    assert.ok(!JSON.stringify(ok.body).includes(TOKEN), 'токен не уходит в браузер');
    assert.deepEqual(ok.body.chats.map((c) => c.title), ['ZONART Агенты', 'Sergiu'], 'группы первыми, личный чат — для проверки');
    const log = await lastAudit(ctx.query, "entity='settings' AND field='telegram_bot'");
    assert.equal(log[0].new_value, '@zonart_test_bot');
    assert.ok(!JSON.stringify(log).includes(TOKEN), 'токена нет в журнале');
  });

  test('выбор общей группы и тестовое сообщение', async () => {
    const r = await admin.put('/api/admin/telegram/group', { chat_id: '-1001' });
    assert.equal(r.body.group.title, 'ZONART Агенты');
    assert.equal((await admin.put('/api/admin/telegram/group', { chat_id: '424242' })).status, 404, 'неизвестный чат не выбрать');
    assert.equal((await admin.post('/api/admin/telegram/test')).status, 200);
    assert.equal(tg.sent.at(-1).chatId, '-1001');
  });

  test('не администратор настройки не видит', async () => {
    assert.equal((await agent.get('/api/admin/telegram')).status, 403);
  });
});

describe('личный Telegram агента', () => {
  test('ссылка t.me/<бот>?start=<код>, после /start агент подключён', async () => {
    const link = await agent.post('/api/account/telegram/link');
    assert.equal(link.status, 200);
    const code = new URL(link.body.url).searchParams.get('start');
    assert.match(link.body.url, /^https:\/\/t\.me\/zonart_test_bot\?start=/);
    let chk = await agent.post('/api/account/telegram/check');
    assert.equal(chk.body.linked, false);
    tg.updates.push({ update_id: 12, message: { message_id: 2, chat: { id: 777, type: 'private', first_name: 'Elena' }, from: { id: 777, username: 'elena_agent' }, text: `/start ${code}` } });
    chk = await agent.post('/api/account/telegram/check');
    assert.deepEqual(chk.body, { linked: true, username: 'elena_agent' });
    assert.match(tg.sent.at(-1).caption, /(Telegram подключён|este conectat|is connected)/);
    assert.equal((await agent.get('/api/auth/me')).body.user.telegram.linked, true);
  });

  test('старый или чужой код не срабатывает', async () => {
    const u = await registerUser(ctx.app);
    assert.equal((await u.c.post('/api/account/telegram/link')).status, 403, 'покупателю не нужно');
    tg.updates.push({ update_id: 13, message: { message_id: 3, chat: { id: 888, type: 'private' }, from: { id: 888 }, text: '/start notarealcode123' } });
    await agent.post('/api/account/telegram/check');
    const { rows } = await ctx.query("SELECT count(*)::int AS n FROM users WHERE telegram_chat_id='888'");
    assert.equal(rows[0].n, 0);
  });
});

describe('кнопка «Рекламировать»', () => {
  test('в группу и себе: фото JPEG, подпись с ценой, кнопка-ссылка не шлётся на локальный адрес', async () => {
    tg.sent = [];
    const card = await sharp({ create: { width: 540, height: 675, channels: 3, background: '#203040' } }).png().toBuffer();
    const r = await promote(agent, listingId, { targets: ['group', 'me'], manual: ['facebook', 'whatsapp', 'bogus'], lang: 'ru' }, card);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.results.map((x) => [x.target, x.ok]), [['group', true], ['me', true]]);
    assert.deepEqual(tg.sent.map((s) => s.chatId), ['-1001', '777']);
    for (const s of tg.sent) {
      assert.equal(s.method, 'sendPhoto');
      assert.ok(s.hasJpeg, 'картинка перекодирована в JPEG');
      assert.match(s.caption, /💰/);
      assert.ok(!s.caption.includes('\r'), 'переводы строк без \\r');
      assert.match(s.caption, /Elena Rusu/);
      assert.equal(s.markup, undefined, 'APP_URL локальный — без inline-кнопки');
    }
    assert.match(r.body.url, new RegExp(`listing\\.html\\?id=${listingId}&lang=ru$`));
    const logs = await lastAudit(ctx.query, "entity='listing' AND entity_id=$1 AND action LIKE 'PROMOTE%'", [String(listingId)]);
    assert.deepEqual(logs.map((l) => `${l.action}:${l.field}`).sort(), ['PROMOTE:telegram_group', 'PROMOTE:telegram_me', 'PROMOTE_SHARE:networks']);
    assert.equal(logs.find((l) => l.action === 'PROMOTE_SHARE').new_value, 'facebook, whatsapp');
  });

  test('без картинки берётся обложка; ошибка Telegram видна по каждому адресату', async () => {
    tg.sent = [];
    tg.failChat = '-1001';
    const r = await promote(agent, listingId, { targets: ['group', 'me'], lang: 'ro' });
    tg.failChat = null;
    assert.deepEqual(r.body.results.map((x) => [x.target, x.ok, x.error]), [['group', false, 'tg_blocked'], ['me', true, undefined]]);
    assert.ok(tg.sent[0].hasJpeg, 'обложка из БД');
    assert.match(tg.sent[0].caption, /Detalii și foto/, 'текст на выбранном языке');
    const failed = await lastAudit(ctx.query, "action='PROMOTE_FAILED'");
    assert.match(failed[0].new_value, /kicked/);
  });

  test('чужую или скрытую карточку рекламировать нельзя', async () => {
    const other = await staff(ctx.app, admin, 'agent', 'Other Agent');
    assert.equal((await promote(other.c, listingId, { targets: ['group'] })).status, 403);
    await ctx.query("UPDATE listings SET status='hidden' WHERE id=$1", [listingId]);
    const r = await promote(agent, listingId, { targets: ['group'] });
    await ctx.query("UPDATE listings SET status='published' WHERE id=$1", [listingId]);
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'not_published');
    assert.equal((await promote(agent, listingId, {})).status, 422, 'ничего не выбрано');
  });

  test('страница объявления отдаёт превью для соцсетей', async () => {
    const r = await agent.get(`/listing.html?id=${listingId}&lang=ru`);
    assert.equal(r.status, 200);
    assert.match(r.text, /<meta property="og:title" content="[^"]+">/);
    assert.match(r.text, /<meta property="og:image" content="http:\/\/127\.0\.0\.1\/api\/photos\/\d+\.webp">/);
    assert.match(r.text, /og:description" content="[^"]*€/);
    const plain = await agent.get('/listing.html?id=999999');
    assert.ok(!plain.text.includes('og:title'), 'несуществующее объявление — обычная страница');
  });
});
