import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { setup, teardown, newClient, ADMIN, registerUser } from './helpers.js';
import { isBot, pageName } from '../../src/lib/visits.js';

let app, query;
before(async () => { ({ app, query } = await setup()); await query('DELETE FROM site_visits'); });
after(teardown);

const settle = () => new Promise((r) => setTimeout(r, 150));

test('распознавание страниц и роботов', () => {
  assert.equal(pageName('/'), 'index');
  assert.equal(pageName('/catalog.html'), 'catalog');
  assert.equal(pageName('/catalog'), 'catalog');
  assert.equal(pageName('/404.html'), null);
  assert.equal(pageName('/api/listings'), null);
  assert.equal(pageName('/css/style.css'), null);
  assert.ok(isBot('Mozilla/5.0 (compatible; Googlebot/2.1)'));
  assert.ok(isBot('TelegramBot (like TwitterBot)'));
  assert.ok(isBot(''));
  assert.ok(!isBot('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1'));
});

test('анонимные посетители считаются по одному в день, повторы — только просмотры', async () => {
  const ua = (n) => `Mozilla/5.0 Test-${n}`;
  await request(app).get('/').set('User-Agent', ua(1));
  await request(app).get('/catalog.html').set('User-Agent', ua(1));
  await request(app).get('/').set('User-Agent', ua(2));
  await request(app).get('/api/listings').set('User-Agent', ua(3)); // API — не страница
  await request(app).get('/admin').set('User-Agent', ua(4));        // редирект на вход — не считается
  await request(app).get('/').set('User-Agent', 'Mozilla/5.0').set('Sec-Purpose', 'prefetch');
  await settle();
  const { rows } = await query('SELECT count(*)::int AS n, sum(hits)::int AS h FROM site_visits WHERE user_id IS NULL');
  assert.equal(rows[0].n, 2);
  assert.equal(rows[0].h, 3);
  const raw = await query('SELECT visitor FROM site_visits');
  for (const r of raw.rows) assert.doesNotMatch(r.visitor, /\d+\.\d+\.\d+\.\d+|::/, 'IP не хранится');
});

test('статистика для админа: анонимы, зарегистрированные, новые за сегодня', async () => {
  const admin = await newClient(app, ADMIN);
  await admin.get('/catalog.html');
  await settle();
  const before = (await admin.get('/api/admin/stats/visits')).body;
  await registerUser(app);
  const r = await admin.get('/api/admin/stats/visits');
  assert.equal(r.status, 200);
  assert.equal(r.body.anonymous_today, 2);
  assert.ok(r.body.registered_today >= 1);
  assert.equal(r.body.new_today, before.new_today + 1);
  assert.equal(r.body.registered_total, before.registered_total + 1);
  assert.ok(r.body.views_today >= 4);
});

test('статистика закрыта для всех, кроме администратора', async () => {
  assert.equal((await request(app).get('/api/admin/stats/visits')).status, 401);
});
