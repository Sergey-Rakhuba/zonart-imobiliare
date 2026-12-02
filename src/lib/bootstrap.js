import { config } from '../config.js';
import { tx } from '../db.js';
import { audit } from './audit.js';
import { hashPassword } from './passwords.js';
import { EMAIL_RE } from './validate.js';

/** Первый администратор создаётся из ADMIN_EMAIL / ADMIN_PASSWORD, пока в системе нет ни одного администратора. */
export async function ensureAdmin({ log = console.log } = {}) {
  const email = config.adminEmail.toLowerCase();
  if (!email || !config.adminPassword) return null;
  if (!EMAIL_RE.test(email)) { log('[admin] ADMIN_EMAIL некорректен — администратор не создан'); return null; }
  return tx(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(7710302)');
    const has = await db.query(`SELECT 1 FROM users WHERE role='admin' LIMIT 1`);
    if (has.rowCount) return null;
    const hash = await hashPassword(config.adminPassword);
    const { rows } = await db.query(
      `INSERT INTO users (email, full_name, password_hash, role) VALUES ($1, 'Administrator ZONART', $2, 'admin')
       ON CONFLICT (lower(email)) DO UPDATE SET role='admin', password_hash=EXCLUDED.password_hash, is_blocked=FALSE
       RETURNING id`, [email, hash]);
    await audit(db, null, { actor: { actor_id: null, actor_role: 'system', ip: '' }, action: 'CREATE', entity: 'user', entityId: rows[0].id, field: 'role', newValue: 'admin (bootstrap from .env)' });
    log(`[admin] создан первый администратор ${email}`);
    return rows[0].id;
  });
}
