import { config } from '../config.js';
import { tx } from '../db.js';
import { audit } from './audit.js';
import { hashPassword } from './passwords.js';
import { EMAIL_RE, validatePassword } from './validate.js';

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

/**
 * Аварийный сброс пароля администратора (локальная версия: «Скинути пароль адміністратора» в ZONART.command,
 * или npm run reset-admin). Если пользователя с этим email нет — создаётся администратор; если есть —
 * получает роль admin, новый пароль, снимаются блокировки и обязательная смена пароля, закрываются его сессии.
 */
export async function resetAdmin({ email, password }) {
  const e = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(e)) throw new Error('ADMIN_EMAIL некорректен');
  if (!validatePassword(password)) throw new Error('Пароль: не менее 8 символов, буквы и цифры');
  const hash = await hashPassword(password);
  return tx(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO users (email, full_name, password_hash, role) VALUES ($1, 'Administrator ZONART', $2, 'admin')
       ON CONFLICT (lower(email)) DO UPDATE SET role='admin', password_hash=EXCLUDED.password_hash, is_blocked=FALSE,
         failed_logins=0, locked_until=NULL, must_change_password=FALSE, updated_at=now()
       RETURNING id, (xmax = 0) AS created`, [e, hash]);
    const { id, created } = rows[0];
    await db.query('DELETE FROM sessions WHERE user_id=$1', [id]);
    await audit(db, null, {
      actor: { actor_id: null, actor_role: 'system', ip: '' },
      action: created ? 'CREATE' : 'PASSWORD_RESET', entity: 'user', entityId: id,
      field: created ? 'role' : 'password_hash', newValue: created ? 'admin (reset-admin)' : 'reset-admin',
    });
    return { id, created };
  });
}
