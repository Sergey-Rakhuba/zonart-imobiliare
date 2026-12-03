import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { setup, teardown, client, newClient, registerUser, staff, ADMIN, lastAudit } from './helpers.js';

let ctx, anon, agentA, agentB, admin, listingA, user;

before(async () => {
  ctx = await setup();
  anon = await client(ctx.app).init();
  admin = await newClient(ctx.app, ADMIN);
  agentA = await newClient(ctx.app, { email: ctx.DEMO_AGENT.email, password: ctx.DEMO_AGENT.password });
  agentB = (await staff(ctx.app, admin, 'agent', 'Agent Doi')).c;
  user = (await registerUser(ctx.app)).c;
  listingA = (await anon.get('/api/listings?per_page=1')).body.items[0];
});
after(teardown);

async function lead(kind, name = 'Client Test') {
  const r = await anon.post('/api/leads', { listing_id: listingA.id, kind, name, phone: '069555444' });
  assert.equal(r.status, 201);
  return r.body.id;
}

describe('права', () => {
  test('гость и пользователь не попадают в API агента; отказ пишется как DENIED', async () => {
    assert.equal((await anon.get('/api/agent/leads')).status, 401);
    const r = await user.get('/api/agent/leads');
    assert.equal(r.status, 403);
    const me = (await user.get('/api/auth/me')).body.user;
    const logs = await lastAudit(ctx.query, `action='DENIED' AND actor_id=$1`, [me.id]);
    assert.ok(logs.length >= 1);
  });

  test('агент видит только свои заявки', async () => {
    const id = await lead('presentation');
    const a = await agentA.get('/api/agent/leads?status=new');
    assert.ok(a.body.items.some((x) => x.id === id));
    const b = await agentB.get('/api/agent/leads?status=new');
    assert.ok(!b.body.items.some((x) => x.id === id));
  });

  test('попытка открыть чужое → 403 и DENIED в журнале', async () => {
    const id = await lead('consultation');
    const bId = (await agentB.get('/api/auth/me')).body.user.id;
    const checks = [
      () => agentB.get(`/api/agent/leads/${id}`),
      () => agentB.post(`/api/agent/leads/${id}/reject`, { comment: 'чужая' }),
      () => agentB.get(`/api/agent/listings/${listingA.id}`),
      () => agentB.patch(`/api/agent/listings/${listingA.id}`, { price: 1 }),
      () => agentB.del(`/api/agent/listings/${listingA.id}`),
    ];
    for (const fn of checks) assert.equal((await fn()).status, 403);
    const logs = await lastAudit(ctx.query, `action='DENIED' AND actor_id=$1`, [bId]);
    assert.ok(logs.length >= checks.length, `DENIED: ${logs.length}`);
    // данные не изменились
    const still = await ctx.query('SELECT status FROM leads WHERE id=$1', [id]);
    assert.equal(still.rows[0].status, 'new');
  });
});

describe('задачи и календарь', () => {
  test('запись в календарь требует комментарий, дату и длительность', async () => {
    const id = await lead('presentation');
    const r = await agentA.post(`/api/agent/leads/${id}/schedule`, {});
    assert.equal(r.status, 422);
    assert.ok(r.body.fields.comment && r.body.fields.starts_at && r.body.fields.duration_min);
  });

  test('заявка → календарь → перенос №1 и №2 → «Состоялся» → изменить нельзя', async () => {
    const id = await lead('buy', 'Buyer One');
    const start = new Date(Date.now() + 2 * 864e5).toISOString();
    const s = await agentA.post(`/api/agent/leads/${id}/schedule`, { comment: 'Позвонить заранее', starts_at: start, duration_min: 45 });
    assert.equal(s.status, 201);
    const evId = s.body.event_id;
    // повторно обработать заявку нельзя
    assert.equal((await agentA.post(`/api/agent/leads/${id}/reject`, { comment: 'x' })).status, 409);
    const ev = await agentA.get(`/api/agent/events/${evId}`);
    assert.equal(ev.body.kind, 'buy');
    assert.equal(ev.body.duration_min, 45);
    // перенос без причины — ошибка
    assert.equal((await agentA.post(`/api/agent/events/${evId}/reschedule`, { starts_at: start })).status, 422);
    const m1 = await agentA.post(`/api/agent/events/${evId}/reschedule`, { starts_at: new Date(Date.now() + 3 * 864e5).toISOString(), reason: 'Клиент заболел' });
    assert.equal(m1.body.reschedule_count, 1);
    const m2 = await agentA.post(`/api/agent/events/${evId}/reschedule`, { starts_at: new Date(Date.now() + 4 * 864e5).toISOString(), reason: 'Владелец занят', duration_min: 60 });
    assert.equal(m2.body.reschedule_count, 2);
    const hist = await agentA.get(`/api/agent/events/${evId}`);
    assert.deepEqual(hist.body.reschedules.map((r) => r.n), [1, 2]);
    assert.equal(hist.body.reschedules[1].reason, 'Владелец занят');
    assert.equal(hist.body.duration_min, 60);
    // итог без комментария нельзя
    assert.equal((await agentA.post(`/api/agent/events/${evId}/complete`, { result: 'done' })).status, 422);
    assert.equal((await agentA.post(`/api/agent/events/${evId}/complete`, { result: 'done', comment: 'Подписали предварительный договор' })).status, 200);
    // закрытая запись не меняется
    assert.equal((await agentA.post(`/api/agent/events/${evId}/reschedule`, { starts_at: start, reason: 'ещё раз' })).status, 409);
    assert.equal((await agentA.post(`/api/agent/events/${evId}/complete`, { result: 'failed', comment: 'x' })).status, 409);
    // журнал: перенос с пометкой
    const logs = await lastAudit(ctx.query, `entity='calendar_event' AND entity_id=$1 AND action='RESCHEDULE'`, [String(evId)]);
    assert.equal(logs.length, 2);
    assert.ok(logs.some((l) => l.new_value.includes('перенос №2')));
    // чужой агент не видит событие
    assert.equal((await agentB.get(`/api/agent/events/${evId}`)).status, 403);
  });

  test('перенос на прошедшие дату и время запрещён, запись не меняется', async () => {
    const id = await lead('presentation', 'Past Check');
    const start = new Date(Date.now() + 2 * 864e5).toISOString();
    const evId = (await agentA.post(`/api/agent/leads/${id}/schedule`, { comment: 'Показ', starts_at: start, duration_min: 30 })).body.event_id;
    for (const past of [new Date(Date.now() - 864e5), new Date(Date.now() - 60e3), new Date(Date.now() - 1000)]) {
      const r = await agentA.post(`/api/agent/events/${evId}/reschedule`, { starts_at: past.toISOString(), reason: 'Клиент просит раньше' });
      assert.equal(r.status, 422);
      assert.equal(r.body.fields.starts_at, 'Нельзя перенести на прошедшие дату и время');
    }
    const ev = (await agentA.get(`/api/agent/events/${evId}`)).body;
    assert.equal(ev.reschedule_count, 0);
    assert.equal(ev.reschedules.length, 0);
    assert.equal(new Date(ev.starts_at).toISOString(), start);
    const logs = await lastAudit(ctx.query, `entity='calendar_event' AND entity_id=$1 AND action='RESCHEDULE'`, [String(evId)]);
    assert.equal(logs.length, 0);
    // в будущее — можно
    const ok = await agentA.post(`/api/agent/events/${evId}/reschedule`, { starts_at: new Date(Date.now() + 5 * 60e3).toISOString(), reason: 'Клиент просит раньше' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.reschedule_count, 1);
  });

  test('отклонение заявки с обязательным комментарием', async () => {
    const id = await lead('consultation');
    assert.equal((await agentA.post(`/api/agent/leads/${id}/reject`, {})).status, 422);
    assert.equal((await agentA.post(`/api/agent/leads/${id}/reject`, { comment: 'Не дозвонились' })).status, 200);
    const r = await agentA.get('/api/agent/leads?status=rejected');
    assert.ok(r.body.items.some((x) => x.id === id && x.comment === 'Не дозвонились'));
  });

  test('ручная запись в календаре и фильтры по типу и статусу', async () => {
    const start = new Date(Date.now() + 864e5).toISOString();
    const r = await agentA.post('/api/agent/events', { kind: 'meeting', title: 'Встреча с нотариусом', starts_at: start, duration_min: 30 });
    assert.equal(r.status, 201);
    const meetings = await agentA.get('/api/agent/events?kind=meeting');
    assert.ok(meetings.body.items.length >= 1 && meetings.body.items.every((e) => e.kind === 'meeting'));
    const done = await agentA.get('/api/agent/events?status=done');
    assert.ok(done.body.items.every((e) => e.status === 'done'));
    // агент Б эту запись не видит
    const b = await agentB.get('/api/agent/events?kind=meeting');
    assert.equal(b.body.items.length, 0);
  });
});

describe('мои карточки', () => {
  let id;
  test('создание с служебными полями; публичный API их не отдаёт', async () => {
    const r = await agentB.post('/api/agent/listings', {
      deal: 'sale', type: 'house', title_ro: 'Casă test', title_ru: 'Тестовый дом', title_en: 'Test house', district: 'Codru',
      price: 99000, status: 'published', cadastral_number: 'CAD-SECRET-1', owner_contact: 'Owner +373 600', commission: '3%', notes: 'секретная заметка',
    });
    assert.equal(r.status, 201);
    id = r.body.id;
    const pub = await anon.get(`/api/listings/${id}`);
    assert.equal(pub.status, 200);
    const text = JSON.stringify(pub.body);
    for (const secret of ['CAD-SECRET-1', 'Owner +373 600', 'секретная заметка']) assert.ok(!text.includes(secret));
    const own = await agentB.get(`/api/agent/listings/${id}`);
    assert.equal(own.body.cadastral_number, 'CAD-SECRET-1');
    // чтение служебных полей — в журнале
    const logs = await lastAudit(ctx.query, `action='READ_SENSITIVE' AND entity='listing' AND entity_id=$1`, [String(id)]);
    assert.ok(logs.length >= 1);
  });

  test('правка: на каждое изменённое поле — своя строка журнала', async () => {
    const r = await agentB.patch(`/api/agent/listings/${id}`, { price: 95000, notes: 'новая заметка', title_ru: 'Тестовый дом' });
    assert.equal(r.body.changed, 2);
    const logs = await lastAudit(ctx.query, `entity='listing' AND entity_id=$1 AND action='UPDATE'`, [String(id)]);
    const fields = logs.map((l) => l.field).sort();
    assert.deepEqual(fields, ['notes', 'price']);
    const price = logs.find((l) => l.field === 'price');
    assert.equal(price.old_value, '99000');
    assert.equal(price.new_value, '95000');
  });

  test('скрытая карточка пропадает из каталога', async () => {
    await agentB.patch(`/api/agent/listings/${id}`, { status: 'hidden' });
    assert.equal((await anon.get(`/api/listings/${id}`)).status, 404);
  });

  test('фото: проверка по содержимому, лимит 5 МБ, сжатие в WebP', async () => {
    const fake = await agentB.upload(`/api/agent/listings/${id}/photos`, 'photos', Buffer.from('<?php echo 1; ?>'.padEnd(100, ' ')), 'evil.jpg');
    assert.equal(fake.status, 415);
    const gif = await agentB.upload(`/api/agent/listings/${id}/photos`, 'photos', Buffer.from('GIF89a'.padEnd(64, '\0')), 'a.png');
    assert.equal(gif.status, 415);
    const big = await agentB.upload(`/api/agent/listings/${id}/photos`, 'photos', Buffer.alloc(5 * 1024 * 1024 + 10, 1), 'big.jpg');
    assert.equal(big.status, 413);
    const png = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#c8a158' } }).png().toBuffer();
    const ok = await agentB.upload(`/api/agent/listings/${id}/photos`, 'photos', png, 'house.png');
    assert.equal(ok.status, 201);
    const { rows } = await ctx.query('SELECT mime, width, length(data) AS size FROM listing_photos WHERE id=$1', [ok.body.ids[0]]);
    assert.equal(rows[0].mime, 'image/webp');
    assert.ok(rows[0].width <= 1600);
    // фото скрытой карточки чужим не отдаётся, владельцу — да
    assert.equal((await anon.get(`/api/photos/${ok.body.ids[0]}`)).status, 404);
    assert.equal((await agentB.get(`/api/photos/${ok.body.ids[0]}`)).status, 200);
    // чужой агент не может удалить фото
    assert.equal((await agentA.del(`/api/agent/photos/${ok.body.ids[0]}`)).status, 403);
  });
});
