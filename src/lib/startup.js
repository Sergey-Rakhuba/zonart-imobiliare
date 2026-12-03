import { directPool, closeDirect } from '../db.js';
import { migrate } from './migrate.js';
import { ensureAdmin } from './bootstrap.js';
import { seed } from './seed.js';

/** Подготовка БД при старте: миграции (по прямому подключению), первый админ, демо-данные при SEED_DEMO=1. */
export async function prepareDatabase() {
  const migrator = directPool();
  try {
    await migrate(migrator);
  } finally {
    await closeDirect(migrator);
  }
  await ensureAdmin();
  // SEED_DEMO=1 — заполнить демо-данными при старте (повторный запуск ничего не дублирует)
  if (process.env.SEED_DEMO === '1') await seed();
}
