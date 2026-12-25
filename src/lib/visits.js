// Посещаемость сайта: считаем открытия страниц на сервере, без сторонних счётчиков и cookie.
import crypto from 'node:crypto';
import { query } from '../db.js';
import { config } from '../config.js';

export const SITE_TZ = process.env.SITE_TZ || 'Europe/Chisinau';
const TODAY = `(now() AT TIME ZONE '${SITE_TZ.replace(/'/g, '')}')::date`;

// Страницы сайта, которые считаем (403/404 и служебные адреса — нет)
const PAGES = new Set(['index', 'catalog', 'listing', 'map', 'agents', 'contacts', 'page', 'login', 'account', 'agent', 'admin', 'logs']);
const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|viber|curl|wget|python|node-fetch|axios|go-http|java\/|monitor|uptime|lighthouse|pingdom|headlesschrome/i;

export function isBot(ua) {
  return !ua || BOT_RE.test(ua);
}

export function pageName(path) {
  const m = /^\/(?:([a-z]+)(?:\.html)?)?\/?$/.exec(path);
  if (!m) return null;
  const name = m[1] || 'index';
  return PAGES.has(name) ? name : null;
}

function visitorKey(req, day) {
  if (req.user) return `u:${req.user.id}`;
  return crypto.createHmac('sha256', config.sessionSecret)
    .update(`${day}|${req.ip}|${req.get('user-agent') || ''}`).digest('base64url').slice(0, 22);
}

/** Middleware: одна строка на посетителя в день, повторные открытия только увеличивают hits. */
export function trackVisits({ skipBots = true } = {}) {
  return (req, _res, next) => {
    if (req.method !== 'GET' || !pageName(req.path)) return next();
    const purpose = String(req.get('sec-purpose') || req.get('purpose') || '');
    if (/prefetch|prerender/i.test(purpose)) return next();
    if (skipBots && isBot(req.get('user-agent'))) return next();
    const day = new Date().toLocaleDateString('sv-SE', { timeZone: SITE_TZ });
    query(
      `INSERT INTO site_visits (day, visitor, user_id) VALUES ($1::date, $2, $3)
       ON CONFLICT (day, visitor) DO UPDATE SET hits = site_visits.hits + 1, last_at = now(),
         user_id = COALESCE(EXCLUDED.user_id, site_visits.user_id)`,
      [day, visitorKey(req, day), req.user?.id ?? null],
    ).catch((err) => console.error('[visits]', err.message));
    next();
  };
}

/** Цифры для строки статистики в админке. */
export async function visitStats() {
  const { rows } = await query(`
    SELECT
      (SELECT count(*) FROM site_visits WHERE day = ${TODAY} AND user_id IS NULL)::int        AS anonymous_today,
      (SELECT count(*) FROM site_visits WHERE day = ${TODAY} AND user_id IS NOT NULL)::int    AS registered_today,
      (SELECT COALESCE(sum(hits), 0) FROM site_visits WHERE day = ${TODAY})::int              AS views_today,
      (SELECT count(*) FROM users)::int                                                       AS registered_total,
      (SELECT count(*) FROM users WHERE (created_at AT TIME ZONE '${SITE_TZ.replace(/'/g, '')}')::date = ${TODAY})::int AS new_today,
      ${TODAY}::text AS day`);
  return rows[0];
}
