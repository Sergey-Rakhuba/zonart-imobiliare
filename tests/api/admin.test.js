import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { setup, teardown, newClient, registerUser, staff, ADMIN, lastAudit } from './helpers.js';

let ctx, admin;
before(async () => { ctx = await setup(); admin = await newClient(ctx.app, ADMIN); });
after(teardown);

describe('роли', () => {
  test('смена роли сбрасывает сессии пользователя', async () => {
    const { c, email } = await registerUser(ctx.app);
    const id = (await c.get('/api/auth/me')).body.user.id;
    const r = await admin.patch(`/api/admin/users/${id}`, { role: 'agent' });
    assert.equal(r.status, 200);
    assert.equal((await c.get('/api/auth/me')).body.user, null, 'старая сессия должна умереть');
    const again = await newClient(ctx.app, { email, password: 'Parola123' });
    assert.equal((await again.get('/api/auth/me')).body.user.role, 'agent');
    const logs = await lastAudit(ctx.query, `entity='user' AND entity_id=$1 AND field='role'`, [String(id)]);
    assert.equal(logs[0].old_value, 'user');
    assert.equal(logs[0].new_value, 'agent');
  });

  test('блокировка: сессии сброшены, вход запрещён', async () => {
    const { c, email, password } = await registerUser(ctx.app);
    const id = (await c.get('/api/auth/me')).body.user.id;
    await admin.patch(`/api/admin/users/${id}`, { is_blocked: true });
    assert.equal((await c.get('/api/auth/me')).body.user, null);
    const r = await (await newClient(ctx.app)).post('/api/auth/login', { email, password });
    assert.equal(r.status, 403);
  });

  test('нельзя убрать последнего администратора', async () => {
    const me = (await admin.get('/api/auth/me')).body.user;
    const r = await admin.patch(`/api/admin/users/${me.id}`, { role: 'user' });
    assert.equal(r.status, 409);
  });

  test('директор читает логи, но не админку; агент — ни то, ни другое', async () => {
    const dir = (await staff(ctx.app, admin, 'director', 'Director General')).c;
    assert.equal((await dir.get('/api/logs')).status, 200);
    assert.equal((await dir.get('/api/logs/actors')).status, 200);
    assert.equal((await dir.get('/api/admin/users')).status, 403);
    assert.equal((await dir.get('/logs.html')).status, 200);
    assert.equal((await dir.get('/admin.html')).status, 403);
    const ag = (await staff(ctx.app, admin, 'agent', 'Agent Trei')).c;
    assert.equal((await ag.get('/api/logs')).status, 403);
    assert.equal((await ag.get('/api/admin/db')).status, 403);
  });
});

describe('админка', () => {
  test('тексты на трёх языках и слайды', async () => {
    const r = await admin.put('/api/admin/texts/contact_phone', { ro: '+373 22 111 111', ru: '+373 22 111 111', en: '+373 22 111 111' });
    assert.equal(r.status, 200);
    const pub = await (await newClient(ctx.app)).get('/api/texts');
    assert.equal(pub.body.contact_phone.ru, '+373 22 111 111');
    const slides = (await admin.get('/api/admin/slides')).body.items;
    const s = await admin.patch(`/api/admin/slides/${slides[0].id}`, { title_ru: 'Новый заголовок', active: false });
    assert.equal(s.status, 200);
    const pubSlides = await (await newClient(ctx.app)).get('/api/slides');
    assert.equal(pubSlides.body.items.length, 5);
    const bad = await admin.patch(`/api/admin/slides/${slides[0].id}`, { link: 'javascript:alert(1)' });
    assert.equal(bad.status, 422);
  });

  test('обращения из «Контактов» видны админу', async () => {
    await (await newClient(ctx.app)).post('/api/contact', { name: 'Ana', phone: '+37369000000', message: 'Перезвоните мне' });
    const r = await admin.get('/api/admin/contacts');
    assert.ok(r.body.items.some((x) => x.message === 'Перезвоните мне'));
  });

  test('БД: размер, строки, миграции, резервная копия и экспорт', async () => {
    const d = await admin.get('/api/admin/db');
    assert.ok(d.body.size.bytes > 0);
    assert.ok(d.body.tables.find((t) => t.table === 'listings').rows >= 9);
    // все файлы из migrations/ применены
    const files = (await import('node:fs')).readdirSync(new URL('../../migrations/', import.meta.url)).filter((f) => /^\d+_.+\.sql$/.test(f));
    assert.equal(d.body.migrations.length, files.length);
    const b = await admin.agent.get('/api/admin/db/backup').buffer(true).parse((res, cb) => { const ch = []; res.on('data', (x) => ch.push(x)); res.on('end', () => cb(null, Buffer.concat(ch))); });
    assert.equal(b.status, 200);
    const json = JSON.parse(zlib.gunzipSync(b.body).toString());
    assert.ok(json.tables.listings.length >= 9);
    assert.ok(json.tables.audit_logs.length > 0);
    const e = await admin.get('/api/admin/db/export-listings');
    assert.ok(e.body.count >= 9);
  });
});

describe('журнал audit_logs', () => {
  test('логи с фильтрами и пагинацией', async () => {
    const r = await admin.get('/api/logs?action=LOGIN&per_page=10');
    assert.equal(r.status, 200);
    assert.ok(r.body.items.every((x) => x.action === 'LOGIN'));
    assert.ok(r.body.actions.includes('DENIED'));
    const me = (await admin.get('/api/auth/me')).body.user;
    const mine = await admin.get(`/api/logs?actor_id=${me.id}`);
    assert.ok(mine.body.items.every((x) => x.actor_id === me.id));
  });

  test('UPDATE, DELETE и TRUNCATE запрещены триггерами', async () => {
    await assert.rejects(ctx.query(`UPDATE audit_logs SET new_value='подмена' WHERE id=1`), /append-only/);
    await assert.rejects(ctx.query('DELETE FROM audit_logs WHERE id=1'), /append-only/);
    await assert.rejects(ctx.query('TRUNCATE audit_logs'), /append-only/);
  });

  test('запись журнала создаётся в той же транзакции: при откате нет ни изменения, ни записи', async () => {
    const { tx } = await import('../../src/db.js');
    const { audit } = await import('../../src/lib/audit.js');
    const before = (await ctx.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n;
    await assert.rejects(tx(async (db) => {
      await audit(db, null, { action: 'UPDATE', entity: 'test', field: 'x', newValue: '1' });
      throw new Error('откат');
    }));
    const after = (await ctx.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n;
    assert.equal(after, before);
  });

  test('проверка цепочки: цела → после подмены в обход триггеров находит повреждение', async () => {
    const ok = await admin.get('/api/admin/db/verify-audit');
    assert.equal(ok.body.ok, true);
    assert.ok(ok.body.total > 10);
    // Злоумышленник с правами владельца отключает триггер и меняет строку
    await ctx.query('ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_no_update');
    await ctx.query(`UPDATE audit_logs SET new_value='подделка' WHERE id=(SELECT min(id)+3 FROM audit_logs)`);
    await ctx.query('ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_no_update');
    const bad = await admin.get('/api/admin/db/verify-audit');
    assert.equal(bad.body.ok, false);
    assert.match(bad.body.problems[0].reason, /hash mismatch/);
  });
});
