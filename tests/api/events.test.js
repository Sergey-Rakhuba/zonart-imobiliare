import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, client, newClient, registerUser, staff, ADMIN } from './helpers.js';

let ctx, admin, listingId;
before(async () => {
  ctx = await setup();
  admin = await newClient(ctx.app, ADMIN);
  listingId = (await ctx.query(`SELECT id FROM listings WHERE status='published' ORDER BY id LIMIT 1`)).rows[0].id;
});
after(teardown);

const events = async (params) => admin.get(`/api/admin/events?${new URLSearchParams(params)}`);

describe('журнал событий каждого пользователя', () => {
  test('действия пользователя пишутся сервером в его историю; чужие события туда не попадают', async () => {
    const a = await registerUser(ctx.app, { full_name: 'Ana Client' });
    const b = await registerUser(ctx.app, { full_name: 'Bogdan Client' });

    await a.c.get(`/api/listings/${listingId}`);
    await a.c.get(`/api/listings/${listingId}`); // повторный просмотр в течение 30 минут не дублируется
    await a.c.post('/api/account/favorites', { listing_id: listingId });
    await a.c.patch('/api/account/profile', { full_name: 'Ana Clienta' });
    await b.c.get(`/api/listings/${listingId}`);
    await a.c.post('/api/auth/logout');

    const r = await events({ user_id: a.id });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.user.email, a.email);
    const acts = r.body.items.map((e) => `${e.action}:${e.entity}`);
    for (const x of ['REGISTER:user', 'LOGIN:user', 'VIEW:listing', 'CREATE:favorite', 'UPDATE:user', 'LOGOUT:user']) assert.ok(acts.includes(x), `${x} в ${acts}`);
    assert.equal(acts.filter((x) => x === 'VIEW:listing').length, 1, 'просмотр записан один раз');
    assert.ok(r.body.items.every((e) => String(e.actor_id) === String(a.id)), 'только события самой Ana');
    assert.ok(r.body.items.every((e) => e.about === false));
    assert.ok(r.body.actions.includes('VIEW'));
    assert.ok(r.body.user.last_at);
  });

  test('действия администратора над пользователем видны в его истории как «над ним»; scope by/about', async () => {
    const u = await registerUser(ctx.app, { full_name: 'Cristi Client' });
    await admin.patch(`/api/admin/users/${u.id}`, { is_blocked: true });
    await admin.patch(`/api/admin/users/${u.id}`, { is_blocked: false });
    await admin.post(`/api/admin/users/${u.id}/reset-password`);

    const all = (await events({ user_id: u.id })).body.items;
    const about = all.filter((e) => e.about);
    assert.ok(about.some((e) => e.action === 'PASSWORD_RESET' && e.actor_email === ADMIN.email));
    assert.ok(about.some((e) => e.action === 'UPDATE' && e.field === 'is_blocked'));
    assert.ok(about.some((e) => e.action === 'SESSIONS_RESET'));

    const by = (await events({ user_id: u.id, scope: 'by' })).body.items;
    assert.ok(by.length > 0 && by.every((e) => !e.about));
    const ab = (await events({ user_id: u.id, scope: 'about' })).body.items;
    assert.ok(ab.length > 0 && ab.every((e) => e.about));
    // первый просмотр истории сам добавил запись «администратор открыл историю» — сверяем со свежим списком
    assert.equal(by.length + ab.length, (await events({ user_id: u.id })).body.total);
  });

  test('фильтры: действие, текст, даты; постраничный вывод', async () => {
    const u = await registerUser(ctx.app);
    await u.c.get(`/api/listings/${listingId}`);
    const views = (await events({ user_id: u.id, action: 'VIEW' })).body;
    assert.equal(views.total, 1);
    assert.equal(views.items[0].entity_id, String(listingId));
    assert.equal((await events({ user_id: u.id, q: u.email })).body.items[0].action, 'REGISTER');
    const today = new Date().toISOString().slice(0, 10);
    assert.ok((await events({ user_id: u.id, from: today, to: today })).body.total >= 2);
    assert.equal((await events({ user_id: u.id, from: '2001-01-01', to: '2001-01-02' })).body.total, 0);
    const paged = (await events({ per_page: 10, page: 2 })).body;
    assert.equal(paged.page, 2);
    assert.equal(paged.items.length, 10);
  });

  test('список пользователей с числом событий, поиск и фильтр по роли', async () => {
    const u = await registerUser(ctx.app, { full_name: 'Dorin Searchable' });
    let r = await admin.get('/api/admin/events/users?q=Searchable');
    assert.equal(r.status, 200);
    assert.equal(r.body.items.length, 1);
    assert.equal(r.body.items[0].id, u.id);
    assert.ok(r.body.items[0].events >= 2);
    assert.ok(r.body.all_events > 0);
    r = await admin.get('/api/admin/events/users?role=agent');
    assert.ok(r.body.items.length >= 1 && r.body.items.every((x) => x.role === 'agent'));
  });

  test('просмотр чужой истории записывается (не чаще раза в 10 минут)', async () => {
    const u = await registerUser(ctx.app);
    await events({ user_id: u.id });
    await events({ user_id: u.id, page: 2 });
    const reads = (await events({ user_id: u.id, action: 'READ_SENSITIVE' })).body.items;
    assert.equal(reads.length, 1);
    assert.equal(reads[0].field, 'events');
    assert.ok(reads[0].about);
  });

  test('доступ только администратору; неверный и несуществующий пользователь', async () => {
    const dir = await staff(ctx.app, admin, 'director', 'Director Events');
    const agent = await newClient(ctx.app, { email: ctx.DEMO_AGENT.email, password: ctx.DEMO_AGENT.password });
    const u = await registerUser(ctx.app);
    for (const c of [dir.c, agent, u.c]) {
      assert.equal((await c.get('/api/admin/events')).status, 403);
      assert.equal((await c.get('/api/admin/events/users')).status, 403);
    }
    assert.equal((await (await client(ctx.app).init()).get('/api/admin/events')).status, 401);
    assert.equal((await events({ user_id: 'abc' })).status, 400);
    assert.equal((await events({ user_id: 999999 })).status, 404);
  });
});
