import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';

const { poolOptions, pool } = await import('../../src/db.js');

test('строка Neon: sslmode=require → verify-full, channel_binding → SCRAM-PLUS', async () => {
  const o = poolOptions('postgresql://u:p@ep-x-pooler.c-8.us-east-2.aws.neon.tech/neondb?channel_binding=require&sslmode=require', { max: 3 });
  const u = new URL(o.connectionString);
  assert.equal(u.searchParams.get('sslmode'), 'verify-full');
  assert.equal(u.searchParams.has('channel_binding'), false);
  assert.equal(o.enableChannelBinding, true);
  assert.equal(o.ssl, undefined, 'TLS задаёт sslmode, проверка сертификата не отключается');
  assert.equal(o.max, 3);
});

test('локальная строка без sslmode: без TLS и без channel binding', async () => {
  const o = poolOptions('postgres://zonart:zonart@localhost:5432/zonart');
  assert.equal(o.ssl, undefined);
  assert.equal(o.enableChannelBinding, undefined);
  assert.equal(new URL(o.connectionString).search, '');
  await pool.end();
});
