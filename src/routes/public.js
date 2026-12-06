import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { query, tx } from '../db.js';
import { audit, auditOnce } from '../lib/audit.js';
import { sendError } from '../lib/messages.js';
import { cleanStr, toInt, toNum, EMAIL_RE } from '../lib/validate.js';
import { normalizePhone } from '../../public/js/countries.js';
import { leadLimiter, contactLimiter } from '../middleware/security.js';
import { publicSocials } from '../lib/socials.js';

export const router = express.Router();

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public');

// Только публичные поля карточки. Служебные (cadastral_number, owner_contact, commission, notes) сюда не входят.
export const PUBLIC_COLS = `l.id, l.deal, l.type, l.is_new_build, l.title_ro, l.title_ru, l.title_en,
  l.description_ro, l.description_ru, l.description_en, l.district, l.address, l.rooms, l.area, l.floor,
  l.floors_total, l.price, l.currency, l.lat, l.lng, l.created_at`;

const DEALS = ['sale', 'rent'];
const TYPES = ['apartment', 'house', 'commercial', 'land'];
const SORTS = {
  new: 'l.created_at DESC, l.id DESC',
  price_asc: 'l.price ASC, l.id DESC',
  price_desc: 'l.price DESC, l.id DESC',
  area_desc: 'l.area DESC NULLS LAST, l.id DESC',
};

router.get('/config', (_req, res) => {
  const owner = ['logo-owner.svg', 'logo-owner.png', 'logo-owner.webp', 'logo-owner.jpg']
    .find((f) => fs.existsSync(path.join(PUBLIC_DIR, 'img', f)));
  res.json({
    googleClientId: config.googleClientId || null,
    ownerLogo: owner ? `/img/${owner}` : null,
    leadLimitPerHour: config.leadLimitPerHour,
  });
});

/** Каталог: все фильтры и пагинация выполняются в SQL с параметрами. */
router.get('/listings', async (req, res, next) => {
  try {
    const q = req.query;
    const where = [`l.status = 'published'`];
    const params = [];
    const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };

    if (q.deal) { if (!DEALS.includes(q.deal)) return sendError(req, res, 400, 'invalid'); add('l.deal = ?', q.deal); }
    if (q.type) { if (!TYPES.includes(q.type)) return sendError(req, res, 400, 'invalid'); add('l.type = ?', q.type); }
    if (q.new === '1') where.push('l.is_new_build = TRUE');
    if (q.agent) { const a = toInt(q.agent, { min: 1, max: 2147483647 }); if (!a) return sendError(req, res, 400, 'invalid'); add('l.agent_id = ?', a); }
    if (q.district) add('l.district = ?', cleanStr(q.district, 80));
    const rooms = toInt(q.rooms, { min: 1, max: 20 });
    if (rooms === undefined) return sendError(req, res, 400, 'invalid');
    if (rooms) rooms >= 4 ? add('l.rooms >= ?', rooms) : add('l.rooms = ?', rooms);
    const pmin = toNum(q.price_min, { min: 0 });
    const pmax = toNum(q.price_max, { min: 0 });
    if (pmin === undefined || pmax === undefined) return sendError(req, res, 400, 'invalid');
    if (pmin !== null) add('l.price >= ?', pmin);
    if (pmax !== null) add('l.price <= ?', pmax);
    const text = cleanStr(q.q, 80);
    if (text) add(`(l.title_ro || ' ' || l.title_ru || ' ' || l.title_en || ' ' || l.district || ' ' || l.address) ILIKE ?`, `%${text.replace(/[%_\\]/g, '\\$&')}%`);

    const perPage = Math.min(toInt(q.per_page, { min: 1, max: 48 }) || 9, 48);
    const page = Math.max(toInt(q.page, { min: 1, max: 100000 }) || 1, 1);
    const order = SORTS[q.sort] || SORTS.new;
    const whereSql = where.join(' AND ');

    const total = (await query(`SELECT count(*)::int AS n FROM listings l WHERE ${whereSql}`, params)).rows[0].n;
    const { rows } = await query(
      `SELECT ${PUBLIC_COLS},
         (SELECT p.id FROM listing_photos p WHERE p.listing_id = l.id ORDER BY p.sort, p.id LIMIT 1) AS cover_id,
         (SELECT count(*)::int FROM listing_photos p WHERE p.listing_id = l.id) AS photo_count
       FROM listings l WHERE ${whereSql} ORDER BY ${order}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, perPage, (page - 1) * perPage]);
    res.json({ items: rows, total, page, per_page: perPage, pages: Math.max(1, Math.ceil(total / perPage)) });
  } catch (err) {
    next(err);
  }
});

router.get('/listings/map', async (_req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT l.id, l.deal, l.type, l.title_ro, l.title_ru, l.title_en, l.price, l.currency, l.district, l.lat, l.lng,
         (SELECT p.id FROM listing_photos p WHERE p.listing_id = l.id ORDER BY p.sort, p.id LIMIT 1) AS cover_id
       FROM listings l WHERE l.status='published' AND l.lat IS NOT NULL AND l.lng IS NOT NULL`);
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
});

router.get('/districts', async (_req, res, next) => {
  try {
    const { rows } = await query(`SELECT district, count(*)::int AS n FROM listings WHERE status='published' GROUP BY district ORDER BY district`);
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
});

/**
 * Агенты для публичной страницы: только активные (не заблокированные) пользователи с ролью agent.
 * Наружу идут имя, рабочий телефон и сводка по опубликованным объектам — без email и служебных данных.
 */
async function publicAgents(extraWhere = '', params = []) {
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.phone_code, u.phone, u.socials,
       count(l.id)::int AS listings,
       (count(l.id) FILTER (WHERE l.deal = 'sale'))::int AS sale,
       (count(l.id) FILTER (WHERE l.deal = 'rent'))::int AS rent,
       COALESCE(array_agg(DISTINCT l.district ORDER BY l.district) FILTER (WHERE l.id IS NOT NULL), '{}') AS districts,
       COALESCE(array_agg(DISTINCT l.type ORDER BY l.type) FILTER (WHERE l.id IS NOT NULL), '{}') AS types,
       (SELECT COALESCE(json_agg(x.cover_id), '[]') FROM (
          SELECT (SELECT p.id FROM listing_photos p WHERE p.listing_id = l2.id ORDER BY p.sort, p.id LIMIT 1) AS cover_id
          FROM listings l2 WHERE l2.agent_id = u.id AND l2.status = 'published'
          ORDER BY l2.created_at DESC, l2.id DESC LIMIT 3) x WHERE x.cover_id IS NOT NULL) AS previews
     FROM users u
     LEFT JOIN listings l ON l.agent_id = u.id AND l.status = 'published'
     WHERE u.role = 'agent' AND u.is_blocked = FALSE ${extraWhere}
     GROUP BY u.id
     ORDER BY count(l.id) DESC, u.full_name, u.id`, params);
  return rows.map((r) => ({ ...r, socials: publicSocials(r.socials) }));
}

router.get('/agents', async (_req, res, next) => {
  try {
    res.json({ items: await publicAgents() });
  } catch (err) {
    next(err);
  }
});

router.get('/agents/:id', async (req, res, next) => {
  try {
    const id = toInt(req.params.id, { min: 1 });
    if (!id) return sendError(req, res, 404, 'not_found');
    const [agent] = id > 2147483647 ? [] : await publicAgents('AND u.id = $1', [id]);
    if (!agent) return sendError(req, res, 404, 'not_found');
    res.json(agent);
  } catch (err) {
    next(err);
  }
});

router.get('/listings/:id', async (req, res, next) => {
  try {
    const id = toInt(req.params.id, { min: 1 });
    if (!id) return sendError(req, res, 404, 'not_found');
    const { rows } = await query(
      `SELECT ${PUBLIC_COLS}, l.agent_id, u.full_name AS agent_name, u.phone_code AS agent_phone_code, u.phone AS agent_phone,
         u.socials AS agent_socials
       FROM listings l JOIN users u ON u.id = l.agent_id WHERE l.id=$1 AND l.status='published'`, [id]);
    if (!rows[0]) return sendError(req, res, 404, 'not_found');
    const photos = await query('SELECT id, width, height FROM listing_photos WHERE listing_id=$1 ORDER BY sort, id', [id]);
    const item = { ...rows[0], agent_socials: publicSocials(rows[0].agent_socials), photos: photos.rows };
    if (req.user) {
      item.is_favorite = (await query('SELECT 1 FROM favorites WHERE user_id=$1 AND listing_id=$2', [req.user.id, id])).rowCount > 0;
      item.in_cart = (await query('SELECT 1 FROM cart_items WHERE user_id=$1 AND listing_id=$2', [req.user.id, id])).rowCount > 0;
      await query('INSERT INTO listing_views (user_id, listing_id) VALUES ($1,$2)', [req.user.id, id]);
      // в журнал пользователя — не чаще раза в 30 минут на один объект
      await auditOnce(req, { action: 'VIEW', entity: 'listing', entityId: id }, 30);
    }
    res.json(item);
  } catch (err) {
    next(err);
  }
});

/** Фото из БД. Фото скрытой карточки видят только её агент и администратор. */
router.get('/photos/:id', async (req, res, next) => {
  try {
    const id = toInt(String(req.params.id).replace(/\.webp$/, ''), { min: 1 });
    if (!id) return sendError(req, res, 404, 'not_found');
    const thumb = req.query.size === 'thumb';
    const { rows } = await query(
      `SELECT p.mime, ${thumb ? 'p.thumb' : 'p.data'} AS bytes, l.status, l.agent_id
       FROM listing_photos p JOIN listings l ON l.id = p.listing_id WHERE p.id=$1`, [id]);
    const r = rows[0];
    if (!r) return sendError(req, res, 404, 'not_found');
    const owner = req.user && (req.user.id === r.agent_id || req.user.role === 'admin');
    if (r.status !== 'published' && !owner) return sendError(req, res, 404, 'not_found');
    res.set('Content-Type', r.mime);
    res.set('Cache-Control', r.status === 'published' ? 'public, max-age=86400' : 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(r.bytes);
  } catch (err) {
    next(err);
  }
});

const KINDS = ['presentation', 'consultation', 'buy'];

/** Заявка с карточки: без входа, лимит 10 в час с одного IP. Уходит агенту — владельцу карточки. */
const leadRate = leadLimiter();
router.post('/leads', leadRate, async (req, res, next) => {
  try {
    const b = req.body || {};
    const fields = {};
    const name = cleanStr(b.name, 100);
    const kind = String(b.kind || '');
    const listingId = toInt(b.listing_id, { min: 1 });
    if (!name || name.length < 2) fields.name = 'required';
    if (!KINDS.includes(kind)) fields.kind = 'invalid';
    let phone = null;
    if (!cleanStr(b.phone, 30)) fields.phone = 'required';
    else {
      const p = normalizePhone(String(b.phone_country || 'MD'), b.phone);
      if (!p.ok) fields.phone = 'phone'; else phone = `${p.code} ${p.number}`;
    }
    if (!listingId) fields.listing_id = 'invalid';
    if (Object.keys(fields).length) return sendError(req, res, 422, 'invalid', fields);
    const l = await query(`SELECT id, agent_id FROM listings WHERE id=$1 AND status='published'`, [listingId]);
    if (!l.rows[0]) return sendError(req, res, 404, 'not_found');
    const message = cleanStr(b.message, 1000);
    const lead = await tx(async (db) => {
      const { rows } = await db.query(
        `INSERT INTO leads (listing_id, agent_id, user_id, kind, name, phone, message, ip)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [listingId, l.rows[0].agent_id, req.user?.id || null, kind, name, phone, message, req.ip]);
      await audit(db, req, { action: 'CREATE', entity: 'lead', entityId: rows[0].id, field: 'kind', newValue: `${kind} → listing #${listingId}` });
      return rows[0];
    });
    res.status(201).json({ ok: true, id: lead.id });
  } catch (err) {
    next(err);
  }
});

router.post('/contact', contactLimiter, async (req, res, next) => {
  try {
    const b = req.body || {};
    const fields = {};
    const name = cleanStr(b.name, 100);
    const email = cleanStr(b.email, 254);
    const phone = cleanStr(b.phone, 40);
    const message = cleanStr(b.message, 3000);
    if (!name) fields.name = 'required';
    if (!email && !phone) fields.email = 'required';
    if (email && !EMAIL_RE.test(email)) fields.email = 'email';
    if (phone && phone.replace(/\D/g, '').length < 6) fields.phone = 'phone';
    if (!message) fields.message = 'required';
    else if (message.length < 5) fields.message = 'message_short';
    if (Object.keys(fields).length) return sendError(req, res, 422, 'invalid', fields);
    const id = await tx(async (db) => {
      const { rows } = await db.query(
        'INSERT INTO contact_messages (name, email, phone, message, ip) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [name, email, phone, message, req.ip]);
      await audit(db, req, { action: 'CREATE', entity: 'contact_message', entityId: rows[0].id, field: 'name', newValue: name });
      return rows[0].id;
    });
    res.status(201).json({ ok: true, id });
  } catch (err) {
    next(err);
  }
});

router.get('/slides', async (_req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, sort, scene, title_ro, title_ru, title_en, subtitle_ro, subtitle_ru, subtitle_en,
              cta_ro, cta_ru, cta_en, link, image IS NOT NULL AS has_image, extract(epoch FROM updated_at)::bigint AS v
       FROM slides WHERE active ORDER BY sort, id`);
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
});

router.get('/slides/:id/image', async (req, res, next) => {
  try {
    const id = toInt(req.params.id, { min: 1 });
    const { rows } = await query('SELECT image, image_mime FROM slides WHERE id=$1 AND image IS NOT NULL', [id || 0]);
    if (!rows[0]) return sendError(req, res, 404, 'not_found');
    res.set('Content-Type', rows[0].image_mime);
    res.set('Cache-Control', 'public, max-age=3600');
    res.send(rows[0].image);
  } catch (err) {
    next(err);
  }
});

router.get('/texts', async (_req, res, next) => {
  try {
    const { rows } = await query('SELECT key, ro, ru, en FROM site_texts');
    res.set('Cache-Control', 'no-cache');
    res.json(Object.fromEntries(rows.map((r) => [r.key, { ro: r.ro, ru: r.ru, en: r.en }])));
  } catch (err) {
    next(err);
  }
});
