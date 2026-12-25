import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { query } from './db.js';
import { sendError, HttpError } from './lib/messages.js';
import { auditDenied } from './lib/audit.js';
import { attachUser, csrf, apiLimiter } from './middleware/security.js';
import { router as authRouter } from './routes/auth.js';
import { router as publicRouter } from './routes/public.js';
import { router as accountRouter } from './routes/account.js';
import { router as agentRouter } from './routes/agent.js';
import { router as adminRouter } from './routes/admin.js';
import { router as logsRouter } from './routes/logs.js';
import { listingMeta, pageMeta, robots, sitemap } from './lib/og.js';
import { trackVisits } from './lib/visits.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const nm = (p) => path.join(root, 'node_modules', p);

// Закрытые страницы: без нужной роли сервер не отдаёт даже HTML.
const PROTECTED_PAGES = {
  '/agent.html': ['agent', 'admin'],
  '/admin.html': ['admin'],
  '/logs.html': ['admin', 'director'],
  '/account.html': ['user', 'agent', 'admin', 'director'],
};

export function createApp() {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'", 'https://accounts.google.com/gsi/client'],
        'style-src': ["'self'", "'unsafe-inline'", 'https://accounts.google.com/gsi/style'],
        'img-src': ["'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org', 'https://*.googleusercontent.com'],
        'font-src': ["'self'", 'data:'],
        'connect-src': ["'self'", 'https://accounts.google.com/gsi/'],
        'frame-src': ['https://accounts.google.com/gsi/'],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        'form-action': ["'self'"],
        'frame-ancestors': ["'none'"],
        'upgrade-insecure-requests': config.secureCookies ? [] : null,
      },
    },
    // Google Identity Services открывает всплывающее окно — нужен same-origin-allow-popups
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginEmbedderPolicy: false,
    hsts: config.secureCookies,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));
  app.use(compression());
  app.use(cookieParser());
  app.use(express.json({ limit: '200kb' }));
  app.use(attachUser);

  // Проверка для хостинга: сервер жив и база отвечает
  app.get('/healthz', async (_req, res) => {
    try {
      await query('SELECT 1');
      res.set('Cache-Control', 'no-store').json({ ok: true });
    } catch {
      res.status(503).set('Cache-Control', 'no-store').json({ ok: false, db: 'unavailable' });
    }
  });

  // ---- API ----
  const api = express.Router();
  api.use(apiLimiter);
  api.use(csrf);
  api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use('/auth', authRouter);
  api.use('/account', accountRouter);
  api.use('/agent', agentRouter);
  api.use('/admin', adminRouter);
  api.use('/logs', logsRouter);
  api.use('/', publicRouter);
  api.use((req, res) => sendError(req, res, 404, 'not_found'));
  app.use('/api', api);

  // ---- Страницы ----
  app.use(csrf); // выставляет cookie с CSRF-токеном и для HTML-страниц
  app.get('/robots.txt', robots);
  app.get('/sitemap.xml', sitemap);
  app.use(async (req, res, next) => {
    // /admin и /admin.html — одна и та же страница (static отдаёт её и без расширения)
    const roles = PROTECTED_PAGES[req.path] || PROTECTED_PAGES[`${req.path.replace(/\/+$/, '')}.html`];
    if (!roles) return next();
    if (!req.user) return res.redirect(302, `/login.html?next=${encodeURIComponent(req.originalUrl)}`);
    if (!roles.includes(req.user.role)) {
      await auditDenied(req, `page ${req.path} for role ${req.user.role}`, 'page', req.path);
      return res.status(403).sendFile(path.join(root, 'public', '403.html'));
    }
    res.set('Cache-Control', 'no-store');
    next();
  });
  // Посещаемость: только страницы, которые посетителю действительно отдаются
  app.use(trackVisits({ skipBots: !config.isTest }));
  // Превью ссылки на объявление в Telegram / Facebook / WhatsApp / Viber (og:title, og:image)
  app.get(['/listing.html', '/listing'], listingMeta(path.join(root, 'public', 'listing.html')));
  app.use(pageMeta(path.join(root, 'public')));
  app.use('/vendor/leaflet', express.static(nm('leaflet/dist'), { maxAge: '7d' }));
  app.use('/vendor/fonts/manrope', express.static(nm('@fontsource/manrope'), { maxAge: '30d' }));
  app.use('/vendor/fonts/cormorant', express.static(nm('@fontsource/cormorant-garamond'), { maxAge: '30d' }));
  app.use('/vendor/fonts/michroma', express.static(nm('@fontsource/michroma'), { maxAge: '30d' }));
  app.use(express.static(path.join(root, 'public'), {
    extensions: ['html'],
    maxAge: config.isProd ? '1h' : 0,
    setHeaders: (res, file) => { if (file.endsWith('.html')) res.set('Cache-Control', 'no-cache'); },
  }));
  app.use((req, res) => res.status(404).sendFile(path.join(root, 'public', '404.html')));

  // ---- Ошибки ----
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err instanceof HttpError) return sendError(req, res, err.status, err.code, err.fields);
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') return sendError(req, res, 400, 'invalid');
    console.error('[error]', req.method, req.originalUrl, err);
    sendError(req, res, 500, 'server');
  });
  return app;
}
