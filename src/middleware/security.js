import crypto from 'node:crypto';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { config } from '../config.js';
import { sendError } from '../lib/messages.js';
import { loadSession } from '../lib/sessions.js';
import { auditDenied } from '../lib/audit.js';

export const CSRF_COOKIE = 'zcsrf';
export const CSRF_HEADER = 'x-csrf-token';

function sign(nonce) {
  return crypto.createHmac('sha256', config.sessionSecret).update(nonce).digest('base64url');
}

function validToken(tok) {
  if (typeof tok !== 'string') return false;
  const [nonce, mac] = tok.split('.');
  if (!nonce || !mac) return false;
  const expected = sign(nonce);
  return expected.length === mac.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(mac));
}

/**
 * CSRF: подписанный double-submit токен. Cookie zcsrf (читается JS) + заголовок X-CSRF-Token.
 * Сторонний сайт не может прочитать cookie и подставить заголовок; подпись не даёт подсунуть свой токен.
 * Дополнительно проверяется Origin, если браузер его прислал.
 */
export function csrf(req, res, next) {
  let tok = req.cookies?.[CSRF_COOKIE];
  if (!validToken(tok)) {
    const nonce = crypto.randomBytes(18).toString('base64url');
    tok = `${nonce}.${sign(nonce)}`;
    res.cookie(CSRF_COOKIE, tok, { httpOnly: false, sameSite: 'lax', secure: config.secureCookies, path: '/' });
    req.cookies[CSRF_COOKIE] = tok;
  }
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const origin = req.get('origin');
  if (origin && origin !== config.appUrl && origin !== `${req.protocol}://${req.get('host')}`) {
    return sendError(req, res, 403, 'csrf');
  }
  const header = req.get(CSRF_HEADER);
  if (!header || header !== req.cookies[CSRF_COOKIE] || !validToken(header)) {
    return sendError(req, res, 403, 'csrf');
  }
  next();
}

/** Подгружает пользователя из сессии. Сессия «pending_phone» не считается полноценным входом. */
export async function attachUser(req, _res, next) {
  try {
    const s = await loadSession(req);
    if (s && s.stage === 'full') req.user = s;
    else if (s && s.stage === 'pending_phone') req.pendingUser = s;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(req, res, next) {
  if (!req.user) return sendError(req, res, 401, 'unauthorized');
  next();
}

/** Доступ по ролям. Отказ пишется в журнал как DENIED. */
export function requireRole(...roles) {
  return async (req, res, next) => {
    if (!req.user) return sendError(req, res, 401, 'unauthorized');
    if (!roles.includes(req.user.role)) {
      await auditDenied(req, `role ${req.user.role} not in [${roles.join(',')}]`);
      return sendError(req, res, 403, 'forbidden');
    }
    next();
  };
}

const keyGen = (req) => ipKeyGenerator(req.ip || '');

function limiter(windowMs, limit, code) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: keyGen,
    handler: (req, res) => sendError(req, res, 429, code),
  });
}

// Автоперевод: не больше 60 запросов за 10 минут на одного сотрудника (бесплатный лимит MyMemory невелик)
export const translateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: Number(process.env.TRANSLATE_LIMIT_PER_10MIN || 60),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `u${req.user?.id ?? ipKeyGenerator(req.ip || '')}`,
  handler: (req, res) => sendError(req, res, 429, 'rate'),
});

export const apiLimiter = limiter(60 * 1000, Number(process.env.API_LIMIT_PER_MIN || 300), 'rate');
export const authLimiter = limiter(15 * 60 * 1000, Number(process.env.AUTH_LIMIT_PER_15MIN || 50), 'rate');
export const leadLimiter = () => limiter(60 * 60 * 1000, config.leadLimitPerHour, 'lead_rate');
export const contactLimiter = limiter(60 * 60 * 1000, 10, 'lead_rate');
