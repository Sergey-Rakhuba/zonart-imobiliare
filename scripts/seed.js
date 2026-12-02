import { pool } from '../src/db.js';
import { migrate } from '../src/lib/migrate.js';
import { ensureAdmin } from '../src/lib/bootstrap.js';
import { seed, DEMO_AGENTS } from '../src/lib/seed.js';

try {
  await migrate(pool);
  await ensureAdmin();
  await seed();
  console.log(`Готово. Демо-агенты: ${DEMO_AGENTS.map((a) => a.email).join(', ')} — пароль ${DEMO_AGENTS[0].password}`);
} catch (err) {
  console.error('Ошибка seed:', err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
