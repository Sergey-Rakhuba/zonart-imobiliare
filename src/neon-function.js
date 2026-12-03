// Точка входа Neon Function (neon.ts → functions.zonart). Сайт — обычное Express-приложение:
// при старте изолята оно поднимается на 127.0.0.1 со случайным портом, а fetch() передаёт ему
// каждый запрос как есть (метод, заголовки, тело потоком) и возвращает ответ без перекодирования.
import http from 'node:http';
import { Readable } from 'node:stream';

const SLUG = 'zonart';
const env = process.env;

// Адрес сайта: https://<ветка>-zonart<суффикс>, если APP_URL не задан явно (например, свой домен).
if (!env.APP_URL && env.NEON_BRANCH_ID && env.NEON_FUNCTION_HOST_SUFFIX) {
  env.APP_URL = `https://${env.NEON_BRANCH_ID}-${SLUG}${env.NEON_FUNCTION_HOST_SUFFIX}`;
}
env.NODE_ENV ||= 'production';
env.TRUST_PROXY ||= '1';

const { pool } = await import('./db.js');
const { prepareDatabase } = await import('./lib/startup.js');
const { createApp } = await import('./app.js');

// Пул из Neon Functions: обрыв простаивающего соединения (scale to zero) не роняет изолят.
pool.on('error', () => {});

await prepareDatabase();
const server = http.createServer(createApp());
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
console.log(`ZONART IMOBILIARE: Neon Function готова, ${env.APP_URL}`);

const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'te', 'trailer']);

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const headers = {};
    for (const [k, v] of request.headers) if (!HOP.has(k)) headers[k] = v;
    // Express видит исходный хост и https (cookie Secure, проверка Origin), IP — последний адрес из X-Forwarded-For.
    headers.host = url.host;
    headers['x-forwarded-proto'] = 'https';
    const xff = request.headers.get('x-forwarded-for');
    if (xff) headers['x-forwarded-for'] = xff.split(',').pop().trim();
    else delete headers['x-forwarded-for'];

    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method: request.method, path: url.pathname + url.search, headers }, (res) => {
        const out = new Headers();
        for (let i = 0; i < res.rawHeaders.length; i += 2) {
          const k = res.rawHeaders[i].toLowerCase();
          if (!HOP.has(k)) out.append(k, res.rawHeaders[i + 1]);
        }
        const noBody = request.method === 'HEAD' || res.statusCode === 204 || res.statusCode === 304;
        resolve(new Response(noBody ? null : Readable.toWeb(res), { status: res.statusCode, headers: out }));
      });
      req.on('error', reject);
      if (request.body && request.method !== 'GET' && request.method !== 'HEAD') {
        Readable.fromWeb(request.body).pipe(req);
      } else {
        req.end();
      }
    });
  },
};
