import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, client, newClient, registerUser, staff, ADMIN } from './helpers.js';

let ctx, anon, admin;
before(async () => {
  ctx = await setup();
  anon = await client(ctx.app).init();
  admin = await newClient(ctx.app, ADMIN);
});
after(teardown);

describe('страница «Агенты»', () => {
  test('список: демо-агенты, сводка по опубликованным объектам, без email и служебных данных', async () => {
    const r = await anon.get('/api/agents');
    assert.equal(r.status, 200);
    const items = r.body.items;
    assert.equal(items.length, 3);
    assert.equal(items.reduce((s, a) => s + a.listings, 0), 9);
    for (const a of items) {
      assert.equal(a.sale + a.rent, a.listings);
      assert.ok(a.previews.length <= 3 && a.previews.length === Math.min(3, a.listings));
      assert.ok(Array.isArray(a.districts) && a.districts.length > 0);
      for (const f of ['email', 'password_hash', 'role', 'google_sub', 'failed_logins']) assert.ok(!(f in a), `${f} не должно быть`);
    }
    // сортировка: больше объектов — выше
    const counts = items.map((a) => a.listings);
    assert.deepEqual(counts, [...counts].sort((x, y) => y - x));
  });

  test('в списке только активные агенты: без пользователей, админов и заблокированных; новый агент — с нулём объектов', async () => {
    await registerUser(ctx.app);
    const fresh = await staff(ctx.app, admin, 'agent', 'Agent Nou');
    const blocked = await staff(ctx.app, admin, 'agent', 'Agent Blocat');
    await admin.patch(`/api/admin/users/${blocked.id}`, { is_blocked: true });
    const items = (await anon.get('/api/agents')).body.items;
    const names = items.map((a) => a.full_name);
    assert.ok(names.includes('Agent Nou'));
    assert.ok(!names.includes('Agent Blocat'));
    assert.equal(items.find((a) => a.id === fresh.id).listings, 0);
    assert.equal(items.length, 4);
    assert.equal((await anon.get(`/api/agents/${blocked.id}`)).status, 404);
  });

  test('карточка агента: 404 для не-агента и мусорного id', async () => {
    const first = (await anon.get('/api/agents')).body.items[0];
    const one = await anon.get(`/api/agents/${first.id}`);
    assert.equal(one.status, 200);
    assert.equal(one.body.full_name, first.full_name);
    const adminId = (await admin.get('/api/auth/me')).body.user.id;
    assert.equal((await anon.get(`/api/agents/${adminId}`)).status, 404);
    assert.equal((await anon.get('/api/agents/abc')).status, 404);
    assert.equal((await anon.get('/api/agents/99999999999999')).status, 404);
  });
});

describe('коллекция объектов агента', () => {
  test('каталог с ?agent= показывает только объекты этого агента', async () => {
    const agents = (await anon.get('/api/agents')).body.items.filter((a) => a.listings > 0);
    for (const a of agents) {
      const r = await anon.get(`/api/listings?agent=${a.id}&per_page=48`);
      assert.equal(r.status, 200);
      assert.equal(r.body.total, a.listings);
      const { rows } = await ctx.query('SELECT DISTINCT agent_id FROM listings WHERE id = ANY($1)', [r.body.items.map((x) => x.id)]);
      assert.deepEqual(rows.map((x) => x.agent_id), [a.id]);
      // фильтры складываются с агентом
      const sale = await anon.get(`/api/listings?agent=${a.id}&deal=sale`);
      assert.equal(sale.body.total, a.sale);
    }
    assert.equal((await anon.get('/api/listings?agent=abc')).status, 400);
    assert.equal((await anon.get('/api/listings?agent=0')).status, 400);
  });

  test('скрытые объекты в коллекцию и в счётчик не попадают', async () => {
    const a = (await anon.get('/api/agents')).body.items[0];
    const before = a.listings;
    const { rows } = await ctx.query(`SELECT id FROM listings WHERE agent_id=$1 AND status='published' LIMIT 1`, [a.id]);
    await ctx.query(`UPDATE listings SET status='hidden' WHERE id=$1`, [rows[0].id]);
    assert.equal((await anon.get(`/api/agents/${a.id}`)).body.listings, before - 1);
    assert.equal((await anon.get(`/api/listings?agent=${a.id}`)).body.total, before - 1);
    await ctx.query(`UPDATE listings SET status='published' WHERE id=$1`, [rows[0].id]);
  });

  test('страница объекта отдаёт agent_id для перехода к коллекции агента', async () => {
    const one = (await anon.get('/api/listings?per_page=1')).body.items[0];
    const r = await anon.get(`/api/listings/${one.id}`);
    const { rows } = await ctx.query('SELECT agent_id FROM listings WHERE id=$1', [one.id]);
    assert.equal(r.body.agent_id, rows[0].agent_id);
  });

  test('страница agents.html открыта всем', async () => {
    const r = await anon.get('/agents.html');
    assert.equal(r.status, 200);
    assert.match(r.text, /\/js\/pages\/agents\.js/);
  });
});
