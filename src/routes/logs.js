import express from 'express';
import { query } from '../db.js';
import { sendError } from '../lib/messages.js';
import { cleanStr, toInt } from '../lib/validate.js';
import { requireRole } from '../middleware/security.js';

export const router = express.Router();
router.use(requireRole('admin', 'director'));

/** Слева на странице логов: агенты (и прочие сотрудники) с числом записей. */
router.get('/actors', async (_req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT u.id, u.full_name, u.email, u.role, (SELECT count(*)::int FROM audit_logs a WHERE a.actor_id=u.id) AS events
       FROM users u WHERE u.role IN ('agent','admin','director') ORDER BY (u.role<>'agent'), u.full_name`);
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const q = req.query;
    const where = [];
    const params = [];
    const add = (sql, v) => { params.push(v); where.push(sql.replaceAll('?', `$${params.length}`)); };
    const actor = toInt(q.actor_id, { min: 1 });
    if (actor === undefined) return sendError(req, res, 400, 'invalid');
    if (actor) add('a.actor_id = ?', actor);
    if (q.action) add('a.action = ?', cleanStr(q.action, 40));
    if (q.entity) add('a.entity = ?', cleanStr(q.entity, 40));
    if (q.from && !Number.isNaN(Date.parse(q.from))) add('a.created_at >= ?', new Date(q.from));
    if (q.to && !Number.isNaN(Date.parse(q.to))) add(`a.created_at < (?::timestamptz + interval '1 day')`, new Date(q.to));
    const text = cleanStr(q.q, 100);
    if (text) add('(a.old_value ILIKE ? OR a.new_value ILIKE ? OR a.field ILIKE ? OR a.entity_id ILIKE ?)', `%${text.replace(/[%_\\]/g, '\\$&')}%`);
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const perPage = Math.min(toInt(q.per_page, { min: 10, max: 200 }) || 50, 200);
    const page = Math.max(toInt(q.page, { min: 1 }) || 1, 1);
    const total = (await query(`SELECT count(*)::int AS n FROM audit_logs a ${w}`, params)).rows[0].n;
    const { rows } = await query(
      `SELECT a.id, a.created_at, a.actor_id, a.actor_role, u.full_name AS actor_name, u.email AS actor_email,
              a.action, a.entity, a.entity_id, a.field, a.old_value, a.new_value, a.ip
       FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id ${w}
       ORDER BY a.id DESC LIMIT ${perPage} OFFSET ${(page - 1) * perPage}`, params);
    const actions = (await query('SELECT DISTINCT action FROM audit_logs ORDER BY action')).rows.map((r) => r.action);
    res.json({ items: rows, total, page, pages: Math.max(1, Math.ceil(total / perPage)), actions });
  } catch (err) {
    next(err);
  }
});
