// npm run build — проверка перед выкладкой. Сборки у сайта нет (страницы отдаются как есть),
// поэтому «build» проверяет, что код запустится: синтаксис всех JS-файлов сервера и браузера,
// загрузку модулей сервера (без подключения к БД) и порядок SQL-миграций.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) walk(rel, out);
    else if (/\.(m?js)$/.test(e.name)) out.push(rel);
  }
  return out;
}

// 1. Синтаксис
const files = [...walk('src'), ...walk('scripts'), ...walk('public/js')];
for (const f of files) {
  try {
    execFileSync(process.execPath, ['--check', path.join(root, f)], { stdio: 'pipe' });
  } catch (err) {
    errors.push(`${f}: ${String(err.stderr).trim().split('\n').slice(0, 4).join(' | ')}`);
  }
}
console.log(`Синтаксис: ${files.length} файлов`);

// 2. Модули сервера загружаются (импорты и экспорты сходятся). pg.Pool подключается лениво — БД не нужна.
process.env.SESSION_SECRET ||= 'build-check-only';
try {
  await import(pathToFileURL(path.join(root, 'src/app.js')).href);
  const { pool } = await import(pathToFileURL(path.join(root, 'src/db.js')).href);
  await pool.end();
  console.log('Модули сервера загружаются');
} catch (err) {
  errors.push(`src/app.js: ${err.message}`);
}

// 3. Миграции: номера по порядку, без пропусков и повторов
const migrations = fs.readdirSync(path.join(root, 'migrations')).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
migrations.forEach((f, i) => {
  if (parseInt(f, 10) !== i + 1) errors.push(`migrations/${f}: ожидался номер ${String(i + 1).padStart(3, '0')}`);
});
console.log(`Миграции: ${migrations.length}`);

if (errors.length) {
  console.error(`\nОшибки (${errors.length}):\n- ${errors.join('\n- ')}`);
  process.exit(1);
}
console.log('Проверка пройдена');
