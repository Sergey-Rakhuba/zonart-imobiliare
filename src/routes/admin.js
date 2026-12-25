import express from 'express';
import multer from 'multer';
import { pool, query, tx } from '../db.js';
import { audit, auditDiff, auditOnce } from '../lib/audit.js';
import { sendError, langOf } from '../lib/messages.js';
import { hashPassword, generateTempPassword } from '../lib/passwords.js';
import { destroyUserSessions } from '../lib/sessions.js';
import { processPhoto, MAX_PHOTO_BYTES } from '../lib/images.js';
import { cleanStr, toInt, validatePassword, EMAIL_RE } from '../lib/validate.js';
import { normalizePhone } from '../../public/js/countries.js';
import { listMigrations } from '../lib/migrate.js';
import { createBackup, backupName, TABLES } from '../lib/backup.js';
import { requireRole } from '../middleware/security.js';
import { config } from '../config.js';
import { visitStats } from '../lib/visits.js';
import {
  botToken, getSetting, setSetting, getMe, pollUpdates, sendText, isPublicUrl, escapeHtml, TelegramError,
} from '../lib/telegram.js';

export const router = express.Router();
router.use(requireRole('admin'));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });
const ROLES = ['user', 'agent', 'admin', 'director'];

// ---------- Посещаемость ----------
router.get('/stats/visits', async (_req, res, next) => {
  try { res.json(await visitStats()); } catch (err) { next(err); }
});

// ---------- Пользователи ----------

router.get('/users', async (req, res, next) => {
  try {
    const params = [];
    const where = [];
    const q = cleanStr(req.query.q, 100);
    if (q) { params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`); where.push(`(email ILIKE $${params.length} OR full_name ILIKE $${params.length})`); }
    if (ROLES.includes(req.query.role)) { params.push(req.query.role); where.push(`role=$${params.length}`); }
    const perPage = 20;
    const page = Math.max(toInt(req.query.page, { min: 1 }) || 1, 1);
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (await query(`SELECT count(*)::int AS n FROM users ${w}`, params)).rows[0].n;
    const { rows } = await query(
      `SELECT id, email, full_name, role, is_blocked, phone_code, phone, social, created_at, must_change_password,
              locked_until > now() AS is_locked, google_sub IS NOT NULL AS has_google
       FROM users ${w} ORDER BY id DESC LIMIT ${perPage} OFFSET ${(page - 1) * perPage}`, params);
    res.json({ items: rows, total, page, pages: Math.max(1, Math.ceil(total / perPage)) });
  } catch (err) {
    next(err);
  }
});

router.post('/users', async (req, res, next) => {
  try {
    const b = req.body || {};
    const fields = {};
    const email = cleanStr(b.email, 254).toLowerCase();
    const fullName = cleanStr(b.full_name, 120);
    const role = ROLES.includes(b.role) ? b.role : null;
    if (!EMAIL_RE.test(email)) fields.email = 'email';
    if (fullName.split(' ').filter((x) => x.length >= 2).length < 2) fields.full_name = 'full_name';
    // Пароль можно не задавать — сгенерируем временный. В любом случае при первом входе
    // сотрудник обязан сменить его на свой.
    const generated = !b.password;
    const password = generated ? generateTempPassword() : b.password;
    if (!validatePassword(password)) fields.password = 'password_weak';
    if (!role) fields.role = 'required';
    let phone = null;
    if (b.phone) { phone = normalizePhone(b.phone_country || 'MD', b.phone); if (!phone.ok) fields.phone = 'phone'; }
    if (Object.keys(fields).length) return sendError(req, res, 422, 'invalid', fields);
    const hash = await hashPassword(password);
    const id = await tx(async (db) => {
      const { rows } = await db.query(
        `INSERT INTO users (email, full_name, password_hash, role, phone_code, phone, must_change_password) VALUES ($1,$2,$3,$4,$5,$6,TRUE) RETURNING id`,
        [email, fullName, hash, role, phone?.code || null, phone?.number || null]);
      await auditDiff(db, req, { action: 'CREATE', entity: 'user', entityId: rows[0].id, before: {}, after: { email, full_name: fullName, role } });
      return rows[0].id;
    });
    res.status(201).json({ ok: true, id, ...(generated && { temp_password: password }) });
  } catch (err) {
    if (err.code === '23505') return sendError(req, res, 409, 'email_taken', { email: 'email_taken' });
    next(err);
  }
});

/**
 * Сброс пароля: выдаётся временный пароль (показывается администратору один раз),
 * все сессии пользователя закрываются, при следующем входе он обязан задать свой пароль.
 */
router.post('/users/:id/reset-password', async (req, res, next) => {
  try {
    const id = toInt(req.params.id, { min: 1 });
    if (id === Number(req.user.id)) return sendError(req, res, 409, 'self_reset');
    const temp = generateTempPassword();
    const hash = await hashPassword(temp);
    const found = await tx(async (db) => {
      const { rowCount } = await db.query(
        `UPDATE users SET password_hash=$1, must_change_password=TRUE, failed_logins=0, locked_until=NULL, updated_at=now() WHERE id=$2`,
        [hash, id || 0]);
      if (!rowCount) return false;
      await destroyUserSessions(db, id);
      await audit(db, req, { action: 'PASSWORD_RESET', entity: 'user', entityId: id, field: 'password_hash', oldValue: 'x', newValue: 'temporary' });
      return true;
    });
    if (!found) return sendError(req, res, 404, 'not_found');
    res.json({ ok: true, temp_password: temp });
  } catch (err) {
    next(err);
  }
});

/** Смена роли / блокировка. При смене роли или блокировке все сессии пользователя сбрасываются. */
router.patch('/users/:id', async (req, res, next) => {
  try {
    const id = toInt(req.params.id, { min: 1 });
    const b = req.body || {};
    const changes = {};
    if (b.role !== undefined) { if (!ROLES.includes(b.role)) return sendError(req, res, 422, 'invalid', { role: 'invalid' }); changes.role = b.role; }
    if (b.is_blocked !== undefined) changes.is_blocked = b.is_blocked === true;
    if (b.unlock === true) { changes.locked_until = null; changes.failed_logins = 0; }
    const result = await tx(async (db) => {
      const before = (await db.query('SELECT id, role, is_blocked, locked_until, failed_logins FROM users WHERE id=$1 FOR UPDATE', [id || 0])).rows[0];
      if (!before) return { status: 404 };
      const losesAdmin = before.role === 'admin' && ((changes.role && changes.role !== 'admin') || changes.is_blocked === true);
      if (losesAdmin) {
        const n = (await db.query(`SELECT count(*)::int AS n FROM users WHERE role='admin' AND NOT is_blocked`)).rows[0].n;
        if (n <= 1) return { status: 409 };
      }
      const keys = Object.keys(changes);
      if (!keys.length) return { status: 200 };
      await db.query(`UPDATE users SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [id, ...keys.map((k) => changes[k])]);
      await auditDiff(db, req, { entity: 'user', entityId: id, before, after: changes, fields: keys });
      if ((changes.role && changes.role !== before.role) || (changes.is_blocked && !before.is_blocked)) {
        await destroyUserSessions(db, id);
        await audit(db, req, { action: 'SESSIONS_RESET', entity: 'user', entityId: id, field: 'reason', newValue: changes.role && changes.role !== before.role ? 'role changed' : 'blocked' });
      }
      return { status: 200 };
    });
    if (result.status === 404) return sendError(req, res, 404, 'not_found');
    if (result.status === 409) return sendError(req, res, 409, 'last_admin');
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- Журнал событий по пользователям ----------
// В историю пользователя входят его собственные действия (actor_id) и действия других над его
// учётной записью (entity='user', entity_id=id): смена роли, блокировка, сброс пароля.

/** Список всех пользователей сайта с числом событий и временем последнего действия. */
router.get('/events/users', async (req, res, next) => {
  try {
    const params = [];
    const where = [];
    const q = cleanStr(req.query.q, 100);
    if (q) { params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`); where.push(`(u.email ILIKE $${params.length} OR u.full_name ILIKE $${params.length})`); }
    if (ROLES.includes(req.query.role)) { params.push(req.query.role); where.push(`u.role=$${params.length}`); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const perPage = 30;
    const page = Math.max(toInt(req.query.page, { min: 1 }) || 1, 1);
    const total = (await query(`SELECT count(*)::int AS n FROM users u ${w}`, params)).rows[0].n;
    const { rows } = await query(
      `SELECT u.id, u.full_name, u.email, u.role, u.is_blocked, u.created_at,
              (SELECT count(*)::int FROM audit_logs a WHERE a.actor_id = u.id OR (a.entity = 'user' AND a.entity_id = u.id::text)) AS events,
              (SELECT max(a.created_at) FROM audit_logs a WHERE a.actor_id = u.id) AS last_at
       FROM users u ${w}
       ORDER BY last_at DESC NULLS LAST, u.id DESC LIMIT ${perPage} OFFSET ${(page - 1) * perPage}`, params);
    const all = (await query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n;
    res.json({ items: rows, total, page, pages: Math.max(1, Math.ceil(total / perPage)), all_events: all });
  } catch (err) {
    next(err);
  }
});

/**
 * События: по одному пользователю (user_id) или все. scope: all — всё, by — только его действия,
 * about — только действия других над ним. Фильтры: action, from, to (даты), q (текст).
 */
router.get('/events', async (req, res, next) => {
  try {
    const q = req.query;
    const where = [];
    const params = [];
    const add = (sql, v) => { params.push(v); where.push(sql.replaceAll('?', `$${params.length}`)); };
    const userId = q.user_id ? toInt(q.user_id, { min: 1 }) : null;
    if (q.user_id && !userId) return sendError(req, res, 400, 'invalid');
    let user = null;
    if (userId) {
      user = (await query(
        `SELECT id, full_name, email, role, is_blocked, created_at, phone_code, phone, google_sub IS NOT NULL AS has_google
         FROM users WHERE id=$1`, [userId])).rows[0];
      if (!user) return sendError(req, res, 404, 'not_found');
      // $1 — id числом (actor_id), $2 — текстом (entity_id)
      if (q.scope === 'by') { params.push(userId); where.push('a.actor_id = $1'); }
      else if (q.scope === 'about') { params.push(userId, String(userId)); where.push(`a.entity = 'user' AND a.entity_id = $2 AND a.actor_id IS DISTINCT FROM $1`); }
      else { params.push(userId, String(userId)); where.push(`(a.actor_id = $1 OR (a.entity = 'user' AND a.entity_id = $2))`); }
    }
    const base = [...where];
    const baseParams = [...params];
    if (q.action) add('a.action = ?', cleanStr(q.action, 40));
    if (q.from && !Number.isNaN(Date.parse(q.from))) add('a.created_at >= ?', new Date(q.from));
    if (q.to && !Number.isNaN(Date.parse(q.to))) add(`a.created_at < (?::timestamptz + interval '1 day')`, new Date(q.to));
    const text = cleanStr(q.q, 100);
    if (text) add('(a.old_value ILIKE ? OR a.new_value ILIKE ? OR a.field ILIKE ? OR a.entity ILIKE ? OR a.entity_id ILIKE ? OR a.ip ILIKE ?)', `%${text.replace(/[%_\\]/g, '\\$&')}%`);
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const perPage = Math.min(toInt(q.per_page, { min: 10, max: 200 }) || 50, 200);
    const page = Math.max(toInt(q.page, { min: 1 }) || 1, 1);
    const total = (await query(`SELECT count(*)::int AS n FROM audit_logs a ${w}`, params)).rows[0].n;
    const { rows } = await query(
      `SELECT a.id, a.created_at, a.actor_id, a.actor_role, u.full_name AS actor_name, u.email AS actor_email,
              a.action, a.entity, a.entity_id, a.field, a.old_value, a.new_value, a.ip
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id ${w}
       ORDER BY a.id DESC LIMIT ${perPage} OFFSET ${(page - 1) * perPage}`, params);
    // действия для фильтра — по тому же пользователю, без остальных фильтров
    const actions = (await query(
      `SELECT DISTINCT a.action FROM audit_logs a ${base.length ? `WHERE ${base.join(' AND ')}` : ''} ORDER BY a.action`,
      baseParams)).rows.map((r) => r.action);
    if (user) {
      user.last_at = (await query('SELECT max(created_at) AS t FROM audit_logs WHERE actor_id=$1', [userId])).rows[0].t;
      // кто открывал чужую историю — тоже в журнал (не чаще раза в 10 минут)
      if (userId !== Number(req.user.id)) await auditOnce(req, { action: 'READ_SENSITIVE', entity: 'user', entityId: userId, field: 'events' }, 10);
    }
    res.json({
      user,
      items: rows.map((r) => ({ ...r, about: userId ? String(r.actor_id) !== String(userId) : false })),
      total, page, pages: Math.max(1, Math.ceil(total / perPage)), actions,
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Тексты ----------

router.get('/texts', async (_req, res, next) => {
  try {
    const { rows } = await query('SELECT key, ro, ru, en, updated_at FROM site_texts ORDER BY key');
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
});

router.put('/texts/:key', async (req, res, next) => {
  try {
    const key = cleanStr(req.params.key, 80);
    if (!/^[a-z0-9_.-]+$/i.test(key)) return sendError(req, res, 422, 'invalid', { key: 'invalid' });
    const v = { ro: cleanStr(req.body?.ro, 20000), ru: cleanStr(req.body?.ru, 20000), en: cleanStr(req.body?.en, 20000) };
    await tx(async (db) => {
      const before = (await db.query('SELECT ro, ru, en FROM site_texts WHERE key=$1 FOR UPDATE', [key])).rows[0] || {};
      await db.query(`INSERT INTO site_texts (key, ro, ru, en) VALUES ($1,$2,$3,$4)
        ON CONFLICT (key) DO UPDATE SET ro=EXCLUDED.ro, ru=EXCLUDED.ru, en=EXCLUDED.en, updated_at=now()`, [key, v.ro, v.ru, v.en]);
      await auditDiff(db, req, { action: before.ro === undefined ? 'CREATE' : 'UPDATE', entity: 'site_text', entityId: key, before, after: v });
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- Слайды ----------

const SLIDE_FIELDS = ['title_ro', 'title_ru', 'title_en', 'subtitle_ro', 'subtitle_ru', 'subtitle_en', 'cta_ro', 'cta_ru', 'cta_en', 'link', 'sort', 'active'];

router.get('/slides', async (_req, res, next) => {
  try {
    const { rows } = await query(`SELECT id, sort, scene, ${SLIDE_FIELDS.filter((f) => f !== 'sort').join(',')}, image IS NOT NULL AS has_image,
      extract(epoch FROM updated_at)::bigint AS v FROM slides ORDER BY sort, id`);
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
});

router.patch('/slides/:id', async (req, res, next) => {
  try {
    const id = toInt(req.params.id, { min: 1 });
    const b = req.body || {};
    const changes = {};
    for (const f of SLIDE_FIELDS) {
      if (b[f] === undefined) continue;
      if (f === 'sort') { const n = toInt(b.sort, { min: 0, max: 1000 }); if (n === undefined || n === null) return sendError(req, res, 422, 'invalid', { sort: 'invalid' }); changes.sort = n; }
      else if (f === 'active') changes.active = b.active === true;
      else if (f === 'link') {
        const l = cleanStr(b.link, 300);
        if (l && !/^\/[^/]/.test(l) && l !== '/') return sendError(req, res, 422, 'invalid', { link: 'invalid' });
        changes.link = l || '/catalog.html';
      } else changes[f] = cleanStr(b[f], 300);
    }
    const keys = Object.keys(changes);
    const found = await tx(async (db) => {
      const before = (await db.query(`SELECT ${SLIDE_FIELDS.join(',')} FROM slides WHERE id=$1 FOR UPDATE`, [id || 0])).rows[0];
      if (!before) return false;
      if (keys.length) {
        await db.query(`UPDATE slides SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [id, ...keys.map((k) => changes[k])]);
        await auditDiff(db, req, { entity: 'slide', entityId: id, before, after: changes, fields: keys });
      }
      return true;
    });
    if (!found) return sendError(req, res, 404, 'not_found');
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post('/slides/:id/image', (req, res, next) => {
  upload.single('image')(req, res, async (uploadErr) => {
    try {
      if (uploadErr) return sendError(req, res, uploadErr.code === 'LIMIT_FILE_SIZE' ? 413 : 400, uploadErr.code === 'LIMIT_FILE_SIZE' ? 'photo_size' : 'invalid');
      const id = toInt(req.params.id, { min: 1 });
      if (!req.file) return sendError(req, res, 422, 'invalid', { image: 'required' });
      const p = await processPhoto(req.file.buffer, { maxWidth: 2200, thumbWidth: 320 });
      const ok = await tx(async (db) => {
        const r = await db.query('UPDATE slides SET image=$1, image_mime=$2, updated_at=now() WHERE id=$3', [p.data, p.mime, id || 0]);
        if (!r.rowCount) return false;
        await audit(db, req, { action: 'UPDATE', entity: 'slide', entityId: id, field: 'image', oldValue: 'x', newValue: 'x' });
        return true;
      });
      if (!ok) return sendError(req, res, 404, 'not_found');
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });
});

router.delete('/slides/:id/image', async (req, res, next) => {
  try {
    const id = toInt(req.params.id, { min: 1 });
    await tx(async (db) => {
      const r = await db.query('UPDATE slides SET image=NULL, image_mime=NULL, updated_at=now() WHERE id=$1 AND image IS NOT NULL', [id || 0]);
      if (r.rowCount) await audit(db, req, { action: 'UPDATE', entity: 'slide', entityId: id, field: 'image', oldValue: 'x', newValue: null });
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- Обращения ----------

router.get('/contacts', async (req, res, next) => {
  try {
    const page = Math.max(toInt(req.query.page, { min: 1 }) || 1, 1);
    const total = (await query('SELECT count(*)::int AS n FROM contact_messages')).rows[0].n;
    const { rows } = await query('SELECT id, name, email, phone, message, handled, created_at FROM contact_messages ORDER BY handled, id DESC LIMIT 20 OFFSET $1', [(page - 1) * 20]);
    await audit(null, req, { action: 'READ_SENSITIVE', entity: 'contact_message', field: 'list', newValue: `page ${page}` });
    res.json({ items: rows, total, page, pages: Math.max(1, Math.ceil(total / 20)) });
  } catch (err) {
    next(err);
  }
});

router.patch('/contacts/:id', async (req, res, next) => {
  try {
    const id = toInt(req.params.id, { min: 1 });
    const handled = req.body?.handled === true;
    await tx(async (db) => {
      const before = (await db.query('SELECT handled FROM contact_messages WHERE id=$1 FOR UPDATE', [id || 0])).rows[0];
      if (!before) return;
      await db.query('UPDATE contact_messages SET handled=$1 WHERE id=$2', [handled, id]);
      await auditDiff(db, req, { entity: 'contact_message', entityId: id, before, after: { handled } });
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- Telegram-бот для рекламы ----------

export function tgError(req, res, err) {
  if (err instanceof TelegramError) return sendError(req, res, err.code === 'tg_not_configured' ? 409 : 502, err.code);
  throw err;
}

async function telegramState() {
  const token = await botToken();
  const { rows: chats } = await query(
    `SELECT chat_id, type, title, username, active, updated_at FROM telegram_chats
     ORDER BY active DESC, (type = 'private'), updated_at DESC LIMIT 50`);
  const groupId = await getSetting('telegram_group_id');
  return {
    configured: Boolean(token),
    from_env: Boolean(token) && !(await getSetting('telegram_bot_token')),
    bot: token ? { username: await getSetting('telegram_bot_username') || '' } : null,
    group: groupId ? { chat_id: groupId, title: await getSetting('telegram_group_title') || groupId } : null,
    chats,
    app_url: config.appUrl,
    public_url: isPublicUrl(config.appUrl),
  };
}

router.get('/telegram', async (_req, res, next) => {
  try {
    res.json(await telegramState());
  } catch (err) {
    next(err);
  }
});

router.put('/telegram/token', async (req, res, next) => {
  try {
    const token = cleanStr(req.body?.token, 100);
    if (token && !/^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(token)) return sendError(req, res, 422, 'invalid', { token: 'invalid' });
    let me = null;
    if (token) {
      try {
        me = await getMe(token);
      } catch (err) {
        return tgError(req, res, err);
      }
    }
    await tx(async (db) => {
      await setSetting(db, 'telegram_bot_token', token || null);
      await setSetting(db, 'telegram_bot_username', me?.username || null);
      await setSetting(db, 'telegram_offset', null); // у нового бота своя очередь обновлений
      // Значение токена в журнал не пишем — только имя бота
      await audit(db, req, { action: 'UPDATE', entity: 'settings', field: 'telegram_bot', newValue: me ? `@${me.username}` : '—' });
    });
    if (token) await pollUpdates(token).catch(() => {}); // сразу подтягиваем чаты, где бот уже есть
    res.json(await telegramState());
  } catch (err) {
    next(err);
  }
});

/** Забирает новые сообщения бота: группы, куда его добавили, и личные /start агентов. */
router.post('/telegram/refresh', async (req, res, next) => {
  try {
    try {
      await pollUpdates();
    } catch (err) {
      return tgError(req, res, err);
    }
    res.json(await telegramState());
  } catch (err) {
    next(err);
  }
});

router.put('/telegram/group', async (req, res, next) => {
  try {
    const id = req.body?.chat_id == null || req.body.chat_id === '' ? null : String(req.body.chat_id);
    let title = null;
    if (id) {
      const { rows } = await query("SELECT title FROM telegram_chats WHERE chat_id=$1 AND active", [id]);
      if (!rows[0]) return sendError(req, res, 404, 'not_found');
      title = rows[0].title;
    }
    const before = await getSetting('telegram_group_title');
    await tx(async (db) => {
      await setSetting(db, 'telegram_group_id', id);
      await setSetting(db, 'telegram_group_title', title);
      await audit(db, req, { action: 'UPDATE', entity: 'settings', field: 'telegram_group', oldValue: before, newValue: title });
    });
    res.json(await telegramState());
  } catch (err) {
    next(err);
  }
});

router.post('/telegram/test', async (req, res, next) => {
  try {
    const groupId = await getSetting('telegram_group_id');
    if (!groupId) return sendError(req, res, 409, 'tg_not_configured');
    try {
      await sendText(await botToken(), groupId, `✅ <b>ZONART</b>: ${escapeHtml(TEST_TEXT[langOf(req)])}\n${escapeHtml(config.appUrl)}`);
    } catch (err) {
      return tgError(req, res, err);
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
const TEST_TEXT = { ro: 'botul este conectat la grup', ru: 'бот подключён к группе', en: 'the bot is connected to the group' };

// ---------- База данных ----------

router.get('/db', async (_req, res, next) => {
  try {
    const size = (await query('SELECT pg_size_pretty(pg_database_size(current_database())) AS pretty, pg_database_size(current_database()) AS bytes')).rows[0];
    const tables = [];
    for (const t of TABLES) {
      const r = await query(`SELECT count(*)::int AS n, pg_size_pretty(pg_total_relation_size($1)) AS size FROM ${t}`, [t]);
      tables.push({ table: t, rows: r.rows[0].n, size: r.rows[0].size });
    }
    res.json({ size, tables, migrations: await listMigrations(pool) });
  } catch (err) {
    next(err);
  }
});

router.get('/db/verify-audit', async (req, res, next) => {
  try {
    const { rows } = await query('SELECT * FROM audit_verify()');
    const total = (await query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n;
    await audit(null, req, { action: 'AUDIT_VERIFY', entity: 'audit_logs', field: 'result', newValue: rows.length ? `broken: ${rows.length}` : 'ok' });
    res.json({ ok: rows.length === 0, total, problems: rows });
  } catch (err) {
    next(err);
  }
});

router.get('/db/backup', async (req, res, next) => {
  try {
    const gz = await createBackup(pool);
    await audit(null, req, { action: 'BACKUP', entity: 'database', field: 'size', newValue: `${gz.length} bytes` });
    res.set('Content-Type', 'application/gzip');
    res.set('Content-Disposition', `attachment; filename="${backupName()}"`);
    res.send(gz);
  } catch (err) {
    next(err);
  }
});

router.get('/db/export-listings', async (req, res, next) => {
  try {
    const { rows } = await query(`SELECT l.*, u.email AS agent_email,
      (SELECT json_agg(p.id ORDER BY p.sort, p.id) FROM listing_photos p WHERE p.listing_id=l.id) AS photo_ids
      FROM listings l JOIN users u ON u.id=l.agent_id ORDER BY l.id`);
    await audit(null, req, { action: 'READ_SENSITIVE', entity: 'listing', field: 'export_json', newValue: `${rows.length} listings` });
    res.set('Content-Disposition', `attachment; filename="zonart-listings-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json({ exported_at: new Date().toISOString(), count: rows.length, items: rows });
  } catch (err) {
    next(err);
  }
});
