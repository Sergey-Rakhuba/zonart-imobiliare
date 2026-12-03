import pg from 'pg';
import { config } from './config.js';

// NUMERIC и BIGINT приходят строками; для API удобнее числа (суммы и id в безопасных пределах).
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

/**
 * Настройки pg.Pool по строке подключения.
 * - sslmode=require (так выдаёт Neon) pg и сейчас понимает как verify-full — пишем это явно:
 *   сертификат сервера проверяется, и pg не печатает предупреждение о смене смысла sslmode.
 * - channel_binding=require (Neon) — SCRAM-SHA-256-PLUS, пароль привязан к TLS-соединению.
 * - DATABASE_SSL=1 без sslmode в строке — TLS без проверки сертификата (хостинги с самоподписанным сертификатом).
 */
export function poolOptions(connectionString, { max = Number(process.env.DB_POOL_MAX || 10) } = {}) {
  const url = new URL(connectionString);
  const p = url.searchParams;
  const opts = { max };
  if (p.get('sslmode') === 'require' && !p.has('uselibpqcompat')) p.set('sslmode', 'verify-full');
  if (p.get('channel_binding') === 'require') opts.enableChannelBinding = true;
  p.delete('channel_binding');
  if (!p.has('sslmode') && config.databaseSsl) opts.ssl = { rejectUnauthorized: false };
  opts.connectionString = url.toString();
  return opts;
}

export const pool = new pg.Pool(poolOptions(config.databaseUrl));

pool.on('error', (err) => console.error('[db] idle client error', err.message));

/**
 * Прямое подключение для миграций (Neon советует не гонять DDL через PgBouncer).
 * Если отдельной строки нет — тот же pool. Закрывать: closeDirect(p).
 */
export function directPool() {
  if (config.databaseUrlDirect === config.databaseUrl) return pool;
  const p = new pg.Pool(poolOptions(config.databaseUrlDirect, { max: 2 }));
  p.on('error', (err) => console.error('[db] direct client error', err.message));
  return p;
}

export const closeDirect = (p) => (p === pool ? Promise.resolve() : p.end());

export const query = (text, params) => pool.query(text, params);

/** Выполняет fn(client) в одной транзакции. Изменение и его запись в журнал коммитятся вместе. */
export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
