import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, client, newClient, uniqEmail, registerUser, ADMIN, lastAudit } from './helpers.js';

let ctx;
before(async () => { ctx = await setup(); });
after(teardown);

const valid = () => ({
  full_name: 'Maria Ceban', email: uniqEmail(), phone_country: 'MD', phone: '69 123 456',
  password: 'Secret123', password_confirm: 'Secret123', social: '@maria',
});

describe('регистрация', () => {
  test('пустая форма → ошибки по всем обязательным полям', async () => {
    const c = await client(ctx.app).init();
    const res = await c.post('/api/auth/register', {});
    assert.equal(res.status, 422);
    for (const f of ['full_name', 'email', 'password', 'password_confirm', 'phone_country']) assert.ok(res.body.fields[f], `нет ошибки для ${f}`);
    assert.equal(res.body.fields.full_name, 'Обязательное поле'); // сообщение на языке X-Lang
  });

  test('проверка каждого поля', async () => {
    const c = await client(ctx.app).init();
    const cases = [
      [{ full_name: 'Ion' }, 'full_name'],
      [{ email: 'not-an-email' }, 'email'],
      [{ password: 'short1', password_confirm: 'short1' }, 'password'],
      [{ password: 'onlyletters', password_confirm: 'onlyletters' }, 'password'],
      [{ password_confirm: 'Different123' }, 'password_confirm'],
      [{ phone: '123' }, 'phone'],
      [{ phone: '' }, 'phone'],
      [{ phone_country: 'XX' }, 'phone_country'],
      [{ social: 'x'.repeat(201) }, 'social'],
    ];
    for (const [patch, field] of cases) {
      const res = await c.post('/api/auth/register', { ...valid(), ...patch });
      assert.equal(res.status, 422, JSON.stringify(patch));
      assert.ok(res.body.fields[field], `ожидалась ошибка ${field} для ${JSON.stringify(patch)}: ${JSON.stringify(res.body)}`);
    }
  });

  test('сообщения на трёх языках', async () => {
    const c = await client(ctx.app).init();
    const ro = await c.agent.post('/api/auth/register').set('X-CSRF-Token', c.csrf).set('X-Lang', 'ro').send({});
    const en = await c.agent.post('/api/auth/register').set('X-CSRF-Token', c.csrf).set('X-Lang', 'en').send({});
    assert.equal(ro.body.fields.email, 'Câmp obligatoriu');
    assert.equal(en.body.fields.email, 'This field is required');
  });

  test('успешная регистрация: сессия HttpOnly, телефон нормализован, соцсеть необязательна', async () => {
    const c = await client(ctx.app).init();
    const body = { ...valid(), social: '' };
    const res = await c.post('/api/auth/register', body);
    assert.equal(res.status, 201);
    const cookie = res.headers['set-cookie'].find((x) => x.startsWith('zid='));
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
    const me = await c.get('/api/auth/me');
    assert.equal(me.body.user.email, body.email);
    assert.equal(me.body.user.phone_code, '+373');
    assert.equal(me.body.user.phone, '69123456');
    assert.equal(me.body.user.role, 'user');
    // в БД — хэш токена, а не сам токен
    const token = cookie.match(/^zid=([^;]+)/)[1];
    const { rows } = await ctx.query('SELECT token_hash FROM sessions WHERE user_id=$1', [res.body.id]);
    assert.ok(rows.length >= 1);
    assert.ok(rows.every((r) => r.token_hash !== token && r.token_hash.length === 64));
    // пароль хранится как scrypt с солью
    const u = await ctx.query('SELECT password_hash FROM users WHERE id=$1', [res.body.id]);
    assert.match(u.rows[0].password_hash, /^scrypt\$/);
  });

  test('email уникален (без учёта регистра)', async () => {
    const { email } = await registerUser(ctx.app);
    const c = await client(ctx.app).init();
    const res = await c.post('/api/auth/register', { ...valid(), email: email.toUpperCase() });
    assert.equal(res.status, 409);
    assert.ok(res.body.fields.email);
  });
});

describe('вход и безопасность', () => {
  test('без CSRF-токена изменяющие запросы отклоняются', async () => {
    const c = await client(ctx.app).init();
    const res = await c.agent.post('/api/auth/login').send({ email: ADMIN.email, password: ADMIN.password });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, 'csrf');
    const forged = await c.agent.post('/api/auth/login').set('X-CSRF-Token', 'abc.def').send({ email: ADMIN.email, password: ADMIN.password });
    assert.equal(forged.status, 403);
  });

  test('запрос с чужого Origin отклоняется', async () => {
    const c = await client(ctx.app).init();
    const res = await c.agent.post('/api/auth/login').set('X-CSRF-Token', c.csrf).set('Origin', 'https://evil.example').send({ email: ADMIN.email, password: ADMIN.password });
    assert.equal(res.status, 403);
  });

  test('заголовки безопасности (helmet)', async () => {
    const res = await client(ctx.app).get('/');
    assert.ok(res.headers['content-security-policy']);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.ok(res.headers['x-frame-options'] || /frame-ancestors 'none'/.test(res.headers['content-security-policy']));
  });

  test('первый администратор создан из .env', async () => {
    const c = await newClient(ctx.app, ADMIN);
    const me = await c.get('/api/auth/me');
    assert.equal(me.body.user.role, 'admin');
  });

  test('неверный пароль → 401, LOGIN_FAILED в журнале; 5 неудач → блокировка 15 минут', async () => {
    const { email, password } = await registerUser(ctx.app);
    const c = await client(ctx.app).init();
    for (let i = 1; i <= 4; i++) {
      const r = await c.post('/api/auth/login', { email, password: 'Wrong12345' });
      assert.equal(r.status, 401, `попытка ${i}`);
    }
    const fifth = await c.post('/api/auth/login', { email, password: 'Wrong12345' });
    assert.equal(fifth.status, 423);
    // даже верный пароль теперь не пускает
    const locked = await c.post('/api/auth/login', { email, password });
    assert.equal(locked.status, 423);
    const { rows } = await ctx.query('SELECT locked_until > now() + interval \'14 minutes\' AS ok FROM users WHERE email=$1', [email]);
    assert.equal(rows[0].ok, true);
    const logs = await lastAudit(ctx.query, `action='LOGIN_FAILED' AND entity_id=(SELECT id::text FROM users WHERE email=$1)`, [email]);
    assert.ok(logs.length >= 6);
    // после снятия блокировки вход работает
    await ctx.query('UPDATE users SET locked_until = now() - interval \'1 second\' WHERE email=$1', [email]);
    const ok = await c.post('/api/auth/login', { email, password });
    assert.equal(ok.status, 200);
  });

  test('несуществующий email → тот же ответ 401, без утечки', async () => {
    const c = await client(ctx.app).init();
    const r = await c.post('/api/auth/login', { email: 'nobody@example.com', password: 'Whatever1' });
    assert.equal(r.status, 401);
    assert.equal(r.body.error, 'bad_credentials');
  });

  test('выход удаляет сессию и пишет LOGOUT', async () => {
    const { c } = await registerUser(ctx.app);
    const before = (await c.get('/api/auth/me')).body.user;
    assert.ok(before);
    const r = await c.post('/api/auth/logout');
    assert.equal(r.status, 200);
    assert.equal((await c.get('/api/auth/me')).body.user, null);
    const logs = await lastAudit(ctx.query, `action='LOGOUT' AND actor_id=$1`, [before.id]);
    assert.equal(logs.length, 1);
  });

  test('хэши паролей не попадают в журнал', async () => {
    const { rows } = await ctx.query(`SELECT count(*)::int AS n FROM audit_logs WHERE old_value LIKE 'scrypt$%' OR new_value LIKE 'scrypt$%'`);
    assert.equal(rows[0].n, 0);
  });

  test('без GOOGLE_CLIENT_ID вход через Google выключен', async () => {
    const c = await client(ctx.app).init();
    const cfg = await c.get('/api/config');
    assert.equal(cfg.body.googleClientId, null);
    const r = await c.post('/api/auth/google', { credential: 'x' });
    assert.equal(r.status, 503);
  });
});
