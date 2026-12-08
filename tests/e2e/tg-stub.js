// Заглушка Telegram Bot API для сквозных тестов и локальной проверки интерфейса.
// Настоящий Telegram не вызывается. GET /__sent — что «отправил» бот (для проверок в тестах).
import http from 'node:http';

export const STUB_TOKEN = '123456789:AAHfakeTokenForTestsOnly_abcdefghijklmn';

export function startTelegramStub(port) {
  const sent = [];
  let linkCode = null; // /start <код> «приходит» после того, как агент открыл ссылку
  const updates = () => [
    { update_id: 1, my_chat_member: { chat: { id: -1001234, type: 'supergroup', title: 'ZONART Агенти' }, new_chat_member: { status: 'administrator' } } },
    { update_id: 2, message: { message_id: 1, chat: { id: 4242, type: 'private', first_name: 'Sergey', username: 'Rakhuba_S' }, from: { id: 4242, username: 'Rakhuba_S' }, text: '/start' } },
    ...(linkCode ? [{ update_id: 3, message: { message_id: 2, chat: { id: 5151, type: 'private', first_name: 'Elena' }, from: { id: 5151, username: 'elena_agent' }, text: `/start ${linkCode}` } }] : []),
  ];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const reply = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.url === '/__sent') return reply(200, sent);
      const link = /^\/__start\/([\w-]+)$/.exec(req.url);
      if (link) { linkCode = link[1]; return reply(200, { ok: true }); }
      const u = new URL(req.url, 'http://x');
      const m = /^\/bot([^/]+)\/(\w+)$/.exec(u.pathname);
      if (!m || m[1] !== STUB_TOKEN) return reply(401, { ok: false, description: 'Unauthorized' });
      const raw = Buffer.concat(chunks);
      const json = (req.headers['content-type'] || '').includes('json') ? JSON.parse(raw.toString() || '{}') : null;
      const field = (name) => (u.searchParams.has(name) ? u.searchParams.get(name) : json ? json[name] : Buffer.from(new RegExp(`name="${name}"\\r\\n\\r\\n([\\s\\S]*?)\\r\\n--`).exec(raw.toString('latin1'))?.[1] || '', 'latin1').toString('utf8'));
      if (m[2] === 'getMe') return reply(200, { ok: true, result: { id: 1, is_bot: true, username: 'zonart_promo_bot', first_name: 'ZONART' } });
      if (m[2] === 'getUpdates') return reply(200, { ok: true, result: updates().filter((u) => u.update_id >= (json?.offset || 0)) });
      if (m[2] === 'sendPhoto' || m[2] === 'sendMessage') {
        sent.push({ method: m[2], chat_id: String(field('chat_id')), text: m[2] === 'sendPhoto' ? field('caption') : field('text'), bytes: raw.length });
        return reply(200, { ok: true, result: { message_id: sent.length } });
      }
      return reply(404, { ok: false, description: 'Not Found' });
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}
