// npm run build:neon — каталог dist/neon для Neon Function (neon.ts → functions.zonart, bundler: "none").
// Внутри: src/, public/, migrations/, рабочие зависимости под linux-arm64 и index.mjs в корне.
// sharp работает в сборке WebAssembly (@img/sharp-wasm32): родная linux-arm64 не помещается в лимит
// архива Neon (10 МБ в сжатом виде). Шрифты — только woff2 (их загружают все современные браузеры).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist', 'neon');
const LIMITS = { zip: 10 * 1024 * 1024, raw: 64 * 1024 * 1024, files: 4096 };

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const item of ['src', 'public', 'migrations', 'package.json', 'package-lock.json']) {
  fs.cpSync(path.join(root, item), path.join(out, item), { recursive: true });
}
fs.writeFileSync(path.join(out, 'index.mjs'), "export { default } from './src/neon-function.js';\n");

// Зависимости из package-lock.json для платформы Neon Functions (linux, arm64, glibc), без скриптов установки
execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--os=linux', '--cpu=arm64', '--libc=glibc'],
  { cwd: out, stdio: ['ignore', 'ignore', 'inherit'] });

const nm = path.join(out, 'node_modules');
const sharpVersion = JSON.parse(fs.readFileSync(path.join(nm, 'sharp', 'package.json'), 'utf8')).version;
if (!fs.existsSync(path.join(nm, '@img', 'sharp-wasm32'))) {
  execFileSync('npm', ['install', '--no-save', '--ignore-scripts', '--no-audit', '--no-fund', '--force', `@img/sharp-wasm32@${sharpVersion}`],
    { cwd: out, stdio: ['ignore', 'ignore', 'inherit'] });
}
// Родные сборки sharp не нужны: используется WebAssembly
for (const d of fs.readdirSync(path.join(nm, '@img'))) {
  if (d.startsWith('sharp-') && d !== 'sharp-wasm32') fs.rmSync(path.join(nm, '@img', d), { recursive: true });
}

// Лишнее для работы сайта
const drop = (file) => /\.(map|md|markdown|d\.ts|d\.mts|d\.cts)$/i.test(file) || /\.woff$/i.test(file)
  || /^(CHANGELOG|README|HISTORY)/i.test(file);
let files = 0;
let raw = 0;
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (p.startsWith(nm) && drop(e.name)) { fs.rmSync(p); continue; }
    files += 1;
    raw += fs.statSync(p).size;
  }
})(out);
for (const f of ['package-lock.json']) fs.rmSync(path.join(out, f));

// Проверка, что sharp загружается без родных библиотек (на любой машине сборки)
execFileSync(process.execPath, ['-e', "require('sharp')({create:{width:2,height:2,channels:3,background:'#000'}}).webp().toBuffer().then(b=>{if(b.subarray(8,12).toString()!=='WEBP')process.exit(1)})"],
  { cwd: out, stdio: 'inherit' });

// Оценка размера архива: сумма сжатых файлов (zip сжимает каждый файл отдельно)
let zipped = 0;
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else zipped += zlib.deflateRawSync(fs.readFileSync(p), { level: 9 }).length + 100 + p.length;
  }
})(out);

const mb = (n) => (n / 1024 / 1024).toFixed(1);
console.log(`dist/neon: ${files} файлов, ${mb(raw)} МБ, архив ≈ ${mb(zipped)} МБ (лимиты Neon: ${LIMITS.files} файлов, 64 МБ, архив 10 МБ)`);
console.log(`sharp ${sharpVersion}: WebAssembly`);
if (files > LIMITS.files || raw > LIMITS.raw || zipped > LIMITS.zip) {
  console.error('Сборка превышает лимиты Neon Functions');
  process.exit(1);
}
