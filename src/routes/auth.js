import express from 'express';
import { OAuth2Client } from 'google-auth-library';
import { config } from '../config.js';
import { query, tx } from '../db.js';
import { audit } from '../lib/audit.js';
import { sendError, langOf } from '../lib/messages.js';
import { hashPassword, verifyPassword, dummyVerify } from '../lib/passwords.js';
import { createSession, destroySession, loadSession, sha256 } from '../lib/sessions.js';
import { validateRegistration, validatePhoneFields, validatePassword, cleanStr, EMAIL_RE } from '../lib/validate.js';
import { authLimiter } from '../middleware/security.js';
import { publicSocials } from '../lib/socials.js';

export const router = express.Router();

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, email: u.email, full_name: u.full_name, role: u.role,
    phone_code: u.phone_code, phone: u.phone, social: u.social || '', lang: u.lang,
    socials: publicSocials(u.socials),
    has_password: u.has_password, has_google: u.has_google,
    telegram: u.telegram_chat_id ? { linked: true, username: u.telegram_username || '' } : { linked: false },
  };
}

router.get('/me', (req, res) => {
  res.json({
    user: publicUser(req.user),
    pending: req.pendingUser ? {
      full_name: req.pendingUser.full_name, email: req.pendingUser.email, role: req.pendingUser.role,
      need: req.pendingUser.stage === 'pending_password' ? 'password' : 'phone',
    } : null,
  });
});

router.post('/register', authLimiter, async (req, res, next) => {
  try {
    const v = validateRegistration(req.body);
    if (v.fields) return sendError(req, res, 422, 'invalid', v.fields);
    const d = v.data;
    const exists = await query('SELECT 1 FROM users WHERE lower(email)=lower($1)', [d.email]);
    if (exists.rowCount) return sendError(req, res, 409, 'email_taken', { email: 'email_taken' });
    const hash = await hashPassword(d.password);
    const user = await tx(async (db) => {
      const { rows } = await db.query(
        `INSERT INTO users (email, full_name, password_hash, phone_code, phone, social, lang)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, role`,
        [d.email, d.fullName, hash, d.phoneCode, d.phone, d.social, langOf(req)],
      );
      const u = rows[0];
      const actor = { actor_id: u.id, actor_role: u.role, ip: req.ip };
      await audit(db, req, { actor, action: 'REGISTER', entity: 'user', entityId: u.id, field: 'email', newValue: d.email });
      await audit(db, req, { actor, action: 'LOGIN', entity: 'user', entityId: u.id, field: 'method', newValue: 'password' });
      await createSession(db, res, req, u.id);
      return u;
    });
    res.status(201).json({ ok: true, id: user.id });
  } catch (err) {
    if (err.code === '23505') return sendError(req, res, 409, 'email_taken', { email: 'email_taken' });
    next(err);
  }
});

router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const email = cleanStr(req.body?.email, 254).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      return sendError(req, res, 422, 'invalid', { ...(!email && { email: 'required' }), ...(!password && { password: 'required' }) });
    }
    const { rows } = await query(
      `SELECT id, role, password_hash, is_blocked, failed_logins, locked_until, locked_until > now() AS is_locked, must_change_password
       FROM users WHERE lower(email)=lower($1)`, [email]);
    const u = rows[0];
    if (!u) {
      await dummyVerify(password);
      await audit(null, req, { action: 'LOGIN_FAILED', entity: 'user', field: 'email', newValue: email });
      return sendError(req, res, 401, 'bad_credentials');
    }
    const actor = { actor_id: u.id, actor_role: u.role, ip: req.ip };
    if (u.is_locked) {
      await audit(null, req, { actor, action: 'LOGIN_FAILED', entity: 'user', entityId: u.id, field: 'reason', newValue: 'locked' });
      return sendError(req, res, 423, 'locked');
    }
    const ok = await verifyPassword(password, u.password_hash);
    if (!ok) {
      const result = await tx(async (db) => {
        const r = await db.query(
          `UPDATE users SET
             failed_logins = CASE WHEN failed_logins + 1 >= $2 THEN 0 ELSE failed_logins + 1 END,
             locked_until  = CASE WHEN failed_logins + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
           WHERE id=$1 RETURNING locked_until > now() AS locked`,
          [u.id, config.maxLoginAttempts, config.lockMinutes]);
        const locked = r.rows[0].locked === true;
        await audit(db, req, { actor, action: 'LOGIN_FAILED', entity: 'user', entityId: u.id, field: 'reason', newValue: locked ? 'bad_password; locked 15 min' : 'bad_password' });
        return locked;
      });
      return result ? sendError(req, res, 423, 'locked') : sendError(req, res, 401, 'bad_credentials');
    }
    if (u.is_blocked) {
      await audit(null, req, { actor, action: 'LOGIN_FAILED', entity: 'user', entityId: u.id, field: 'reason', newValue: 'blocked' });
      return sendError(req, res, 403, 'blocked');
    }
    // Вход по временному паролю от администратора: доступ откроется только после смены пароля
    const stage = u.must_change_password ? 'pending_password' : 'full';
    await tx(async (db) => {
      await db.query('UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=$1', [u.id]);
      await audit(db, req, { actor, action: stage === 'full' ? 'LOGIN' : 'LOGIN_PENDING', entity: 'user', entityId: u.id, field: 'method', newValue: stage === 'full' ? 'password' : 'temporary password' });
      await createSession(db, res, req, u.id, stage);
    });
    res.json({ ok: true, role: u.role, needPassword: stage === 'pending_password' });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', async (req, res, next) => {
  try {
    const s = req.user || req.pendingUser;
    if (s) await audit(null, req, { actor: { actor_id: s.id, actor_role: s.role, ip: req.ip }, action: 'LOGOUT', entity: 'user', entityId: s.id });
    await destroySession(req, res);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

let googleClient;
async function verifyGoogle(credential) {
  googleClient ||= new OAuth2Client(config.googleClientId);
  const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: config.googleClientId });
  return ticket.getPayload();
}
// Для автотестов можно подменить проверку токена.
export const google = { verify: verifyGoogle };

router.post('/google', authLimiter, async (req, res, next) => {
  try {
    if (!config.googleClientId) return sendError(req, res, 503, 'google_disabled');
    const credential = req.body?.credential;
    if (typeof credential !== 'string' || credential.length > 5000) return sendError(req, res, 400, 'google_failed');
    let payload;
    try {
      payload = await google.verify(credential);
    } catch {
      await audit(null, req, { action: 'LOGIN_FAILED', entity: 'user', field: 'method', newValue: 'google: invalid token' });
      return sendError(req, res, 401, 'google_failed');
    }
    if (!payload?.sub || !payload.email || payload.email_verified === false || !EMAIL_RE.test(payload.email)) {
      return sendError(req, res, 401, 'google_failed');
    }
    const result = await tx(async (db) => {
      let { rows } = await db.query('SELECT id, role, is_blocked, phone, google_sub FROM users WHERE google_sub=$1', [payload.sub]);
      let u = rows[0];
      if (!u) {
        ({ rows } = await db.query('SELECT id, role, is_blocked, phone, google_sub FROM users WHERE lower(email)=lower($1) FOR UPDATE', [payload.email]));
        u = rows[0];
        if (u) {
          await db.query('UPDATE users SET google_sub=$1, updated_at=now() WHERE id=$2', [payload.sub, u.id]);
          await audit(db, req, { actor: { actor_id: u.id, actor_role: u.role, ip: req.ip }, action: 'UPDATE', entity: 'user', entityId: u.id, field: 'google_sub', oldValue: null, newValue: 'linked' });
        }
      }
      if (!u) {
        const name = cleanStr(payload.name || payload.email.split('@')[0], 120);
        ({ rows } = await db.query(
          `INSERT INTO users (email, full_name, google_sub, lang) VALUES ($1,$2,$3,$4) RETURNING id, role, is_blocked, phone`,
          [payload.email.toLowerCase(), name, payload.sub, langOf(req)]));
        u = rows[0];
        await audit(db, req, { actor: { actor_id: u.id, actor_role: u.role, ip: req.ip }, action: 'REGISTER', entity: 'user', entityId: u.id, field: 'email', newValue: payload.email + ' (google)' });
      }
      if (u.is_blocked) return { blocked: true, u };
      const stage = u.phone ? 'full' : 'pending_phone';
      await audit(db, req, { actor: { actor_id: u.id, actor_role: u.role, ip: req.ip }, action: stage === 'full' ? 'LOGIN' : 'LOGIN_PENDING', entity: 'user', entityId: u.id, field: 'method', newValue: 'google' });
      await createSession(db, res, req, u.id, stage);
      return { u, stage };
    });
    if (result.blocked) return sendError(req, res, 403, 'blocked');
    res.json({ ok: true, needPhone: result.stage === 'pending_phone', role: result.u.role });
  } catch (err) {
    next(err);
  }
});

/** Дозаполнение профиля после первого входа через Google: без телефона вход не завершается. */
router.post('/complete-profile', authLimiter, async (req, res, next) => {
  try {
    const s = req.pendingUser || (await loadSession(req));
    if (!s || s.stage !== 'pending_phone') return sendError(req, res, 401, 'unauthorized');
    const fields = {};
    const phone = validatePhoneFields(req.body || {}, fields);
    const social = cleanStr(req.body?.social, 1000);
    if (social.length > 200) fields.social = 'social';
    if (Object.keys(fields).length) return sendError(req, res, 422, 'invalid', fields);
    const actor = { actor_id: s.id, actor_role: s.role, ip: req.ip };
    await tx(async (db) => {
      await db.query('UPDATE users SET phone_code=$1, phone=$2, social=COALESCE(NULLIF($3, \'\'), social), updated_at=now() WHERE id=$4',
        [phone.code, phone.number, social, s.id]);
      await audit(db, req, { actor, action: 'UPDATE', entity: 'user', entityId: s.id, field: 'phone', oldValue: null, newValue: `${phone.code} ${phone.number}` });
      await db.query(`UPDATE sessions SET stage='full' WHERE id=$1`, [s.session_id]);
      await audit(db, req, { actor, action: 'LOGIN', entity: 'user', entityId: s.id, field: 'method', newValue: 'google' });
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/** Первый вход после выдачи пароля администратором: пользователь задаёт свой пароль, временный перестаёт действовать. */
router.post('/set-password', authLimiter, async (req, res, next) => {
  try {
    const s = req.pendingUser;
    if (!s || s.stage !== 'pending_password') return sendError(req, res, 401, 'unauthorized');
    const { password, password_confirm: confirm } = req.body || {};
    const fields = {};
    if (!password) fields.password = 'required';
    else if (!validatePassword(password)) fields.password = 'password_weak';
    if (!confirm) fields.password_confirm = 'required';
    else if (password && confirm !== password) fields.password_confirm = 'password_mismatch';
    if (Object.keys(fields).length) return sendError(req, res, 422, 'invalid', fields);
    const { rows } = await query('SELECT password_hash FROM users WHERE id=$1', [s.id]);
    if (await verifyPassword(password, rows[0]?.password_hash)) return sendError(req, res, 422, 'invalid', { password: 'password_same' });
    const hash = await hashPassword(password);
    const actor = { actor_id: s.id, actor_role: s.role, ip: req.ip };
    await tx(async (db) => {
      await db.query('UPDATE users SET password_hash=$1, must_change_password=FALSE, updated_at=now() WHERE id=$2', [hash, s.id]);
      await audit(db, req, { actor, action: 'UPDATE', entity: 'user', entityId: s.id, field: 'password_hash', oldValue: 'temporary', newValue: 'set by user' });
      // остальные сессии этого пользователя (если входил с временным паролем с других устройств) закрываем
      await db.query('DELETE FROM sessions WHERE user_id=$1 AND id<>$2', [s.id, s.session_id]);
      await db.query(`UPDATE sessions SET stage='full' WHERE id=$1`, [s.session_id]);
      await audit(db, req, { actor, action: 'LOGIN', entity: 'user', entityId: s.id, field: 'method', newValue: 'password' });
    });
    res.json({ ok: true, role: s.role });
  } catch (err) {
    next(err);
  }
});

export { sha256 };
