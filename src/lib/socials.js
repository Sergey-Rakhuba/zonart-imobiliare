// Соцсети и мессенджеры агента. Агент вводит ссылку, @имя или номер телефона —
// на сервере это проверяется и приводится к одной ссылке, которую сайт показывает иконкой.
// В БД (users.socials) лежат только ссылки вида https://… или viber://chat?number=…

export const NETWORKS = ['facebook', 'instagram', 'tiktok', 'telegram', 'whatsapp', 'viber'];

const strip = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');
const digitsOf = (s) => {
  const d = String(s).replace(/[^\d]/g, '');
  return d.length >= 8 && d.length <= 15 ? d : null;
};
const looksLikePhone = (s) => /^\+?[\d\s().-]{8,22}$/.test(s);

/** Путь после домена из ссылки, если ссылка ведёт на один из hosts; иначе null. */
function pathOn(input, hosts) {
  const m = input.match(/^(?:https?:\/\/)?([^/?#\s]+)(\/[^\s]*)?$/i);
  if (!m) return null;
  const host = m[1].toLowerCase().replace(/^(www\.|m\.|web\.|mobile\.)/, '');
  if (!hosts.includes(host)) return null;
  return (m[2] || '/').replace(/[#].*$/, '');
}

const handle = (s) => s.replace(/^@/, '');

const RULES = {
  facebook(v) {
    const p = pathOn(v, ['facebook.com', 'fb.com']);
    if (p !== null) {
      const id = p.match(/^\/profile\.php\?id=(\d{5,20})/);
      if (id) return `https://www.facebook.com/profile.php?id=${id[1]}`;
      const name = p.split('?')[0].replace(/^\/+|\/+$/g, '');
      return /^[A-Za-z0-9.\-]{2,80}(\/[A-Za-z0-9.\-]{1,80})?$/.test(name) ? `https://www.facebook.com/${name}` : null;
    }
    const h = handle(v);
    return /^[A-Za-z0-9.]{5,50}$/.test(h) ? `https://www.facebook.com/${h}` : null;
  },
  instagram(v) {
    const p = pathOn(v, ['instagram.com', 'instagr.am']);
    const h = p !== null ? p.split('?')[0].replace(/^\/+|\/+$/g, '') : handle(v);
    return /^[A-Za-z0-9._]{1,30}$/.test(h) ? `https://www.instagram.com/${h}` : null;
  },
  tiktok(v) {
    const p = pathOn(v, ['tiktok.com']);
    const h = p !== null ? p.split('?')[0].replace(/^\/+|\/+$/g, '').replace(/^@/, '') : handle(v);
    return /^[A-Za-z0-9._]{2,24}$/.test(h) ? `https://www.tiktok.com/@${h}` : null;
  },
  telegram(v) {
    const p = pathOn(v, ['t.me', 'telegram.me']);
    const h = p !== null ? p.split('?')[0].replace(/^\/+|\/+$/g, '') : handle(v);
    if (/^\+\d{8,15}$/.test(h)) return `https://t.me/${h}`;
    if (p === null && looksLikePhone(v)) { const d = digitsOf(v); return d ? `https://t.me/+${d}` : null; }
    return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(h) ? `https://t.me/${h}` : null;
  },
  whatsapp(v) {
    const p = pathOn(v, ['wa.me', 'api.whatsapp.com']);
    let d = null;
    if (p !== null) d = digitsOf((p.match(/phone=([\d+]+)/) || [])[1] || p);
    else if (looksLikePhone(v)) d = digitsOf(v);
    return d ? `https://wa.me/${d}` : null;
  },
  viber(v) {
    const m = v.match(/^viber:\/\/(?:chat|add)\?number=(?:%2B|\+)?(\d{8,15})$/i);
    const d = m ? m[1] : looksLikePhone(v) ? digitsOf(v) : null;
    return d ? `viber://chat?number=%2B${d}` : null;
  },
};

/**
 * Проверка ввода агента. input — объект {facebook: '…', …}; пустая строка удаляет сеть.
 * Возвращает { value: {сеть: ссылка}, fields: {'socials.сеть': 'social_link'} }.
 */
export function normalizeSocials(input, current = {}) {
  const value = { ...current };
  const fields = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { value, fields };
  for (const net of NETWORKS) {
    if (!(net in input)) continue;
    const raw = strip(input[net]).slice(0, 300);
    if (!raw) { delete value[net]; continue; }
    const url = RULES[net](raw);
    if (url) value[net] = url; else fields[`socials.${net}`] = 'social_link';
  }
  return { value, fields };
}

/** Только известные сети и только безопасные ссылки — для отдачи наружу. */
export function publicSocials(socials) {
  const out = {};
  for (const net of NETWORKS) {
    const url = socials?.[net];
    if (typeof url === 'string' && (/^https:\/\//.test(url) || /^viber:\/\/chat\?number=%2B\d{8,15}$/.test(url))) out[net] = url;
  }
  return out;
}
