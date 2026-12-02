import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

// Для этого файла включаем Google-вход с тестовым client id; проверку ID-токена подменяем.
process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
const { setup, teardown, client, lastAudit } = await import('./helpers.js');
const { google } = await import('../../src/routes/auth.js');

let ctx;
before(async () => {
  ctx = await setup();
  google.verify = async (cred) => {
    if (cred === 'bad') throw new Error('invalid');
    return { sub: `sub-${cred}`, email: `${cred}@gmail.com`, email_verified: true, name: 'Google User' };
  };
});
after(teardown);

test('конфиг отдаёт client id — кнопка Google показывается', async () => {
  const c = await client(ctx.app).init();
  assert.equal((await c.get('/api/config')).body.googleClientId, process.env.GOOGLE_CLIENT_ID);
});

test('неверный токен → 401 и LOGIN_FAILED', async () => {
  const c = await client(ctx.app).init();
  const r = await c.post('/api/auth/google', { credential: 'bad' });
  assert.equal(r.status, 401);
  const logs = await lastAudit(ctx.query, `action='LOGIN_FAILED' AND new_value LIKE 'google%'`);
  assert.ok(logs.length >= 1);
});

test('первый вход через Google требует телефон; без него вход не завершён', async () => {
  const c = await client(ctx.app).init();
  const r = await c.post('/api/auth/google', { credential: 'newbie' });
  assert.equal(r.status, 200);
  assert.equal(r.body.needPhone, true);
  const me = await c.get('/api/auth/me');
  assert.equal(me.body.user, null);
  assert.equal(me.body.pending.email, 'newbie@gmail.com');
  // защищённые разделы недоступны
  assert.equal((await c.get('/api/account/profile')).status, 401);
  // телефон обязателен и проверяется
  const bad = await c.post('/api/auth/complete-profile', { phone_country: 'MD', phone: '12' });
  assert.equal(bad.status, 422);
  const empty = await c.post('/api/auth/complete-profile', {});
  assert.equal(empty.status, 422);
  const ok = await c.post('/api/auth/complete-profile', { phone_country: 'RO', phone: '0712345678' });
  assert.equal(ok.status, 200);
  const me2 = await c.get('/api/auth/me');
  assert.equal(me2.body.user.email, 'newbie@gmail.com');
  assert.equal(me2.body.user.phone_code, '+40');
  assert.equal(me2.body.user.phone, '712345678');
  assert.equal((await c.get('/api/account/profile')).status, 200);
});

test('повторный вход через Google сразу полноценный', async () => {
  const c = await client(ctx.app).init();
  const r = await c.post('/api/auth/google', { credential: 'newbie' });
  assert.equal(r.body.needPhone, false);
  assert.equal((await c.get('/api/auth/me')).body.user.email, 'newbie@gmail.com');
});

test('Google-аккаунт привязывается к существующему пользователю с тем же email', async () => {
  const c = await client(ctx.app).init();
  await c.post('/api/auth/register', {
    full_name: 'Existing User', email: 'existing@gmail.com', phone_country: 'MD', phone: '69111222', password: 'Parola123', password_confirm: 'Parola123',
  });
  const g = await client(ctx.app).init();
  const r = await g.post('/api/auth/google', { credential: 'existing' });
  assert.equal(r.body.needPhone, false);
  const { rows } = await ctx.query(`SELECT count(*)::int AS n, max(google_sub) AS sub FROM users WHERE email='existing@gmail.com'`);
  assert.equal(rows[0].n, 1);
  assert.equal(rows[0].sub, 'sub-existing');
});
