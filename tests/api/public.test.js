import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, client, newClient, registerUser } from './helpers.js';

let ctx;
let anon;
before(async () => { ctx = await setup(); anon = await client(ctx.app).init(); });
after(teardown);

const PRIVATE = ['cadastral_number', 'owner_contact', 'commission', 'notes', 'agent_id'];

describe('каталог', () => {
  test('9 демо-объектов, пагинация на сервере', async () => {
    const r = await anon.get('/api/listings?per_page=4');
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 9);
    assert.equal(r.body.items.length, 4);
    assert.equal(r.body.pages, 3);
    const p3 = await anon.get('/api/listings?per_page=4&page=3');
    assert.equal(p3.body.items.length, 1);
  });

  test('фильтры: сделка, тип, район, комнаты, цена', async () => {
    const rent = await anon.get('/api/listings?deal=rent');
    assert.ok(rent.body.items.every((x) => x.deal === 'rent'));
    assert.equal(rent.body.total, 3);
    const flats = await anon.get('/api/listings?deal=sale&type=apartment');
    assert.ok(flats.body.items.length > 0 && flats.body.items.every((x) => x.deal === 'sale' && x.type === 'apartment'));
    const centru = await anon.get('/api/listings?district=Centru');
    assert.ok(centru.body.items.length === 2 && centru.body.items.every((x) => x.district === 'Centru'));
    const rooms = await anon.get('/api/listings?rooms=4');
    assert.ok(rooms.body.items.every((x) => x.rooms >= 4));
    const price = await anon.get('/api/listings?price_min=50000&price_max=120000');
    assert.ok(price.body.items.length > 0 && price.body.items.every((x) => x.price >= 50000 && x.price <= 120000));
    const nb = await anon.get('/api/listings?new=1');
    assert.ok(nb.body.items.length === 2 && nb.body.items.every((x) => x.is_new_build));
    const sorted = await anon.get('/api/listings?sort=price_asc&per_page=48');
    const prices = sorted.body.items.map((x) => x.price);
    assert.deepEqual(prices, [...prices].sort((a, b) => a - b));
  });

  test('некорректные параметры и попытка SQL-инъекции не ломают запрос', async () => {
    assert.equal((await anon.get('/api/listings?deal=drop')).status, 400);
    assert.equal((await anon.get('/api/listings?rooms=abc')).status, 400);
    const inj = await anon.get(`/api/listings?district=${encodeURIComponent("Centru' OR '1'='1")}`);
    assert.equal(inj.status, 200);
    assert.equal(inj.body.total, 0);
    const sortInj = await anon.get('/api/listings?sort=id;DROP TABLE users');
    assert.equal(sortInj.status, 200);
  });

  test('публичный API не отдаёт служебные поля', async () => {
    const list = await anon.get('/api/listings?per_page=48');
    for (const item of list.body.items) for (const f of PRIVATE) assert.ok(!(f in item), `${f} в списке`);
    const one = await anon.get(`/api/listings/${list.body.items[0].id}`);
    assert.equal(one.status, 200);
    // agent_id на странице объекта нужен для ссылки «Все объекты агента»; служебных полей там нет
    for (const f of PRIVATE.filter((x) => x !== 'agent_id')) assert.ok(!(f in one.body), `${f} в карточке`);
    assert.ok(one.body.photos.length >= 1);
    const map = await anon.get('/api/listings/map');
    for (const f of PRIVATE) assert.ok(!(f in map.body.items[0]));
  });

  test('фото отдаются из БД; скрытая карточка и её фото не видны', async () => {
    const one = (await anon.get('/api/listings?per_page=1')).body.items[0];
    const ph = await anon.get(`/api/photos/${one.cover_id}?size=thumb`);
    assert.equal(ph.status, 200);
    assert.equal(ph.headers['content-type'], 'image/webp');
    await ctx.query(`UPDATE listings SET status='hidden' WHERE id=$1`, [one.id]);
    assert.equal((await anon.get(`/api/listings/${one.id}`)).status, 404);
    assert.equal((await anon.get(`/api/photos/${one.cover_id}`)).status, 404);
    await ctx.query(`UPDATE listings SET status='published' WHERE id=$1`, [one.id]);
  });

  test('слайды и тексты', async () => {
    const s = await anon.get('/api/slides');
    assert.equal(s.body.items.length, 6);
    assert.ok(s.body.items[0].title_ro && s.body.items[0].title_ru && s.body.items[0].title_en);
    const t = await anon.get('/api/texts');
    assert.ok(t.body.page_about.ru);
  });
});

describe('заявки и контакты', () => {
  test('заявка без входа уходит агенту — владельцу карточки', async () => {
    const one = (await anon.get('/api/listings?per_page=1')).body.items[0];
    const r = await anon.post('/api/leads', { listing_id: one.id, kind: 'presentation', name: 'Victor', phone_country: 'MD', phone: '079000111', message: 'Хочу посмотреть' });
    assert.equal(r.status, 201);
    const { rows } = await ctx.query('SELECT ld.agent_id, l.agent_id AS owner, ld.phone, ld.status FROM leads ld JOIN listings l ON l.id=ld.listing_id WHERE ld.id=$1', [r.body.id]);
    assert.equal(rows[0].agent_id, rows[0].owner);
    assert.equal(rows[0].phone, '+373 79000111');
    assert.equal(rows[0].status, 'new');
  });

  test('проверка полей заявки', async () => {
    const r = await anon.post('/api/leads', { listing_id: 1, kind: 'spam', name: '', phone: '1' });
    assert.equal(r.status, 422);
    assert.ok(r.body.fields.name && r.body.fields.kind && r.body.fields.phone);
    const missing = await anon.post('/api/leads', { listing_id: 999999, kind: 'buy', name: 'Ana', phone: '069000111' });
    assert.equal(missing.status, 404);
  });

  test('форма «Контакты» сохраняет обращение в БД', async () => {
    const bad = await anon.post('/api/contact', { name: '', message: '' });
    assert.equal(bad.status, 422);
    const r = await anon.post('/api/contact', { name: 'Ana', email: 'ana@example.com', message: 'Ищу квартиру в Ботанике' });
    assert.equal(r.status, 201);
    const { rows } = await ctx.query('SELECT name, message, handled FROM contact_messages WHERE id=$1', [r.body.id]);
    assert.equal(rows[0].name, 'Ana');
    assert.equal(rows[0].handled, false);
  });

  test('лимит: не больше 10 заявок в час с одного IP', async () => {
    const one = (await anon.get('/api/listings?per_page=1')).body.items[0];
    const statuses = [];
    // 2 заявки уже отправлены выше (одна успешная, две с ошибками тоже считаются)
    for (let i = 0; i < 12; i++) {
      const r = await anon.post('/api/leads', { listing_id: one.id, kind: 'consultation', name: 'Spam Bot', phone: '069000111' });
      statuses.push(r.status);
    }
    assert.ok(statuses.includes(429), `статусы: ${statuses}`);
    const firstBlocked = statuses.indexOf(429);
    assert.ok(statuses.slice(firstBlocked).every((s) => s === 429));
    const { rows } = await ctx.query(`SELECT count(*)::int AS n FROM leads WHERE ip IS NOT NULL`);
    assert.ok(rows[0].n <= 10);
  });
});

describe('личный кабинет', () => {
  test('избранное, корзина, оформление, история просмотров и покупок', async () => {
    const { c } = await registerUser(ctx.app);
    const items = (await c.get('/api/listings?per_page=2')).body.items;
    assert.equal((await c.post('/api/account/favorites', { listing_id: items[0].id })).status, 201);
    assert.equal((await c.get('/api/account/favorites')).body.items.length, 1);
    await c.post('/api/account/cart', { listing_id: items[0].id });
    await c.post('/api/account/cart', { listing_id: items[1].id });
    await c.get(`/api/listings/${items[1].id}`);
    assert.equal((await c.get('/api/account/history')).body.items[0].id, items[1].id);
    const co = await c.post('/api/account/cart/checkout', {});
    assert.equal(co.status, 201);
    assert.equal(co.body.purchases, 2);
    assert.equal((await c.get('/api/account/cart')).body.items.length, 0);
    const p = await c.get('/api/account/purchases');
    assert.equal(p.body.items.length, 2);
    const { rows } = await ctx.query(`SELECT count(*)::int AS n FROM leads WHERE kind='buy' AND user_id=(SELECT id FROM users WHERE email=$1)`, [(await c.get('/api/auth/me')).body.user.email]);
    assert.equal(rows[0].n, 2);
  });

  test('кабинет недоступен без входа', async () => {
    assert.equal((await anon.get('/api/account/favorites')).status, 401);
    const page = await anon.get('/account.html');
    assert.equal(page.status, 302);
  });

  test('после входа агент видит заявки; страница агента закрыта для обычного пользователя', async () => {
    const agent = await newClient(ctx.app, { email: ctx.DEMO_AGENT.email, password: ctx.DEMO_AGENT.password });
    assert.equal((await agent.get('/agent.html')).status, 200);
    const { c } = await registerUser(ctx.app);
    assert.equal((await c.get('/agent.html')).status, 403);
  });
});
