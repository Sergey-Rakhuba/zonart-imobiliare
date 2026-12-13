import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { setup, teardown } from './helpers.js';

let app, query;
before(async () => { ({ app, query } = await setup()); });
after(teardown);

describe('SEO: robots.txt и sitemap.xml', () => {
  test('robots.txt закрывает служебные разделы и указывает карту сайта', async () => {
    const res = await request(app).get('/robots.txt');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/plain/);
    for (const p of ['/admin', '/agent', '/logs', '/account', '/api/']) assert.match(res.text, new RegExp(`Disallow: ${p}\\n`));
    assert.match(res.text, /Sitemap: http:\/\/127\.0\.0\.1\/sitemap\.xml/);
  });

  test('sitemap.xml содержит страницы и только опубликованные объявления', async () => {
    const res = await request(app).get('/sitemap.xml');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /xml/);
    assert.match(res.text, /<loc>http:\/\/127\.0\.0\.1\/<\/loc>/);
    assert.match(res.text, /page\.html\?p=mortgage/);
    const { rows } = await query("SELECT id, status FROM listings ORDER BY id");
    for (const r of rows) {
      const has = res.text.includes(`/listing.html?id=${r.id}<`);
      assert.equal(has, r.status === 'published', `объявление ${r.id} (${r.status})`);
    }
  });
});

describe('SEO: заголовок, описание и Open Graph по языку', () => {
  test('главная по-русски: lang, title, description, og:*', async () => {
    const res = await request(app).get('/').set('Accept-Language', 'ru-RU,ru;q=0.9');
    assert.equal(res.status, 200);
    assert.match(res.text, /<html lang="ru"/);
    assert.match(res.text, /<title>ZONART IMOBILIARE — Премиальная недвижимость<\/title>/);
    assert.match(res.text, /<meta name="description" content="[^"]*агентство недвижимости/);
    assert.match(res.text, /<meta property="og:title" content="ZONART IMOBILIARE — Премиальная недвижимость">/);
    assert.match(res.text, /<meta property="og:image" content="http:\/\/127\.0\.0\.1\/[^"]+">/);
    assert.match(res.text, /<meta name="twitter:card"/);
    assert.match(res.text, /<link rel="canonical" href="http:\/\/127\.0\.0\.1\/">/);
  });

  test('?lang=en важнее cookie; каталог аренды получает свой заголовок', async () => {
    const res = await request(app).get('/catalog.html?deal=rent&lang=en').set('Cookie', 'lang=ru');
    assert.match(res.text, /<html lang="en"/);
    assert.match(res.text, /<title>Rent — ZONART IMOBILIARE<\/title>/);
    assert.match(res.text, /og:url" content="http:\/\/127\.0\.0\.1\/catalog\.html\?deal=rent"/);
  });

  test('страница без расширения тоже получает мета-теги', async () => {
    const res = await request(app).get('/contacts').set('Cookie', 'lang=ro');
    assert.equal(res.status, 200);
    assert.match(res.text, /<title>Contacte — ZONART IMOBILIARE<\/title>/);
    assert.match(res.text, /og:locale" content="ro_MD"/);
  });

  test('объявление: язык страницы совпадает с языком текста', async () => {
    const { rows } = await query("SELECT id FROM listings WHERE status='published' ORDER BY id LIMIT 1");
    const res = await request(app).get(`/listing.html?id=${rows[0].id}&lang=ru`);
    assert.match(res.text, /<html lang="ru"/);
    assert.match(res.text, /og:title/);
  });

  test('картинка для превью по умолчанию существует', async () => {
    const res = await request(app).get('/img/og.png');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /png/);
  });
});

describe('Закрытые страницы без расширения', () => {
  for (const p of ['/admin', '/agent', '/logs', '/account', '/admin/']) {
    test(`${p} без входа — сразу на вход, без HTML кабинета`, async () => {
      const res = await request(app).get(p);
      assert.equal(res.status, 302);
      assert.match(res.headers.location, /^\/login\.html\?next=/);
    });
  }
});
