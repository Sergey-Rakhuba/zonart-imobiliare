import { query } from '../db.js';

// Эти поля никогда не попадают в журнал (ни старое, ни новое значение).
const SECRET_FIELDS = new Set(['password_hash', 'password', 'token_hash', 'data', 'thumb', 'image']);

function str(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function actorOf(req) {
  return {
    actor_id: req?.user?.id ?? null,
    actor_role: req?.user?.role ?? null,
    ip: req?.ip || '',
  };
}

/**
 * Пишет одну запись журнала. Передавайте client внутри транзакции изменения,
 * чтобы запись появилась только вместе с самим изменением.
 */
export async function audit(db, req, { action, entity = '', entityId = '', field = '', oldValue = null, newValue = null, actor }) {
  const a = actor || actorOf(req);
  if (SECRET_FIELDS.has(field)) {
    oldValue = oldValue === null ? null : '[скрыто]';
    newValue = newValue === null ? null : '[скрыто]';
  }
  await (db || { query }).query(
    `INSERT INTO audit_logs (actor_id, actor_role, action, entity, entity_id, field, old_value, new_value, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [a.actor_id, a.actor_role, action, entity, String(entityId ?? ''), field, str(oldValue), str(newValue), a.ip || ''],
  );
}

/** На каждое изменённое поле — своя строка журнала. */
export async function auditDiff(db, req, { action = 'UPDATE', entity, entityId, before = {}, after = {}, fields }) {
  const keys = fields || [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])];
  let n = 0;
  for (const k of keys) {
    const o = before ? before[k] : null;
    const nv = after ? after[k] : null;
    if (str(o) === str(nv)) continue;
    await audit(db, req, { action, entity, entityId, field: k, oldValue: o ?? null, newValue: nv ?? null });
    n += 1;
  }
  return n;
}

export async function auditDenied(req, reason, entity = '', entityId = '') {
  try {
    await audit(null, req, { action: 'DENIED', entity, entityId, field: req.method + ' ' + req.originalUrl, newValue: reason });
  } catch (err) {
    console.error('[audit] не удалось записать DENIED', err.message);
  }
}
