// Сборка архива для выгрузки на хостинг: npm run release → release/zonart-imobiliare-<версия>.zip
// В архив попадает только то, что нужно для работы сайта, из последнего коммита (без тестов,
// node_modules, .env и резервных копий). Зависимости хостинг ставит сам: npm ci --omit=dev.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

const INCLUDE = [
  'src', 'migrations', 'scripts', 'public',
  'package.json', 'package-lock.json',
  'Dockerfile', '.dockerignore', 'docker-compose.yml', 'docker-compose.prod.yml', 'Caddyfile', 'render.yaml',
  '.env.example', '.env.production.example', 'README.md', 'DEPLOY.md', 'SERVER.md', 'ZONART.command', 'deploy',
];

const dirty = git('status', '--porcelain', '--', ...INCLUDE);
if (dirty) {
  console.warn('Внимание: есть незакоммиченные изменения — в архив попадёт только последний коммит:\n' + dirty);
}

const commit = git('rev-parse', '--short', 'HEAD');
const outDir = path.join(root, 'release');
fs.mkdirSync(outDir, { recursive: true });
const name = `zonart-imobiliare-${pkg.version}`;
const out = path.join(outDir, `${name}.zip`);
git('archive', '--format=zip', `--prefix=${name}/`, '-o', out, 'HEAD', '--', ...INCLUDE);

const size = (fs.statSync(out).size / 1024).toFixed(0);
console.log(`Готово: ${path.relative(root, out)} (${size} КБ, коммит ${commit})`);
console.log('Дальше — DEPLOY.md: как выгрузить на Render, свой сервер или хостинг с cPanel.');
