// Telegram-бот для рекламы объявлений.
// Токен бота хранится в app_settings (вводит администратор) или в TELEGRAM_BOT_TOKEN.
// Вебхук не нужен: новые сообщения боту (/start-коды агентов, чаты, куда бота добавили)
// забираются getUpdates по запросу — так работает и локально на Mac, и на хостинге.
import crypto from 'node:crypto';
import { query, tx } from '../db.js';

const API = () => (process.env.TELEGRAM_API_URL || 'https://api.telegram.org').replace(/\/$/, '');

export class TelegramError extends Error {
  constructor(code, detail) {
    super(detail || code);
    this.code = code; // tg_not_configured | tg_bad_token | tg_failed | tg_webhook | tg_blocked
  }
}

// ---------- настройки ----------
export async function getSetting(key) {
  const { rows } = await query('SELECT value FROM app_settings WHERE key=$1', [key]);
  return rows[0]?.value ?? null;
}
export async function setSetting(db, key, value) {
  if (value === null || value === undefined) return db.query('DELETE FROM app_settings WHERE key=$1', [key]);
  return db.query(
    `INSERT INTO app_settings (key, value) VALUES ($1,$2)
     ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`, [key, String(value)]);
}
export async function botToken() {
  return (await getSetting('telegram_bot_token')) || process.env.TELEGRAM_BOT_TOKEN || null;
}

// ---------- вызовы Bot API ----------
async function call(token, method, body, { multipart = false, params } = {}) {
  if (!token) throw new TelegramError('tg_not_configured');
  let res;
  try {
    const qs = params ? `?${new URLSearchParams(params)}` : '';
    res = await fetch(`${API()}/bot${token}/${method}${qs}`, {
      method: 'POST',
      body: multipart ? body : JSON.stringify(body || {}),
      headers: multipart ? undefined : { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    throw new TelegramError('tg_failed', err.message);
  }
  const data = await res.json().catch(() => null);
  if (data?.ok) return data.result;
  const desc = String(data?.description || `HTTP ${res.status}`);
  if (res.status === 401 || res.status === 404) throw new TelegramError('tg_bad_token', desc);
  if (res.status === 409) throw new TelegramError('tg_webhook', desc);
  if (res.status === 403) throw new TelegramError('tg_blocked', desc);
  throw new TelegramError('tg_failed', desc);
}

export async function getMe(token) {
  return call(token, 'getMe');
}

/** Отправка объявления: картинка + подпись (HTML) + кнопка-ссылка, если адрес сайта публичный. */
export async function sendPost(token, chatId, { image, caption, url, buttonText }) {
  const params = { chat_id: String(chatId), caption, parse_mode: 'HTML' };
  if (url && isPublicUrl(url)) params.reply_markup = JSON.stringify({ inline_keyboard: [[{ text: buttonText, url }]] });
  if (image) {
    // Подпись и прочие параметры — в адресе запроса: в multipart переводы строк превратились бы в \r\n
    const form = new FormData();
    form.append('photo', new Blob([image], { type: 'image/jpeg' }), 'zonart.jpg');
    return call(token, 'sendPhoto', form, { multipart: true, params });
  }
  const { caption: text, ...rest } = params;
  return call(token, 'sendMessage', { ...rest, text, disable_web_page_preview: false });
}

export async function sendText(token, chatId, text) {
  return call(token, 'sendMessage', { chat_id: String(chatId), text, parse_mode: 'HTML' });
}

/** Telegram не принимает ссылки на localhost и частные адреса в кнопках. */
export function isPublicUrl(u) {
  try {
    const { protocol, hostname } = new URL(u);
    if (!/^https?:$/.test(protocol)) return false;
    return !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[?::1\]?$)/.test(hostname) && hostname.includes('.');
  } catch {
    return false;
  }
}

// ---------- чтение новых сообщений боту ----------
const chatTitle = (c) => c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || (c.username ? `@${c.username}` : String(c.id));

async function upsertChat(db, c, active = true) {
  await db.query(
    `INSERT INTO telegram_chats (chat_id, type, title, username, active) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (chat_id) DO UPDATE SET type=EXCLUDED.type, title=EXCLUDED.title, username=EXCLUDED.username,
       active=EXCLUDED.active, updated_at=now()`,
    [String(c.id), c.type, chatTitle(c).slice(0, 200), c.username || '', active]);
}

/**
 * Забирает новые обновления бота: запоминает чаты (группы, каналы, личные), привязывает агентов
 * по /start-коду. Возвращает число обработанных обновлений.
 */
export async function pollUpdates(token) {
  token ||= await botToken();
  const offset = Number(await getSetting('telegram_offset')) || 0;
  const updates = await call(token, 'getUpdates', {
    offset: offset ? offset + 1 : undefined, timeout: 0, limit: 100,
    allowed_updates: ['message', 'channel_post', 'my_chat_member'],
  });
  if (!updates.length) return 0;
  const linked = [];
  await tx(async (db) => {
    for (const u of updates) {
      const msg = u.message || u.channel_post;
      if (msg?.chat) await upsertChat(db, msg.chat);
      if (u.my_chat_member?.chat) {
        const st = u.my_chat_member.new_chat_member?.status;
        await upsertChat(db, u.my_chat_member.chat, !['left', 'kicked'].includes(st));
      }
      const m = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{8,64})$/.exec(msg?.text || '');
      if (m && msg.chat.type === 'private') {
        const { rows } = await db.query(
          `UPDATE users SET telegram_chat_id=$1, telegram_username=$2, telegram_link_code=NULL, telegram_link_expires=NULL, updated_at=now()
           WHERE telegram_link_code=$3 AND telegram_link_expires > now() RETURNING id, full_name, lang`,
          [String(msg.chat.id), msg.from?.username || '', m[1]]);
        if (rows[0]) linked.push({ chatId: msg.chat.id, user: rows[0] });
      }
    }
    await setSetting(db, 'telegram_offset', updates[updates.length - 1].update_id);
  });
  for (const l of linked) {
    const msg = LINKED[l.user.lang] || LINKED.ro;
    await sendText(token, l.chatId, `✅ <b>ZONART</b>\n${escapeHtml(l.user.full_name)}, ${msg}`).catch(() => {});
  }
  return updates.length;
}

const LINKED = {
  ro: 'Telegram-ul dvs. este conectat. Aici vor veni anunțurile pe care le promovați.',
  ru: 'ваш Telegram подключён. Сюда будут приходить объявления, которые вы рекламируете.',
  en: 'your Telegram is connected. Listings you promote will arrive here.',
};

export function newLinkCode() {
  return crypto.randomBytes(12).toString('base64url');
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
