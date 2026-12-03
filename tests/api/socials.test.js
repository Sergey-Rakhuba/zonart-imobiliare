import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, client, newClient, registerUser, staff, lastAudit, ADMIN } from './helpers.js';
import { normalizeSocials, publicSocials } from '../../src/lib/socials.js';

let ctx, anon, admin;
before(async () => {
  ctx = await setup();
  anon = await client(ctx.app).init();
  admin = await newClient(ctx.app, ADMIN);
});
after(teardown);

describe('соцсети агента: разбор ввода', () => {
  const ok = (net, input, url) => {
    const r = normalizeSocials({ [net]: input });
    assert.deepEqual(r.fields, {}, `${net}: «${input}» должно приниматься`);
    assert.equal(r.value[net], url, `${net}: «${input}»`);
  };
  const bad = (net, input) => assert.equal(normalizeSocials({ [net]: input }).fields[`socials.${net}`], 'social_link', `${net}: «${input}»`);

  test('ссылки, @имена и номера приводятся к одной ссылке', () => {
    ok('facebook', 'https://www.facebook.com/zonart.imobiliare/', 'https://www.facebook.com/zonart.imobiliare');
    ok('facebook', 'm.facebook.com/profile.php?id=100012345678', 'https://www.facebook.com/profile.php?id=100012345678');
    ok('facebook', 'zonart.imobiliare', 'https://www.facebook.com/zonart.imobiliare');
    ok('instagram', '@zonart.md', 'https://www.instagram.com/zonart.md');
    ok('instagram', 'https://instagram.com/zonart_md?igsh=abc', 'https://www.instagram.com/zonart_md');
    ok('tiktok', '@zonart.md', 'https://www.tiktok.com/@zonart.md');
    ok('tiktok', 'https://www.tiktok.com/@zonart.md?lang=ru', 'https://www.tiktok.com/@zonart.md');
    ok('telegram', '@zonart_agent', 'https://t.me/zonart_agent');
    ok('telegram', 't.me/zonart_agent', 'https://t.me/zonart_agent');
    ok('telegram', '+373 69 123 456', 'https://t.me/+37369123456');
    ok('whatsapp', '+373 (69) 123-456', 'https://wa.me/37369123456');
    ok('whatsapp', 'https://wa.me/37369123456', 'https://wa.me/37369123456');
    ok('viber', '+373 69 123 456', 'viber://chat?number=%2B37369123456');
    ok('viber', 'viber://chat?number=%2B37369123456', 'viber://chat?number=%2B37369123456');
  });

  test('чужие сайты, скрипты и мусор отклоняются', () => {
    bad('facebook', 'https://evil.example/zonart');
    bad('facebook', 'javascript:alert(1)');
    bad('instagram', 'https://instagram.com.evil.example/x');
    bad('instagram', '<script>');
    bad('tiktok', 'https://www.tiktok.com/');
    bad('telegram', '@ab');
    bad('whatsapp', 'zonart');
    bad('whatsapp', '+373 12');
    bad('viber', 'viber://forward?text=hi');
  });

  test('пустое значение удаляет сеть; наружу отдаются только безопасные ссылки', () => {
    const r = normalizeSocials({ facebook: '' }, { facebook: 'https://www.facebook.com/a.b.c.d', viber: 'viber://chat?number=%2B37369123456' });
    assert.deepEqual(r.value, { viber: 'viber://chat?number=%2B37369123456' });
    assert.deepEqual(publicSocials({ facebook: 'javascript:alert(1)', instagram: 'https://www.instagram.com/x', other: 'https://x' }),
      { instagram: 'https://www.instagram.com/x' });
  });
});

describe('соцсети агента: профиль и публичная карточка', () => {
  test('агент сохраняет соцсети в профиле → иконки в /api/agents, на баннере и в объекте; изменения в журнале', async () => {
    const ag = await staff(ctx.app, admin, 'agent', 'Agent Social');
    const r = await ag.c.patch('/api/account/profile', { socials: { instagram: '@zonart.test', whatsapp: '+373 69 000 111', viber: '+373 69 000 111' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const me = (await ag.c.get('/api/auth/me')).body.user;
    assert.deepEqual(me.socials, {
      instagram: 'https://www.instagram.com/zonart.test', whatsapp: 'https://wa.me/37369000111', viber: 'viber://chat?number=%2B37369000111',
    });
    const pub = (await anon.get('/api/agents')).body.items.find((a) => a.id === ag.id);
    assert.deepEqual(pub.socials, me.socials);
    assert.deepEqual((await anon.get(`/api/agents/${ag.id}`)).body.socials, me.socials);

    // удаление одной сети не трогает остальные
    await ag.c.patch('/api/account/profile', { socials: { viber: '' } });
    const after = (await anon.get(`/api/agents/${ag.id}`)).body.socials;
    assert.ok(!('viber' in after) && after.instagram && after.whatsapp);

    const logs = await lastAudit(ctx.query, `entity='user' AND entity_id=$1 AND field LIKE 'socials.%'`, [String(ag.id)]);
    assert.ok(logs.some((l) => l.field === 'socials.instagram' && l.new_value === 'https://www.instagram.com/zonart.test'));
    assert.ok(logs.some((l) => l.field === 'socials.viber' && l.new_value === null));
  });

  test('неверная ссылка — ошибка у поля, ничего не сохраняется', async () => {
    const ag = await staff(ctx.app, admin, 'agent', 'Agent Wrong');
    const r = await ag.c.patch('/api/account/profile', { full_name: 'Agent Renamed', socials: { facebook: 'https://evil.example/x' } });
    assert.equal(r.status, 422);
    assert.ok(r.body.fields['socials.facebook']);
    const me = (await ag.c.get('/api/auth/me')).body.user;
    assert.equal(me.full_name, 'Agent Wrong');
    assert.deepEqual(me.socials, {});
  });

  test('соцсети в карточке объекта; обычный пользователь соцсети агента не задаёт', async () => {
    const { rows: [l] } = await ctx.query(`SELECT l.id, l.agent_id FROM listings l WHERE l.status='published' ORDER BY l.id LIMIT 1`);
    await ctx.query(`UPDATE users SET socials='{"telegram":"https://t.me/zonart_demo"}' WHERE id=$1`, [l.agent_id]);
    const item = (await anon.get(`/api/listings/${l.id}`)).body;
    assert.deepEqual(item.agent_socials, { telegram: 'https://t.me/zonart_demo' });

    const u = await registerUser(ctx.app);
    await u.c.patch('/api/account/profile', { socials: { instagram: '@someone' } });
    const me = (await u.c.get('/api/auth/me')).body.user;
    assert.deepEqual(me.socials, {});
  });
});
