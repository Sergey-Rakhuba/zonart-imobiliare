import crypto from 'node:crypto';
import { config } from '../config.js';
import { query } from '../db.js';

export const SESSION_COOKIE = 'zid';

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function cookieOptions(maxAgeMs) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.secureCookies,
    path: '/',
    maxAge: maxAgeMs,
  };
}

/** Создаёт сессию. В БД — только sha256 от токена. */
export async function createSession(db, res, req, userId, stage = 'full') {
  const token = crypto.randomBytes(32).toString('base64url');
  const ttl = config.sessionHours * 3600 * 1000;
  await (db || { query }).query(
    `INSERT INTO sessions (token_hash, user_id, stage, ip, user_agent, expires_at)
     VALUES ($1,$2,$3,$4,$5, now() + make_interval(secs => $6))`,
    [sha256(token), userId, stage, req.ip || '', String(req.get('user-agent') || '').slice(0, 300), ttl / 1000],
  );
  res.cookie(SESSION_COOKIE, token, cookieOptions(ttl));
  return token;
}

export async function loadSession(req) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token || typeof token !== 'string' || token.length > 100) return null;
  const { rows } = await query(
    `SELECT s.id AS session_id, s.stage, u.id, u.email, u.full_name, u.role, u.is_blocked, u.phone, u.phone_code,
            u.social, u.socials, u.lang, u.telegram_chat_id, u.telegram_username, u.password_hash IS NOT NULL AS has_password, u.google_sub IS NOT NULL AS has_google
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)],
  );
  const row = rows[0];
  if (!row || row.is_blocked) return null;
  return row;
}

export async function destroySession(req, res) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) await query('DELETE FROM sessions WHERE token_hash=$1', [sha256(String(token))]);
  res.clearCookie(SESSION_COOKIE, { path: '/', sameSite: 'lax', secure: config.secureCookies, httpOnly: true });
}

export async function destroyUserSessions(db, userId) {
  await (db || { query }).query('DELETE FROM sessions WHERE user_id=$1', [userId]);
}

export async function purgeExpiredSessions() {
  await query('DELETE FROM sessions WHERE expires_at < now()');
}
