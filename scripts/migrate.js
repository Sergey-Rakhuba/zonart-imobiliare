import { pool, directPool, closeDirect } from '../src/db.js';
import { migrate } from '../src/lib/migrate.js';
import { ensureAdmin } from '../src/lib/bootstrap.js';

const migrator = directPool();
try {
  const applied = await migrate(migrator);
  console.log(applied.length ? `Применено миграций: ${applied.length}` : 'Схема актуальна, новых миграций нет');
  await ensureAdmin();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await closeDirect(migrator);
  await pool.end();
}
