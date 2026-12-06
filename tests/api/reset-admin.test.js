import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, client, newClient, registerUser, lastAudit, ADMIN } from './helpers.js';
import { resetAdmin } from '../../src/lib/bootstrap.js';

let ctx;
before(async () => { ctx = await setup(); });
after(teardown);

const tryLogin = async (email, password) => (await (await client(ctx.app).init()).post('/api/auth/login', { email, password }));

describe('аварийный сброс пароля администратора (локальная версия)', () => {
  test('существующий админ: новый пароль работает, старый нет, его сессии закрыты, запись в журнале', async () => {
    const before = await newClient(ctx.app, ADMIN);
    const r = await resetAdmin({ email: ADMIN.email.toUpperCase(), password: 'Novaparola77' });
    assert.equal(r.created, false);
    assert.equal((await before.get('/api/auth/me')).body.user, null, 'старая сессия закрыта');
    assert.equal((await tryLogin(ADMIN.email, ADMIN.password)).status, 401);
    const ok = await tryLogin(ADMIN.email, 'Novaparola77');
    assert.equal(ok.status, 200);
    assert.equal(ok.body.role, 'admin');
    assert.ok(!ok.body.needPassword);
    const logs = await lastAudit(ctx.query, `action='PASSWORD_RESET' AND entity_id=$1`, [String(r.id)]);
    assert.equal(logs[0].actor_role, 'system');
  });

  test('снимает блокировку, бан и обязательную смену пароля; обычный пользователь становится админом', async () => {
    const u = await registerUser(ctx.app);
    await ctx.query(`UPDATE users SET is_blocked=TRUE, must_change_password=TRUE, locked_until=now()+interval '1 hour' WHERE id=$1`, [u.id]);
    await resetAdmin({ email: u.email, password: 'Adminul2026' });
    const ok = await tryLogin(u.email, 'Adminul2026');
    assert.equal(ok.status, 200);
    assert.equal(ok.body.role, 'admin');
    assert.ok(!ok.body.needPassword);
  });

  test('нового email нет в базе — создаётся администратор', async () => {
    const r = await resetAdmin({ email: 'boss@zonart.md', password: 'Boss12345' });
    assert.equal(r.created, true);
    assert.equal((await tryLogin('boss@zonart.md', 'Boss12345')).body.role, 'admin');
  });

  test('неверный email или слабый пароль — ошибка, ничего не меняется', async () => {
    await assert.rejects(resetAdmin({ email: 'not-an-email', password: 'Strong12345' }), /ADMIN_EMAIL/);
    await assert.rejects(resetAdmin({ email: 'boss@zonart.md', password: 'short' }), /8 символов/);
    assert.equal((await tryLogin('boss@zonart.md', 'Boss12345')).status, 200);
  });
});
