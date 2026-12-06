// Сброс пароля администратора локальной версии: email и пароль берутся из ADMIN_EMAIL / ADMIN_PASSWORD.
// Внутри Docker: docker compose exec -e ADMIN_PASSWORD=... app node scripts/reset-admin.js
// (ZONART.command делает это сам: меню → «Скинути пароль адміністратора»).
import { pool } from '../src/db.js';
import { resetAdmin } from '../src/lib/bootstrap.js';

try {
  const r = await resetAdmin({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
  console.log(r.created ? `Создан администратор ${process.env.ADMIN_EMAIL}` : `Пароль администратора ${process.env.ADMIN_EMAIL} обновлён`);
} catch (err) {
  console.error('Ошибка:', err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
