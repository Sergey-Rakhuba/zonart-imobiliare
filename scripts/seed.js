import { pool } from '../src/db.js';
import { migrate } from '../src/lib/migrate.js';
import { ensureAdmin } from '../src/lib/bootstrap.js';
import { seed, DEMO_AGENT } from '../src/lib/seed.js';

try {
  await migrate(pool);
  await ensureAdmin();
  await seed();
  console.log(`Готово. Демо-агент: ${DEMO_AGENT.email} / ${DEMO_AGENT.password}`);
} catch (err) {
  console.error('Ошибка seed:', err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
