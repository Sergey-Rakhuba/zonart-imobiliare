// Общая подготовка автотестов: отдельная тестовая БД, чистая схема, миграции, демо-данные.
import 'dotenv/config';
import request from 'supertest';

export function testDbUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const u = new URL(process.env.DATABASE_URL || 'postgres://zonart:zonart@localhost:5432/zonart');
  u.pathname = `${u.pathname.replace(/\/$/, '')}_test`;
  return u.toString();
}

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = testDbUrl();
// Прямое подключение (Neon, для миграций) — тоже на тестовую БД, иначе миграции тестов ушли бы в рабочую базу
process.env.DATABASE_URL_UNPOOLED = process.env.DATABASE_URL;
process.env.SESSION_SECRET = 'test-secret-test-secret-test-secret';
process.env.ADMIN_EMAIL = 'admin@test.md';
process.env.ADMIN_PASSWORD = 'Admin12345';
process.env.AUTH_LIMIT_PER_15MIN = '1000';
process.env.API_LIMIT_PER_MIN = '10000';
process.env.APP_URL = 'http://127.0.0.1';
process.env.GOOGLE_CLIENT_ID ??= '';

export const ADMIN = { email: 'admin@test.md', password: 'Admin12345' };

let ctx;
export async function setup() {
  if (ctx) return ctx;
  if (!/_test\b|test/.test(process.env.DATABASE_URL)) throw new Error('Тесты запускаются только на тестовой БД');
  const { pool, query } = await import('../../src/db.js');
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  const { migrate } = await import('../../src/lib/migrate.js');
  await migrate(pool, { log: () => {} });
  const { ensureAdmin } = await import('../../src/lib/bootstrap.js');
  await ensureAdmin({ log: () => {} });
  const { seed, DEMO_AGENT } = await import('../../src/lib/seed.js');
  await seed({ log: () => {} });
  const { createApp } = await import('../../src/app.js');
  const app = createApp();
  ctx = { app, pool, query, DEMO_AGENT };
  return ctx;
}

export async function teardown() {
  if (ctx) await ctx.pool.end();
  ctx = null;
}

/** HTTP-клиент с cookie и CSRF-токеном, как у браузера. */
export function client(app) {
  const agent = request.agent(app);
  let csrf = '';
  const grab = (res) => {
    for (const c of res.headers['set-cookie'] || []) {
      const m = c.match(/^zcsrf=([^;]+)/);
      if (m) csrf = decodeURIComponent(m[1]);
    }
    return res;
  };
  const withCsrf = (r) => r.set('X-CSRF-Token', csrf).set('X-Lang', 'ru');
  const c = {
    agent,
    get csrf() { return csrf; },
    async init() { grab(await agent.get('/api/auth/me')); return c; },
    get: async (url) => grab(await agent.get(url).set('X-Lang', 'ru')),
    post: async (url, body) => grab(await withCsrf(agent.post(url)).send(body ?? {})),
    put: async (url, body) => grab(await withCsrf(agent.put(url)).send(body ?? {})),
    patch: async (url, body) => grab(await withCsrf(agent.patch(url)).send(body ?? {})),
    del: async (url) => grab(await withCsrf(agent.delete(url))),
    upload: async (url, field, buf, name) => grab(await withCsrf(agent.post(url)).attach(field, buf, name)),
    async login(email, password) {
      const res = await c.post('/api/auth/login', { email, password });
      if (res.status !== 200) throw new Error(`login ${email}: ${res.status} ${JSON.stringify(res.body)}`);
      return res;
    },
  };
  return c;
}

export async function newClient(app, creds) {
  const c = await client(app).init();
  if (creds) await c.login(creds.email, creds.password);
  return c;
}

let n = 0;
export function uniqEmail(prefix = 'u') {
  n += 1;
  return `${prefix}${Date.now()}${n}@example.com`;
}

export async function registerUser(app, extra = {}) {
  const c = await client(app).init();
  const body = {
    full_name: 'Ion Popescu', email: uniqEmail(), phone_country: 'MD', phone: '069123456',
    password: 'Parola123', password_confirm: 'Parola123', ...extra,
  };
  const res = await c.post('/api/auth/register', body);
  if (res.status !== 201) throw new Error(`register: ${res.status} ${JSON.stringify(res.body)}`);
  return { c, id: res.body.id, email: body.email, password: body.password };
}

/** Создаёт сотрудника с ролью через админа и возвращает залогиненного клиента. */
export async function staff(app, admin, role, name = 'Staff Member') {
  const email = uniqEmail(role);
  const res = await admin.post('/api/admin/users', { full_name: name, email, password: 'Staff12345', role });
  if (res.status !== 201) throw new Error(`staff: ${res.status} ${JSON.stringify(res.body)}`);
  // Первый вход с паролем от администратора — сразу задаём свой (Staff23456)
  const c = await newClient(app, { email, password: 'Staff12345' });
  const set = await c.post('/api/auth/set-password', { password: 'Staff23456', password_confirm: 'Staff23456' });
  if (set.status !== 200) throw new Error(`staff set-password: ${set.status} ${JSON.stringify(set.body)}`);
  return { c, id: res.body.id, email, password: 'Staff23456' };
}

export async function lastAudit(query, where = 'TRUE', params = []) {
  const { rows } = await query(`SELECT * FROM audit_logs WHERE ${where} ORDER BY id DESC LIMIT 20`, params);
  return rows;
}
