import express from 'express';
import multer from 'multer';
import { query, tx } from '../db.js';
import { audit, auditDiff, auditDenied } from '../lib/audit.js';
import { sendError, HttpError, t as sendErrorText } from '../lib/messages.js';
import { processPhoto, MAX_PHOTO_BYTES } from '../lib/images.js';
import { cleanStr, toInt, toNum } from '../lib/validate.js';
import { requireRole, translateLimiter } from '../middleware/security.js';
import { translateText, TranslateError, LANGS } from '../lib/translate.js';
import { config } from '../config.js';
import { publicSocials } from '../lib/socials.js';
import { botToken, getSetting, sendPost, TelegramError } from '../lib/telegram.js';
import { buildPosts, promoLang, PROMO_NETWORKS } from '../../public/js/promo.js';
import { sniff } from '../lib/images.js';
import sharp from 'sharp';

export const router = express.Router();
router.use(requireRole('agent', 'admin'));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, files: 10 } });

/** Загружает запись и проверяет, что она принадлежит агенту. Чужое → 403 + DENIED в журнале. */
async function owned(req, res, table, id, entity) {
  const n = toInt(id, { min: 1 });
  if (!n) { sendError(req, res, 404, 'not_found'); return null; }
  const { rows } = await query(`SELECT * FROM ${table} WHERE id=$1`, [n]);
  const row = rows[0];
  if (!row) { sendError(req, res, 404, 'not_found'); return null; }
  if (Number(row.agent_id) !== Number(req.user.id)) {
    await auditDenied(req, `not owner of ${entity} #${n}`, entity, n);
    sendError(req, res, 403, 'forbidden');
    return null;
  }
  return row;
}

function parseStart(v) {
  if (typeof v !== 'string' || v.length > 40) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ---------- Задачи (заявки) ----------

router.get('/leads', async (req, res, next) => {
  try {
    const status = ['new', 'scheduled', 'rejected'].includes(req.query.status) ? req.query.status : 'new';
    const { rows } = await query(
      `SELECT ld.id, ld.kind, ld.name, ld.phone, ld.message, ld.status, ld.comment, ld.created_at, ld.listing_id,
              l.title_ro, l.title_ru, l.title_en, l.district, l.price, l.currency
       FROM leads ld LEFT JOIN listings l ON l.id=ld.listing_id
       WHERE ld.agent_id=$1 AND ld.status=$2 ORDER BY ld.created_at DESC LIMIT 300`, [req.user.id, status]);
    const counts = await query(`SELECT kind, count(*)::int AS n FROM leads WHERE agent_id=$1 AND status='new' GROUP BY kind`, [req.user.id]);
    res.json({ items: rows, counts: Object.fromEntries(counts.rows.map((r) => [r.kind, r.n])) });
  } catch (err) {
    next(err);
  }
});

router.get('/leads/:id', async (req, res, next) => {
  try {
    const lead = await owned(req, res, 'leads', req.params.id, 'lead');
    if (!lead) return;
    res.json(lead);
  } catch (err) {
    next(err);
  }
});

router.post('/leads/:id/schedule', async (req, res, next) => {
  try {
    const lead = await owned(req, res, 'leads', req.params.id, 'lead');
    if (!lead) return;
    if (lead.status !== 'new') return sendError(req, res, 409, 'already_processed');
    const comment = cleanStr(req.body?.comment, 2000);
    const start = parseStart(req.body?.starts_at);
    const duration = toInt(req.body?.duration_min, { min: 5, max: 1440 });
    const fields = {};
    if (!comment) fields.comment = 'comment_required';
    if (!start) fields.starts_at = 'required';
    if (!duration) fields.duration_min = 'required';
    if (Object.keys(fields).length) return sendError(req, res, 422, 'invalid', fields);
    const ev = await tx(async (db) => {
      const titles = { presentation: 'Презентация', consultation: 'Консультация', buy: 'Покупка' };
      const { rows } = await db.query(
        `INSERT INTO calendar_events (agent_id, lead_id, listing_id, kind, title, starts_at, duration_min, comment)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [req.user.id, lead.id, lead.listing_id, lead.kind, `${titles[lead.kind]}: ${lead.name}, ${lead.phone}`, start, duration, comment]);
      await db.query(`UPDATE leads SET status='scheduled', comment=$1, updated_at=now() WHERE id=$2`, [comment, lead.id]);
      await auditDiff(db, req, { entity: 'lead', entityId: lead.id, before: { status: 'new', comment: lead.comment }, after: { status: 'scheduled', comment } });
      await audit(db, req, { action: 'CREATE', entity: 'calendar_event', entityId: rows[0].id, field: 'starts_at', newValue: start.toISOString() });
      return rows[0];
    });
    res.status(201).json({ ok: true, event_id: ev.id });
  } catch (err) {
    next(err);
  }
});

router.post('/leads/:id/reject', async (req, res, next) => {
  try {
    const lead = await owned(req, res, 'leads', req.params.id, 'lead');
    if (!lead) return;
    if (lead.status !== 'new') return sendError(req, res, 409, 'already_processed');
    const comment = cleanStr(req.body?.comment, 2000);
    if (!comment) return sendError(req, res, 422, 'invalid', { comment: 'comment_required' });
    await tx(async (db) => {
      await db.query(`UPDATE leads SET status='rejected', comment=$1, updated_at=now() WHERE id=$2`, [comment, lead.id]);
      await auditDiff(db, req, { entity: 'lead', entityId: lead.id, before: { status: 'new', comment: lead.comment }, after: { status: 'rejected', comment } });
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- Календарь ----------

const EVENT_KINDS = ['presentation', 'consultation', 'buy', 'showing', 'meeting', 'other'];

router.get('/events', async (req, res, next) => {
  try {
    const from = parseStart(req.query.from) || new Date(Date.now() - 45 * 864e5);
    const to = parseStart(req.query.to) || new Date(Date.now() + 75 * 864e5);
    const params = [req.user.id, from, to];
    let extra = '';
    if (EVENT_KINDS.includes(req.query.kind)) { params.push(req.query.kind); extra += ` AND kind=$${params.length}`; }
    if (['planned', 'done', 'failed'].includes(req.query.status)) { params.push(req.query.status); extra += ` AND status=$${params.length}`; }
    const { rows } = await query(
      `SELECT id, kind, title, starts_at, duration_min, status, comment, result_comment, reschedule_count, lead_id, listing_id
       FROM calendar_events WHERE agent_id=$1 AND starts_at >= $2 AND starts_at < $3 ${extra} ORDER BY starts_at`, params);
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/events', async (req, res, next) => {
  try {
    const b = req.body || {};
    const fields = {};
    const kind = EVENT_KINDS.includes(b.kind) ? b.kind : null;
    const title = cleanStr(b.title, 200);
    const start = parseStart(b.starts_at);
    const duration = toInt(b.duration_min, { min: 5, max: 1440 });
    if (!kind) fields.kind = 'required';
    if (!title) fields.title = 'required';
    if (!start) fields.starts_at = 'required';
    if (!duration) fields.duration_min = 'required';
    if (Object.keys(fields).length) return sendError(req, res, 422, 'invalid', fields);
    const id = await tx(async (db) => {
      const { rows } = await db.query(
        `INSERT INTO calendar_events (agent_id, kind, title, starts_at, duration_min, comment)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [req.user.id, kind, title, start, duration, cleanStr(b.comment, 2000)]);
      await audit(db, req, { action: 'CREATE', entity: 'calendar_event', entityId: rows[0].id, field: 'title', newValue: `${kind}: ${title} @ ${start.toISOString()}` });
      return rows[0].id;
    });
    res.status(201).json({ ok: true, id });
  } catch (err) {
    next(err);
  }
});

router.get('/events/:id', async (req, res, next) => {
  try {
    const ev = await owned(req, res, 'calendar_events', req.params.id, 'calendar_event');
    if (!ev) return;
    const h = await query('SELECT n, old_start, new_start, reason, created_at FROM event_reschedules WHERE event_id=$1 ORDER BY n', [ev.id]);
    res.json({ ...ev, reschedules: h.rows });
  } catch (err) {
    next(err);
  }
});

router.post('/events/:id/complete', async (req, res, next) => {
  try {
    const ev = await owned(req, res, 'calendar_events', req.params.id, 'calendar_event');
    if (!ev) return;
    if (ev.status !== 'planned') return sendError(req, res, 409, 'closed');
    const result = req.body?.result;
    const comment = cleanStr(req.body?.comment, 2000);
    if (!['done', 'failed'].includes(result)) return sendError(req, res, 422, 'invalid', { result: 'required' });
    if (!comment) return sendError(req, res, 422, 'invalid', { comment: 'comment_required' });
    await tx(async (db) => {
      const r = await db.query(`UPDATE calendar_events SET status=$1, result_comment=$2, updated_at=now() WHERE id=$3 AND status='planned'`, [result, comment, ev.id]);
      if (!r.rowCount) throw new HttpError(409, 'closed');
      await auditDiff(db, req, { entity: 'calendar_event', entityId: ev.id, before: { status: ev.status, result_comment: ev.result_comment }, after: { status: result, result_comment: comment } });
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post('/events/:id/reschedule', async (req, res, next) => {
  try {
    const ev = await owned(req, res, 'calendar_events', req.params.id, 'calendar_event');
    if (!ev) return;
    if (ev.status !== 'planned') return sendError(req, res, 409, 'closed');
    const start = parseStart(req.body?.starts_at);
    const reason = cleanStr(req.body?.reason ?? req.body?.comment, 2000);
    const duration = req.body?.duration_min ? toInt(req.body.duration_min, { min: 5, max: 1440 }) : ev.duration_min;
    const fields = {};
    if (!start) fields.starts_at = 'required';
    // Перенос возможен только в будущее: время сравнивается по часам сервера
    else if (start.getTime() <= Date.now()) fields.starts_at = 'reschedule_past';
    if (!reason) fields.reason = 'comment_required';
    if (!duration) fields.duration_min = 'invalid';
    if (Object.keys(fields).length) return sendError(req, res, 422, 'invalid', fields);
    const n = await tx(async (db) => {
      const r = await db.query(
        `UPDATE calendar_events SET starts_at=$1, duration_min=$2, reschedule_count=reschedule_count+1, updated_at=now()
         WHERE id=$3 AND status='planned' RETURNING reschedule_count`, [start, duration, ev.id]);
      if (!r.rowCount) throw new HttpError(409, 'closed');
      const num = r.rows[0].reschedule_count;
      await db.query(`INSERT INTO event_reschedules (event_id, n, old_start, new_start, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6)`,
        [ev.id, num, ev.starts_at, start, reason, req.user.id]);
      await audit(db, req, { action: 'RESCHEDULE', entity: 'calendar_event', entityId: ev.id, field: 'starts_at', oldValue: ev.starts_at.toISOString(), newValue: `${start.toISOString()} (перенос №${num}: ${reason})` });
      if (duration !== ev.duration_min) await audit(db, req, { action: 'UPDATE', entity: 'calendar_event', entityId: ev.id, field: 'duration_min', oldValue: ev.duration_min, newValue: duration });
      return num;
    });
    res.json({ ok: true, reschedule_count: n });
  } catch (err) {
    next(err);
  }
});

// ---------- Мои карточки ----------

const EDITABLE = {
  deal: (v) => (['sale', 'rent'].includes(v) ? v : undefined),
  type: (v) => (['apartment', 'house', 'commercial', 'land'].includes(v) ? v : undefined),
  is_new_build: (v) => v === true || v === 'true' || v === 1 || v === '1' || v === 'on',
  title_ro: (v) => cleanStr(v, 200) || undefined,
  title_ru: (v) => cleanStr(v, 200) || undefined,
  title_en: (v) => cleanStr(v, 200) || undefined,
  description_ro: (v) => cleanStr(v, 8000),
  description_ru: (v) => cleanStr(v, 8000),
  description_en: (v) => cleanStr(v, 8000),
  district: (v) => cleanStr(v, 80) || undefined,
  address: (v) => cleanStr(v, 200),
  rooms: (v) => toInt(v, { min: 0, max: 100 }),
  area: (v) => toNum(v, { min: 0, max: 1e7 }),
  floor: (v) => toInt(v, { min: -5, max: 300 }),
  floors_total: (v) => toInt(v, { min: 0, max: 300 }),
  price: (v) => { const n = toNum(v, { min: 0, max: 1e12 }); return n === null ? undefined : n; },
  currency: (v) => (['EUR', 'USD', 'MDL'].includes(v) ? v : undefined),
  lat: (v) => toNum(v, { min: -90, max: 90 }),
  lng: (v) => toNum(v, { min: -180, max: 180 }),
  status: (v) => (['published', 'hidden'].includes(v) ? v : undefined),
  cadastral_number: (v) => cleanStr(v, 100),
  owner_contact: (v) => cleanStr(v, 300),
  commission: (v) => cleanStr(v, 100),
  notes: (v) => cleanStr(v, 4000),
};
const REQUIRED = ['deal', 'type', 'title_ro', 'title_ru', 'title_en', 'district', 'price'];
const SENSITIVE = ['cadastral_number', 'owner_contact', 'commission', 'notes'];

function parseListing(body, partial) {
  const data = {};
  const fields = {};
  for (const [k, fn] of Object.entries(EDITABLE)) {
    if (body[k] === undefined) { if (!partial && REQUIRED.includes(k)) fields[k] = 'required'; continue; }
    const v = fn(body[k]);
    if (v === undefined) fields[k] = REQUIRED.includes(k) && (body[k] === '' || body[k] === null) ? 'required' : 'invalid';
    else data[k] = v;
  }
  return { data, fields };
}

/**
 * Автоперевод полей карточки: { from: 'ru', to: ['ro','en'], fields: { title, description } }
 * → { translations: { ro: { title, description }, en: {…} } }. Сохраняет агент сам — кнопкой «Сохранить».
 */
const TRANSLATABLE = { title: 200, description: 8000 };
router.post('/translate', translateLimiter, async (req, res, next) => {
  try {
    const b = req.body || {};
    const from = String(b.from || '');
    const to = Array.isArray(b.to) ? [...new Set(b.to.map(String))] : [];
    const fields = {};
    if (!LANGS.includes(from)) fields.from = 'invalid';
    if (!to.length || to.some((l) => !LANGS.includes(l) || l === from)) fields.to = 'invalid';
    const src = {};
    for (const [k, max] of Object.entries(TRANSLATABLE)) {
      if (b.fields?.[k] === undefined) continue;
      const v = cleanStr(b.fields[k], max);
      if (v) src[k] = v;
    }
    if (!Object.keys(src).length) fields.fields = 'required';
    if (Object.keys(fields).length) return sendError(req, res, 422, 'invalid', fields);
    const translations = {};
    for (const lang of to) {
      translations[lang] = {};
      for (const [k, v] of Object.entries(src)) translations[lang][k] = await translateText(v, from, lang);
    }
    res.json({ translations });
  } catch (err) {
    if (err instanceof TranslateError) {
      console.warn('[translate]', err.code, err.message);
      return sendError(req, res, err.code === 'translate_quota' ? 429 : 502, err.code);
    }
    next(err);
  }
});

router.get('/listings', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT l.id, l.deal, l.type, l.title_ro, l.title_ru, l.title_en, l.district, l.price, l.currency, l.status, l.updated_at,
        (SELECT p.id FROM listing_photos p WHERE p.listing_id=l.id ORDER BY p.sort, p.id LIMIT 1) AS cover_id,
        (SELECT count(*)::int FROM leads ld WHERE ld.listing_id=l.id AND ld.status='new') AS new_leads
       FROM listings l WHERE l.agent_id=$1 ORDER BY l.updated_at DESC`, [req.user.id]);
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
});

router.get('/listings/:id', async (req, res, next) => {
  try {
    const l = await owned(req, res, 'listings', req.params.id, 'listing');
    if (!l) return;
    const photos = await query('SELECT id, width, height, sort FROM listing_photos WHERE listing_id=$1 ORDER BY sort, id', [l.id]);
    // Чтение служебных полей фиксируется в журнале
    await audit(null, req, { action: 'READ_SENSITIVE', entity: 'listing', entityId: l.id, field: SENSITIVE.join(',') });
    res.json({ ...l, photos: photos.rows });
  } catch (err) {
    next(err);
  }
});

router.post('/listings', async (req, res, next) => {
  try {
    const { data, fields } = parseListing(req.body || {}, false);
    if (Object.keys(fields).length) return sendError(req, res, 422, 'invalid', fields);
    const keys = Object.keys(data);
    const id = await tx(async (db) => {
      const { rows } = await db.query(
        `INSERT INTO listings (agent_id, ${keys.join(',')}) VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(',')}) RETURNING id`,
        [req.user.id, ...keys.map((k) => data[k])]);
      await auditDiff(db, req, { action: 'CREATE', entity: 'listing', entityId: rows[0].id, before: {}, after: data });
      return rows[0].id;
    });
    res.status(201).json({ ok: true, id });
  } catch (err) {
    next(err);
  }
});

router.patch('/listings/:id', async (req, res, next) => {
  try {
    const l = await owned(req, res, 'listings', req.params.id, 'listing');
    if (!l) return;
    const { data, fields } = parseListing(req.body || {}, true);
    if (Object.keys(fields).length) return sendError(req, res, 422, 'invalid', fields);
    const keys = Object.keys(data);
    if (!keys.length) return res.json({ ok: true, changed: 0 });
    const changed = await tx(async (db) => {
      const before = (await db.query(`SELECT ${keys.join(',')} FROM listings WHERE id=$1 FOR UPDATE`, [l.id])).rows[0];
      await db.query(`UPDATE listings SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`,
        [l.id, ...keys.map((k) => data[k])]);
      return auditDiff(db, req, { entity: 'listing', entityId: l.id, before, after: data });
    });
    res.json({ ok: true, changed });
  } catch (err) {
    next(err);
  }
});

router.delete('/listings/:id', async (req, res, next) => {
  try {
    const l = await owned(req, res, 'listings', req.params.id, 'listing');
    if (!l) return;
    await tx(async (db) => {
      await db.query('DELETE FROM listings WHERE id=$1', [l.id]);
      await audit(db, req, { action: 'DELETE', entity: 'listing', entityId: l.id, field: 'title_ru', oldValue: l.title_ru });
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post('/listings/:id/photos', (req, res, next) => {
  upload.array('photos', 10)(req, res, async (uploadErr) => {
    try {
      if (uploadErr) {
        if (uploadErr.code === 'LIMIT_FILE_SIZE') return sendError(req, res, 413, 'photo_size');
        return sendError(req, res, 400, 'invalid');
      }
      const l = await owned(req, res, 'listings', req.params.id, 'listing');
      if (!l) return;
      const files = req.files || [];
      if (!files.length) return sendError(req, res, 422, 'invalid', { photos: 'required' });
      const processed = [];
      for (const f of files) processed.push(await processPhoto(f.buffer));
      const ids = await tx(async (db) => {
        const maxSort = (await db.query('SELECT COALESCE(max(sort), -1) AS m FROM listing_photos WHERE listing_id=$1', [l.id])).rows[0].m;
        const out = [];
        for (const [i, p] of processed.entries()) {
          const { rows } = await db.query(
            `INSERT INTO listing_photos (listing_id, mime, data, thumb, width, height, sort) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
            [l.id, p.mime, p.data, p.thumb, p.width, p.height, maxSort + 1 + i]);
          await audit(db, req, { action: 'CREATE', entity: 'listing_photo', entityId: rows[0].id, field: 'listing_id', newValue: `${l.id} (${Math.round(p.data.length / 1024)} KB webp)` });
          out.push(rows[0].id);
        }
        await db.query('UPDATE listings SET updated_at=now() WHERE id=$1', [l.id]);
        return out;
      });
      res.status(201).json({ ok: true, ids });
    } catch (err) {
      next(err);
    }
  });
});

router.delete('/photos/:pid', async (req, res, next) => {
  try {
    const pid = toInt(req.params.pid, { min: 1 });
    const { rows } = await query('SELECT p.id, p.listing_id, l.agent_id FROM listing_photos p JOIN listings l ON l.id=p.listing_id WHERE p.id=$1', [pid || 0]);
    if (!rows[0]) return sendError(req, res, 404, 'not_found');
    if (Number(rows[0].agent_id) !== Number(req.user.id)) {
      await auditDenied(req, `not owner of photo #${pid}`, 'listing_photo', pid);
      return sendError(req, res, 403, 'forbidden');
    }
    await tx(async (db) => {
      await db.query('DELETE FROM listing_photos WHERE id=$1', [pid]);
      await audit(db, req, { action: 'DELETE', entity: 'listing_photo', entityId: pid, field: 'listing_id', oldValue: rows[0].listing_id });
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/** Сделать фото обложкой (первым). */
router.post('/photos/:pid/cover', async (req, res, next) => {
  try {
    const pid = toInt(req.params.pid, { min: 1 });
    const { rows } = await query('SELECT p.id, p.listing_id, l.agent_id FROM listing_photos p JOIN listings l ON l.id=p.listing_id WHERE p.id=$1', [pid || 0]);
    if (!rows[0]) return sendError(req, res, 404, 'not_found');
    if (Number(rows[0].agent_id) !== Number(req.user.id)) {
      await auditDenied(req, `not owner of photo #${pid}`, 'listing_photo', pid);
      return sendError(req, res, 403, 'forbidden');
    }
    await tx(async (db) => {
      await db.query('UPDATE listing_photos SET sort = sort + 1 WHERE listing_id=$1', [rows[0].listing_id]);
      await db.query('UPDATE listing_photos SET sort = 0 WHERE id=$1', [pid]);
      await audit(db, req, { action: 'UPDATE', entity: 'listing_photo', entityId: pid, field: 'sort', newValue: 'cover' });
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- Реклама объявления ----------
// Telegram (общая группа и личный Telegram агента) — ботом с сервера.
// Остальные сети браузер открывает сам «в 1 клик»; сюда они приходят только для журнала.

const promoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });

/** Данные для окна «Рекламировать»: объявление, куда можно отправить, соцсети агента. */
router.get('/listings/:id/promote', async (req, res, next) => {
  try {
    const l = await owned(req, res, 'listings', req.params.id, 'listing');
    if (!l) return;
    const configured = Boolean(await botToken());
    const groupId = configured ? await getSetting('telegram_group_id') : null;
    const cover = (await query('SELECT id FROM listing_photos WHERE listing_id=$1 ORDER BY sort, id LIMIT 1', [l.id])).rows[0];
    const pick = ['id', 'deal', 'type', 'is_new_build', 'title_ro', 'title_ru', 'title_en', 'description_ro', 'description_ru', 'description_en',
      'district', 'address', 'rooms', 'area', 'floor', 'floors_total', 'price', 'currency', 'status'];
    res.json({
      listing: { ...Object.fromEntries(pick.map((k) => [k, l[k]])), cover_id: cover?.id || null },
      agent: { full_name: req.user.full_name, phone_code: req.user.phone_code, phone: req.user.phone },
      configured,
      bot: configured ? (await getSetting('telegram_bot_username')) || '' : '',
      group: groupId ? { title: (await getSetting('telegram_group_title')) || groupId } : null,
      me: { linked: Boolean(req.user.telegram_chat_id), username: req.user.telegram_username || '' },
      socials: publicSocials(req.user.socials),
      app_url: config.appUrl,
    });
  } catch (err) {
    next(err);
  }
});

/** Картинка для Telegram: присланная карточка или обложка объявления → JPEG до 1280 px. */
async function promoImage(file, listingId) {
  let src = null;
  if (file?.buffer && sniff(file.buffer)) src = file.buffer;
  if (!src) {
    const { rows } = await query('SELECT data FROM listing_photos WHERE listing_id=$1 ORDER BY sort, id LIMIT 1', [listingId]);
    src = rows[0]?.data || null;
  }
  if (!src) return null;
  try {
    return await sharp(src, { limitInputPixels: 50e6 }).rotate()
      .resize({ width: 1280, height: 1600, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
  } catch {
    return null;
  }
}

const jsonList = (v, allowed) => {
  try {
    const a = typeof v === 'string' ? JSON.parse(v) : v;
    return Array.isArray(a) ? [...new Set(a.filter((x) => allowed.includes(x)))] : [];
  } catch {
    return [];
  }
};

router.post('/listings/:id/promote', (req, res, next) => {
  promoUpload.single('image')(req, res, async (uploadErr) => {
    try {
      if (uploadErr) return sendError(req, res, uploadErr.code === 'LIMIT_FILE_SIZE' ? 413 : 400, uploadErr.code === 'LIMIT_FILE_SIZE' ? 'photo_size' : 'invalid');
      const l = await owned(req, res, 'listings', req.params.id, 'listing');
      if (!l) return;
      if (l.status !== 'published') return sendError(req, res, 409, 'not_published');
      const targets = jsonList(req.body?.targets, ['group', 'me']);
      const manual = jsonList(req.body?.manual, PROMO_NETWORKS);
      if (!targets.length && !manual.length) return sendError(req, res, 422, 'invalid', { targets: 'required' });
      const lang = promoLang(req.body?.lang);
      const url = `${config.appUrl}/listing.html?id=${l.id}&lang=${lang}`;

      const results = [];
      if (targets.length) {
        const token = await botToken();
        const posts = buildPosts(l, req.user, { lang, url });
        const image = await promoImage(req.file, l.id);
        const groupId = await getSetting('telegram_group_id');
        const chats = {
          group: groupId ? { id: groupId, title: (await getSetting('telegram_group_title')) || groupId } : null,
          me: req.user.telegram_chat_id ? { id: req.user.telegram_chat_id, title: req.user.telegram_username ? `@${req.user.telegram_username}` : 'Telegram' } : null,
        };
        for (const target of targets) {
          const chat = chats[target];
          if (!token || !chat) { results.push({ target, ok: false, error: 'tg_not_configured' }); continue; }
          try {
            await sendPost(token, chat.id, { image, caption: posts.telegram, url, buttonText: posts.button });
            results.push({ target, ok: true, title: chat.title });
            await audit(null, req, { action: 'PROMOTE', entity: 'listing', entityId: l.id, field: `telegram_${target}`, newValue: chat.title });
          } catch (err) {
            if (!(err instanceof TelegramError)) throw err;
            results.push({ target, ok: false, error: err.code });
            await audit(null, req, { action: 'PROMOTE_FAILED', entity: 'listing', entityId: l.id, field: `telegram_${target}`, newValue: `${chat.title}: ${err.message}`.slice(0, 300) });
          }
        }
      }
      if (manual.length) {
        await audit(null, req, { action: 'PROMOTE_SHARE', entity: 'listing', entityId: l.id, field: 'networks', newValue: manual.join(', ') });
      }
      const messages = Object.fromEntries(results.filter((r) => r.error).map((r) => [r.error, sendErrorText(req, r.error)]));
      res.json({ results, messages, url });
    } catch (err) {
      next(err);
    }
  });
});
