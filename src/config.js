import 'dotenv/config';
import crypto from 'node:crypto';

const env = process.env;
const isProd = env.NODE_ENV === 'production';

let sessionSecret = env.SESSION_SECRET;
if (!sessionSecret) {
  if (isProd) {
    console.error('Не задан SESSION_SECRET. На боевом сервере он обязателен: добавьте в переменные окружения длинную случайную строку,');
    console.error('например результат команды: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
    process.exit(1);
  }
  // В разработке генерируем временный секрет: после перезапуска CSRF-токены просто обновятся.
  sessionSecret = crypto.randomBytes(32).toString('hex');
}

const appUrl = (env.APP_URL || `http://localhost:${env.PORT || 8080}`).replace(/\/$/, '');

export const config = {
  env: env.NODE_ENV || 'development',
  isProd,
  isTest: env.NODE_ENV === 'test',
  port: Number(env.PORT || 8080),
  appUrl,
  secureCookies: appUrl.startsWith('https://'),
  databaseUrl: env.DATABASE_URL || 'postgres://zonart:zonart@localhost:5432/zonart',
  // Neon: DATABASE_URL — через пул (PgBouncer, хост с -pooler) для запросов сайта,
  // DATABASE_URL_UNPOOLED — прямое подключение для миграций. Без него миграции идут по DATABASE_URL.
  databaseUrlDirect: env.DATABASE_URL_UNPOOLED || env.DATABASE_URL || 'postgres://zonart:zonart@localhost:5432/zonart',
  databaseSsl: env.DATABASE_SSL === '1',
  sessionSecret,
  sessionHours: 12,
  adminEmail: env.ADMIN_EMAIL || '',
  adminPassword: env.ADMIN_PASSWORD || '',
  googleClientId: env.GOOGLE_CLIENT_ID || '',
  googleClientSecret: env.GOOGLE_CLIENT_SECRET || '',
  trustProxy: env.TRUST_PROXY === '1' ? 1 : false,
  leadLimitPerHour: Number(env.LEAD_LIMIT_PER_HOUR || 10),
  maxLoginAttempts: 5,
  lockMinutes: 15,
};
