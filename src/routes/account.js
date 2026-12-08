import express from 'express';
import { query, tx } from '../db.js';
import { audit, auditDiff } from '../lib/audit.js';
import { sendError } from '../lib/messages.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import { cleanStr, toInt, validatePassword, validatePhoneFields } from '../lib/validate.js';
import { requireAuth } from '../middleware/security.js';
import { normalizeSocials, NETWORKS } from '../lib/socials.js';
import { publicUser } from './auth.js';
import { botToken, getSetting, pollUpdates, newLinkCode, TelegramError } from '../lib/telegram.js';

export const router = express.Router();
router.use(requireAuth);

const CARD_COLS = `l.id, l.deal, l.type, l.title_ro, l.title_ru, l.title_en, l.district, l.price, l.currency, l.rooms, l.area,
  l.status = 'published' AS available,
  (SELECT p.id FROM listing_photos p WHERE p.listing_id = l.id ORDER BY p.sort, p.id LIMIT 1) AS cover_id`;

router.get('/profile', (req, res) => res.json({ user: publicUser(req.user) }));

router.patch('/profile', async (req, res, next) => {
  try {
    const b = req.body || {};
    const fields = {};
    const next_ = {};
    if (b.full_name !== undefined) {
      const n = cleanStr(b.full_name, 120).replace(/\s+/g, ' ');
      if (n.split(' ').filter((w) => w.length >= 2).length < 2) fields.full_name = 'full_name'; else next_.full_name = n;
    }
    if (b.phone !== undefined || b.phone_country !== undefined) {
      const p = validatePhoneFields(b, fields);
      if (p) { next_.phone_code = p.code; next_.phone = p.number; }
    }
    if (b.social !== undefined) {
      const s = cleanStr(b.social, 1000);
      if (s.length > 200) fields.social = 'social'; else next_.social = s;
    }
    if (b.lang !== undefined) {
      if (!['ro', 'ru', 'en'].includes(b.lang)) fields.lang = 'invalid'; else next_.lang = b.lang;
    }
    // Соцсети показываются в публичной карточке агента, поэтому их задают только агенты
    let socials = null;
    if (b.socials !== undefined && req.user.role === 'agent') {
      const r = normalizeSocials(b.socials, req.user.socials || {});
      Object.assign(fields, r.fields);
      socials = r.value;
    }
    if (Object.keys(fields).length) return sendError(req, res, 422, 'invalid', fields);
    const keys = Object.keys(next_);
    if (!keys.length && !socials) return res.json({ ok: true });
    await tx(async (db) => {
      const cols = socials ? [...keys, 'socials'] : keys;
      const before = (await db.query(`SELECT ${cols.join(',')} FROM users WHERE id=$1 FOR UPDATE`, [req.user.id])).rows[0];
      if (keys.length) {
        const sets = keys.map((k, i) => `${k}=$${i + 2}`).join(', ');
        await db.query(`UPDATE users SET ${sets}, updated_at=now() WHERE id=$1`, [req.user.id, ...keys.map((k) => next_[k])]);
        await auditDiff(db, req, { entity: 'user', entityId: req.user.id, before, after: next_, fields: keys });
      }
      if (socials) {
        await db.query('UPDATE users SET socials=$2::jsonb, updated_at=now() WHERE id=$1', [req.user.id, JSON.stringify(socials)]);
        // В журнал — по строке на каждую изменённую сеть
        const flat = (o) => Object.fromEntries(NETWORKS.map((n) => [`socials.${n}`, o?.[n] ?? null]));
        await auditDiff(db, req, { entity: 'user', entityId: req.user.id, before: flat(before.socials), after: flat(socials) });
      }
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- Личный Telegram агента (для рекламы своих объявлений) ----------
// Агент открывает ссылку t.me/<бот>?start=<код>, жмёт «Start» — бот узнаёт его chat_id.

function agentOnly(req, res) {
  if (['agent', 'admin'].includes(req.user.role)) return true;
  sendError(req, res, 403, 'forbidden');
  return false;
}

router.get('/telegram', async (req, res, next) => {
  try {
    if (!agentOnly(req, res)) return;
    const configured = Boolean(await botToken());
    res.json({
      configured,
      bot: configured ? (await getSetting('telegram_bot_username')) || '' : '',
      linked: Boolean(req.user.telegram_chat_id),
      username: req.user.telegram_username || '',
    });
  } catch (err) {
    next(err);
  }
});

router.post('/telegram/link', async (req, res, next) => {
  try {
    if (!agentOnly(req, res)) return;
    const bot = await getSetting('telegram_bot_username');
    if (!(await botToken()) || !bot) return sendError(req, res, 409, 'tg_not_configured');
    const code = newLinkCode();
    await query("UPDATE users SET telegram_link_code=$2, telegram_link_expires=now() + interval '30 minutes' WHERE id=$1", [req.user.id, code]);
    res.json({ url: `https://t.me/${bot}?start=${code}`, bot });
  } catch (err) {
    next(err);
  }
});

router.post('/telegram/check', async (req, res, next) => {
  try {
    if (!agentOnly(req, res)) return;
    try {
      await pollUpdates();
    } catch (err) {
      if (err instanceof TelegramError) return sendError(req, res, err.code === 'tg_not_configured' ? 409 : 502, err.code);
      throw err;
    }
    const u = (await query('SELECT telegram_chat_id, telegram_username FROM users WHERE id=$1', [req.user.id])).rows[0];
    if (u.telegram_chat_id && u.telegram_chat_id !== req.user.telegram_chat_id) {
      await audit(null, req, { action: 'UPDATE', entity: 'user', entityId: req.user.id, field: 'telegram', newValue: u.telegram_username ? `@${u.telegram_username}` : 'linked' });
    }
    res.json({ linked: Boolean(u.telegram_chat_id), username: u.telegram_username || '' });
  } catch (err) {
    next(err);
  }
});

router.delete('/telegram', async (req, res, next) => {
  try {
    const before = req.user.telegram_username ? `@${req.user.telegram_username}` : (req.user.telegram_chat_id ? 'linked' : null);
    await query('UPDATE users SET telegram_chat_id=NULL, telegram_username=NULL, telegram_link_code=NULL, telegram_link_expires=NULL WHERE id=$1', [req.user.id]);
    if (before) await audit(null, req, { action: 'UPDATE', entity: 'user', entityId: req.user.id, field: 'telegram', oldValue: before, newValue: null });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post('/password', async (req, res, next) => {
  try {
    const { current, password, password_confirm: confirm } = req.body || {};
    const { rows } = await query('SELECT password_hash FROM users WHERE id=$1', [req.user.id]);
    if (rows[0].password_hash && !(await verifyPassword(String(current || ''), rows[0].password_hash))) {
      return sendError(req, res, 422, 'invalid', { current: 'bad_credentials' });
    }
    if (!validatePassword(password)) return sendError(req, res, 422, 'invalid', { password: 'password_weak' });
    if (password !== confirm) return sendError(req, res, 422, 'invalid', { password_confirm: 'password_mismatch' });
    const hash = await hashPassword(password);
    await tx(async (db) => {
      await db.query('UPDATE users SET password_hash=$1, must_change_password=FALSE, updated_at=now() WHERE id=$2', [hash, req.user.id]);
      await audit(db, req, { action: 'UPDATE', entity: 'user', entityId: req.user.id, field: 'password_hash', oldValue: 'x', newValue: 'x' });
      // Все прочие сессии завершаются
      await db.query('DELETE FROM sessions WHERE user_id=$1 AND id<>$2', [req.user.id, req.user.session_id]);
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

function listRoute(table) {
  return async (req, res, next) => {
    try {
      const { rows } = await query(
        `SELECT ${CARD_COLS}, t.created_at AS added_at FROM ${table} t JOIN listings l ON l.id=t.listing_id
         WHERE t.user_id=$1 ORDER BY t.created_at DESC`, [req.user.id]);
      res.json({ items: rows });
    } catch (err) {
      next(err);
    }
  };
}

function addRoute(table, entity) {
  return async (req, res, next) => {
    try {
      const id = toInt(req.body?.listing_id, { min: 1 });
      const l = id && (await query(`SELECT 1 FROM listings WHERE id=$1 AND status='published'`, [id])).rowCount;
      if (!l) return sendError(req, res, 404, 'not_found');
      await tx(async (db) => {
        const r = await db.query(`INSERT INTO ${table} (user_id, listing_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [req.user.id, id]);
        if (r.rowCount) await audit(db, req, { action: 'CREATE', entity, entityId: id, field: 'listing_id', newValue: id });
      });
      res.status(201).json({ ok: true });
    } catch (err) {
      next(err);
    }
  };
}

function removeRoute(table, entity) {
  return async (req, res, next) => {
    try {
      const id = toInt(req.params.id, { min: 1 });
      await tx(async (db) => {
        const r = await db.query(`DELETE FROM ${table} WHERE user_id=$1 AND listing_id=$2`, [req.user.id, id || 0]);
        if (r.rowCount) await audit(db, req, { action: 'DELETE', entity, entityId: id, field: 'listing_id', oldValue: id });
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  };
}

router.get('/favorites', listRoute('favorites'));
router.post('/favorites', addRoute('favorites', 'favorite'));
router.delete('/favorites/:id', removeRoute('favorites', 'favorite'));
router.get('/cart', listRoute('cart_items'));
router.post('/cart', addRoute('cart_items', 'cart'));
router.delete('/cart/:id', removeRoute('cart_items', 'cart'));

/** Оформление корзины (без оплаты): по каждой позиции — заявка «Купить» агенту и запись в историю покупок. */
router.post('/cart/checkout', async (req, res, next) => {
  try {
    const message = cleanStr(req.body?.message, 1000);
    const created = await tx(async (db) => {
      const { rows } = await db.query(
        `SELECT l.id, l.agent_id, l.price, l.currency, l.title_ro, l.title_ru, l.title_en FROM cart_items c
         JOIN listings l ON l.id=c.listing_id WHERE c.user_id=$1 AND l.status='published'`, [req.user.id]);
      const phone = req.user.phone ? `${req.user.phone_code} ${req.user.phone}` : '';
      const out = [];
      for (const l of rows) {
        const lead = await db.query(
          `INSERT INTO leads (listing_id, agent_id, user_id, kind, name, phone, message, ip)
           VALUES ($1,$2,$3,'buy',$4,$5,$6,$7) RETURNING id`,
          [l.id, l.agent_id, req.user.id, req.user.full_name, phone, message, req.ip]);
        const title = l[`title_${req.user.lang}`] || l.title_ro;
        const p = await db.query(
          `INSERT INTO purchases (user_id, listing_id, lead_id, price, currency, title) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [req.user.id, l.id, lead.rows[0].id, l.price, l.currency, title]);
        await audit(db, req, { action: 'CREATE', entity: 'purchase', entityId: p.rows[0].id, field: 'listing_id', newValue: l.id });
        out.push(p.rows[0].id);
      }
      await db.query('DELETE FROM cart_items WHERE user_id=$1', [req.user.id]);
      return out;
    });
    res.status(201).json({ ok: true, purchases: created.length });
  } catch (err) {
    next(err);
  }
});

router.get('/history', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT DISTINCT ON (l.id) ${CARD_COLS}, v.viewed_at FROM listing_views v JOIN listings l ON l.id=v.listing_id
       WHERE v.user_id=$1 ORDER BY l.id, v.viewed_at DESC`, [req.user.id]);
    rows.sort((a, b) => b.viewed_at - a.viewed_at);
    res.json({ items: rows.slice(0, 50) });
  } catch (err) {
    next(err);
  }
});

router.get('/purchases', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT p.id, p.listing_id, p.price, p.currency, p.title, p.created_at, COALESCE(ld.status, p.status) AS status
       FROM purchases p LEFT JOIN leads ld ON ld.id=p.lead_id WHERE p.user_id=$1 ORDER BY p.created_at DESC`, [req.user.id]);
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
});
