import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, client, newClient, registerUser, uniqEmail, lastAudit, ADMIN } from './helpers.js';
import { generateTempPassword } from '../../src/lib/passwords.js';
import { validatePassword } from '../../src/lib/validate.js';

let ctx, admin;
before(async () => {
  ctx = await setup();
  admin = await newClient(ctx.app, ADMIN);
});
after(teardown);

const login = async (email, password) => {
  const c = await client(ctx.app).init();
  const r = await c.post('/api/auth/login', { email, password });
  return { c, r };
};

describe('временный пароль', () => {
  test('12 символов, проходит правила пароля, без похожих символов, каждый раз новый', () => {
    const seen = new Set();
    for (let i = 0; i < 200; i++) {
      const p = generateTempPassword();
      assert.equal(p.length, 12);
      assert.ok(validatePassword(p), p);
      assert.doesNotMatch(p, /[0O1lI]/);
      seen.add(p);
    }
    assert.equal(seen.size, 200);
  });
});

describe('сотрудник, созданный администратором, задаёт свой пароль при первом входе', () => {
  test('без пароля в форме — сервер выдаёт временный; вход → только смена пароля → полный доступ', async () => {
    const email = uniqEmail('newagent');
    const cr = await admin.post('/api/admin/users', { full_name: 'Nou Agent', email, role: 'agent' });
    assert.equal(cr.status, 201, JSON.stringify(cr.body));
    const temp = cr.body.temp_password;
    assert.ok(validatePassword(temp));

    const { c, r } = await login(email, temp);
    assert.equal(r.status, 200);
    assert.equal(r.body.needPassword, true);

    // до смены пароля — не вошёл: кабинет агента и профиль закрыты, /me отдаёт «ожидает пароль»
    assert.equal((await c.get('/api/agent/listings')).status, 401);
    assert.equal((await c.patch('/api/account/profile', { full_name: 'Hacker Name' })).status, 401);
    const me = (await c.get('/api/auth/me')).body;
    assert.equal(me.user, null);
    assert.deepEqual(me.pending, { full_name: 'Nou Agent', email, role: 'agent', need: 'password' });

    // проверки нового пароля
    const bad = [
      [{ password: 'short1', password_confirm: 'short1' }, 'password'],
      [{ password: 'Newpass123', password_confirm: 'Newpass124' }, 'password_confirm'],
      [{ password: temp, password_confirm: temp }, 'password'],
    ];
    for (const [body, field] of bad) {
      const x = await c.post('/api/auth/set-password', body);
      assert.equal(x.status, 422, JSON.stringify(body));
      assert.ok(x.body.fields[field], JSON.stringify(x.body));
    }
    assert.match((await c.post('/api/auth/set-password', { password: temp, password_confirm: temp })).body.fields.password, /отличаться/);

    const ok = await c.post('/api/auth/set-password', { password: 'Newpass123', password_confirm: 'Newpass123' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.role, 'agent');
    assert.equal((await c.get('/api/agent/listings')).status, 200);
    assert.equal((await c.get('/api/auth/me')).body.user.email, email);

    // временный пароль больше не действует, новый — без требования смены
    assert.equal((await login(email, temp)).r.status, 401);
    const again = await login(email, 'Newpass123');
    assert.equal(again.r.status, 200);
    assert.ok(!again.r.body.needPassword);
  });

  test('пароль задан администратором — всё равно требуется смена при первом входе', async () => {
    const email = uniqEmail('dir');
    const cr = await admin.post('/api/admin/users', { full_name: 'Director Nou', email, role: 'director', password: 'Given12345' });
    assert.equal(cr.status, 201);
    assert.equal(cr.body.temp_password, undefined);
    const { r } = await login(email, 'Given12345');
    assert.equal(r.body.needPassword, true);
  });

  test('set-password без входа или после обычного входа — 401', async () => {
    const anon = await client(ctx.app).init();
    assert.equal((await anon.post('/api/auth/set-password', { password: 'Newpass123', password_confirm: 'Newpass123' })).status, 401);
    const u = await registerUser(ctx.app);
    assert.equal((await u.c.post('/api/auth/set-password', { password: 'Newpass123', password_confirm: 'Newpass123' })).status, 401);
  });
});

describe('сброс пароля администратором', () => {
  test('старый пароль и все сессии перестают действовать, временный ведёт на смену пароля; всё в журнале', async () => {
    const u = await registerUser(ctx.app);
    assert.equal((await u.c.get('/api/auth/me')).body.user.email, u.email);

    const list = (await admin.get(`/api/admin/users?q=${encodeURIComponent(u.email)}`)).body.items;
    assert.equal(list[0].must_change_password, false);

    const r = await admin.post(`/api/admin/users/${u.id}/reset-password`);
    assert.equal(r.status, 200);
    const temp = r.body.temp_password;
    assert.ok(validatePassword(temp));

    assert.equal((await u.c.get('/api/auth/me')).body.user, null, 'открытая сессия закрыта');
    assert.equal((await login(u.email, u.password)).r.status, 401, 'старый пароль не подходит');
    assert.equal((await admin.get(`/api/admin/users?q=${encodeURIComponent(u.email)}`)).body.items[0].must_change_password, true);

    const { c, r: lr } = await login(u.email, temp);
    assert.equal(lr.body.needPassword, true);
    assert.equal((await c.post('/api/auth/set-password', { password: 'Mine12345', password_confirm: 'Mine12345' })).status, 200);
    assert.equal((await c.get('/api/auth/me')).body.user.id, u.id);
    assert.equal((await admin.get(`/api/admin/users?q=${encodeURIComponent(u.email)}`)).body.items[0].must_change_password, false);

    const logs = await lastAudit(ctx.query, `entity='user' AND entity_id=$1`, [String(u.id)]);
    const reset = logs.find((l) => l.action === 'PASSWORD_RESET');
    assert.ok(reset, 'сброс записан');
    assert.notEqual(reset.new_value, temp, 'временный пароль в журнал не попадает');
    assert.ok(logs.some((l) => l.action === 'LOGIN_PENDING' && l.new_value === 'temporary password'));
    assert.ok(logs.some((l) => l.action === 'UPDATE' && l.field === 'password_hash' && String(l.actor_id) === String(u.id)), 'смена пароля пользователем записана');
    assert.ok(logs.every((l) => !String(l.new_value).includes(temp) && !String(l.new_value).includes('Mine12345')));
  });

  test('сброс снимает блокировку за неверные попытки', async () => {
    const u = await registerUser(ctx.app);
    await ctx.query(`UPDATE users SET locked_until=now() + interval '15 minutes', failed_logins=0 WHERE id=$1`, [u.id]);
    assert.equal((await login(u.email, u.password)).r.status, 423);
    const temp = (await admin.post(`/api/admin/users/${u.id}/reset-password`)).body.temp_password;
    assert.equal((await login(u.email, temp)).r.status, 200);
  });

  test('свой пароль через сброс нельзя; несуществующий — 404; не админ — 403', async () => {
    const me = (await admin.get('/api/auth/me')).body.user;
    const self = await admin.post(`/api/admin/users/${me.id}/reset-password`);
    assert.equal(self.status, 409);
    assert.equal(self.body.error, 'self_reset');
    assert.equal((await admin.post('/api/admin/users/999999/reset-password')).status, 404);
    const u = await registerUser(ctx.app);
    const agent = await newClient(ctx.app, { email: ctx.DEMO_AGENT.email, password: ctx.DEMO_AGENT.password });
    assert.equal((await agent.post(`/api/admin/users/${u.id}/reset-password`)).status, 403);
    assert.equal((await u.c.post(`/api/admin/users/${u.id}/reset-password`)).status, 403);
  });
});
