// Автоперевод текстов карточки через бесплатный MyMemory (https://mymemory.translated.net), без ключа.
// Лимит MyMemory: 500 байт на запрос и около 5000 символов в день с одного адреса
// (50 000, если задать MYMEMORY_EMAIL — адрес для связи, MyMemory не шлёт на него рассылки).
// Длинный текст режется по абзацам и предложениям, переводится частями и собирается обратно.

const ENDPOINT = () => process.env.MYMEMORY_URL || 'https://api.mymemory.translated.net/get';
const MAX_BYTES = 450;
const LANGS = ['ro', 'ru', 'en'];

export class TranslateError extends Error {
  constructor(code, detail) {
    super(detail || code);
    this.code = code; // translate_failed | translate_quota
  }
}

const bytes = (s) => Buffer.byteLength(s, 'utf8');

/** Делит строку на куски не длиннее MAX_BYTES: по предложениям, затем по словам. */
function chunks(line) {
  if (bytes(line) <= MAX_BYTES) return [line];
  const out = [];
  let cur = '';
  const push = (piece, sep) => {
    const next = cur ? cur + sep + piece : piece;
    if (bytes(next) <= MAX_BYTES) { cur = next; return; }
    if (cur) out.push(cur);
    if (bytes(piece) <= MAX_BYTES) { cur = piece; return; }
    // очень длинное «предложение» — по словам
    cur = '';
    for (const w of piece.split(/\s+/)) {
      const n = cur ? `${cur} ${w}` : w;
      if (bytes(n) <= MAX_BYTES) cur = n;
      else { if (cur) out.push(cur); cur = w.slice(0, 200); }
    }
  };
  for (const s of line.split(/(?<=[.!?…;])\s+/)) push(s, ' ');
  if (cur) out.push(cur);
  return out;
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };
const decode = (s) => s.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, (m) => ENTITIES[m])
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));

const cache = new Map();
const CACHE_MAX = 500;

async function translatePiece(text, from, to) {
  const key = `${from}|${to}|${text}`;
  if (cache.has(key)) return cache.get(key);
  const url = new URL(ENDPOINT());
  url.searchParams.set('q', text);
  url.searchParams.set('langpair', `${from}|${to}`);
  if (process.env.MYMEMORY_EMAIL) url.searchParams.set('de', process.env.MYMEMORY_EMAIL);
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { Accept: 'application/json' } });
  } catch (err) {
    throw new TranslateError('translate_failed', err.message);
  }
  if (res.status === 429) throw new TranslateError('translate_quota');
  if (!res.ok) throw new TranslateError('translate_failed', `HTTP ${res.status}`);
  const data = await res.json().catch(() => null);
  const out = data?.responseData?.translatedText;
  const status = Number(data?.responseStatus);
  if (data?.quotaFinished || status === 429 || /MYMEMORY WARNING/i.test(out || '')) throw new TranslateError('translate_quota');
  if (status !== 200 || typeof out !== 'string') throw new TranslateError('translate_failed', String(data?.responseDetails || status));
  const result = decode(out).trim();
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, result);
  return result;
}

/** Перевод текста целиком: сохраняет переносы строк и пустые строки. */
export async function translateText(text, from, to) {
  if (!LANGS.includes(from) || !LANGS.includes(to)) throw new TranslateError('translate_failed', 'language');
  const src = String(text ?? '');
  if (!src.trim() || from === to) return src;
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const outLines = [];
  for (const line of lines) {
    if (!line.trim()) { outLines.push(''); continue; }
    const parts = [];
    for (const piece of chunks(line.trim())) parts.push(await translatePiece(piece, from, to));
    outLines.push(parts.join(' '));
  }
  return outLines.join('\n');
}

export { LANGS };
