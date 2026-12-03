import { config } from './config.js';
import { pool, directPool, closeDirect } from './db.js';
import { migrate } from './lib/migrate.js';
import { ensureAdmin } from './lib/bootstrap.js';
import { purgeExpiredSessions } from './lib/sessions.js';
import { createApp } from './app.js';
import { seed } from './lib/seed.js';

async function main() {
  const migrator = directPool();
  try {
    await migrate(migrator);
  } finally {
    await closeDirect(migrator);
  }
  await ensureAdmin();
  // SEED_DEMO=1 — заполнить демо-данными при старте (повторный запуск ничего не дублирует)
  if (process.env.SEED_DEMO === '1') await seed();
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`ZONART IMOBILIARE запущен: ${config.appUrl} (порт ${config.port}, режим ${config.env})`);
    if (!config.googleClientId) console.log('Вход через Google выключен: GOOGLE_CLIENT_ID не задан в .env');
    if (config.isProd && !config.secureCookies && !/\/\/(localhost|127\.0\.0\.1)[:/]?/.test(config.appUrl)) {
      console.warn('Внимание: APP_URL не начинается с https:// — cookie входа будут без флага Secure. Укажите адрес сайта с https.');
    }
  });
  const timer = setInterval(() => purgeExpiredSessions().catch(() => {}), 60 * 60 * 1000);
  const stop = () => {
    clearInterval(timer);
    server.close(() => pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((err) => {
  console.error('Не удалось запустить сервер:', err.message);
  if (/ECONNREFUSED|ENOTFOUND|password authentication/.test(err.message)) {
    console.error('Проверьте, что PostgreSQL запущен и DATABASE_URL в .env верный.');
  }
  process.exit(1);
});
