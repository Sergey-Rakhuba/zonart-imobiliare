// Сервер для сквозных тестов: чистая тестовая БД, миграции, демо-данные.
import '../api/helpers.js'; // выставляет DATABASE_URL тестовой БД (…_test)

process.env.NODE_ENV = 'test';
process.env.ADMIN_EMAIL = 'admin@test.md';
process.env.ADMIN_PASSWORD = 'Admin12345';
process.env.GOOGLE_CLIENT_ID = '';
process.env.AUTH_LIMIT_PER_15MIN = '1000';
process.env.APP_URL = `http://localhost:${process.env.E2E_PORT || 8091}`;

// Telegram в тестах — заглушка на соседнем порту
const { startTelegramStub } = await import('./tg-stub.js');
const tgPort = Number(process.env.E2E_TG_PORT || (Number(process.env.E2E_PORT || 8091) + 1));
await startTelegramStub(tgPort);
process.env.TELEGRAM_API_URL = `http://127.0.0.1:${tgPort}`;

const { pool } = await import('../../src/db.js');
await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
const { migrate } = await import('../../src/lib/migrate.js');
await migrate(pool, { log: () => {} });
const { ensureAdmin } = await import('../../src/lib/bootstrap.js');
await ensureAdmin({ log: () => {} });
const { seed } = await import('../../src/lib/seed.js');
await seed({ log: () => {} });
const { createApp } = await import('../../src/app.js');
const port = Number(process.env.E2E_PORT || 8091);
createApp().listen(port, () => console.log(`e2e server on ${port}`));
