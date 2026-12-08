// Тексты рекламных объявлений для соцсетей. Общий модуль: его использует и браузер
// (предпросмотр, «в 1 клик» для Facebook / WhatsApp / Viber / Instagram / TikTok),
// и сервер (отправка ботом в Telegram), поэтому здесь нет обращений к DOM.

export const PROMO_NETWORKS = ['telegram', 'facebook', 'instagram', 'tiktok', 'whatsapp', 'viber'];

const L = {
  ro: {
    locale: 'ro-RO', sale: 'Vânzare', rent: 'Chirie', month: '/lună', new: 'Construcție nouă',
    apartment: 'Apartament', house: 'Casă', commercial: 'Spațiu comercial', land: 'Teren',
    rooms: (n) => `${n} ${n === 1 ? 'cameră' : 'camere'}`, floor: (f, t) => `etajul ${f}${t ? `/${t}` : ''}`,
    more: 'Detalii și foto', linkBio: 'Linkul — în profil', call: 'Sunați', button: 'Vezi anunțul',
    tags: { sale: 'vanzare', rent: 'chirie', apartment: 'apartament', house: 'casa', commercial: 'comercial', land: 'teren', city: 'Chisinau', re: 'imobiliare' },
  },
  ru: {
    locale: 'ru-RU', sale: 'Продажа', rent: 'Аренда', month: '/мес', new: 'Новостройка',
    apartment: 'Квартира', house: 'Дом', commercial: 'Коммерческая недвижимость', land: 'Участок',
    rooms: (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'комната' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'комнаты' : 'комнат')}`,
    floor: (f, t) => `этаж ${f}${t ? `/${t}` : ''}`,
    more: 'Подробнее и фото', linkBio: 'Ссылка — в профиле', call: 'Звоните', button: 'Смотреть объявление',
    tags: { sale: 'продажа', rent: 'аренда', apartment: 'квартира', house: 'дом', commercial: 'коммерция', land: 'участок', city: 'Кишинёв', re: 'недвижимость' },
  },
  en: {
    locale: 'en-GB', sale: 'For sale', rent: 'For rent', month: '/mo', new: 'New build',
    apartment: 'Apartment', house: 'House', commercial: 'Commercial property', land: 'Land plot',
    rooms: (n) => `${n} ${n === 1 ? 'room' : 'rooms'}`, floor: (f, t) => `floor ${f}${t ? `/${t}` : ''}`,
    more: 'Details and photos', linkBio: 'Link in bio', call: 'Call', button: 'View listing',
    tags: { sale: 'forsale', rent: 'forrent', apartment: 'apartment', house: 'house', commercial: 'commercial', land: 'land', city: 'Chisinau', re: 'realestate' },
  },
};

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const tag = (s) => {
  const w = clean(s).replace(/[^\p{L}\p{N}]+/gu, '');
  return w ? `#${w}` : '';
};

export function promoLang(lang) {
  return L[lang] ? lang : 'ro';
}

export function priceText(listing, lang) {
  const d = L[promoLang(lang)];
  let p;
  try {
    p = new Intl.NumberFormat(d.locale, { style: 'currency', currency: listing.currency || 'EUR', maximumFractionDigits: 0 }).format(listing.price);
  } catch {
    p = `${listing.price} ${listing.currency || 'EUR'}`;
  }
  return listing.deal === 'rent' ? `${p}${d.month}` : p;
}

/** Факты одной строкой: комнаты · площадь · этаж. */
export function factsText(listing, lang) {
  const d = L[promoLang(lang)];
  const out = [];
  if (listing.rooms) out.push(d.rooms(Number(listing.rooms)));
  if (listing.area) out.push(`${Number(listing.area).toLocaleString(d.locale)} m²`);
  if (listing.floor) out.push(d.floor(listing.floor, listing.floors_total));
  return out;
}

/** Описание, сокращённое по границе предложения. */
export function shortDescription(text, max) {
  const s = clean(text);
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const dot = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (dot > max * 0.5) return cut.slice(0, dot + 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : max).replace(/[,;:.\s]+$/, '')}…`;
}

function parts(listing, agent, lang) {
  const lg = promoLang(lang);
  const d = L[lg];
  const title = clean(listing[`title_${lg}`] || listing.title_ro || listing.title_ru || listing.title_en);
  const kind = [d[listing.deal], d[listing.type], listing.is_new_build ? d.new : ''].filter(Boolean).join(' · ');
  const place = [listing.district, listing.address].map(clean).filter(Boolean).join(', ');
  const phone = agent?.phone ? clean(`${agent.phone_code || ''} ${agent.phone}`) : '';
  const contact = [clean(agent?.full_name), phone].filter(Boolean).join(' · ');
  const hashtags = ['#ZONART', tag(d.tags.re), tag(d.tags[listing.deal]), tag(d.tags[listing.type]), tag(listing.district), tag(d.tags.city)]
    .filter((v, i, a) => v && a.indexOf(v) === i);
  return {
    d, title, kind, place, contact, hashtags,
    price: priceText(listing, lg),
    facts: factsText(listing, lg),
    description: listing[`description_${lg}`] || listing.description_ro || '',
  };
}

// Пустая строка-разделитель; остальные пустые значения (нет адреса, нет телефона) выбрасываются
const BR = '\u0000';
const join = (lines) => lines.filter(Boolean).map((x) => (x === BR ? '' : x)).join('\n')
  .replace(/\n{3,}/g, '\n\n').trim();

const visibleLength = (html) => html.replace(/<[^>]+>/g, '').replace(/&lt;|&gt;|&amp;/g, '_').length;

/**
 * Готовые тексты для каждой сети.
 * listing — поля объявления; agent — { full_name, phone_code, phone }; url — ссылка на объявление.
 */
export function buildPosts(listing, agent, { lang = 'ro', url = '' } = {}) {
  const p = parts(listing, agent, lang);
  const { d } = p;
  const factsLine = p.facts.length ? `${listing.rooms ? '🛏' : '📐'} ${p.facts.join(' · ')}` : '';

  // Telegram: HTML, подпись к фото — максимум 1024 видимых символа
  const tgHead = [
    `🏠 <b>${esc(p.title)}</b>`,
    `<i>${esc(p.kind)}</i>`,
    BR,
    `💰 <b>${esc(p.price)}</b>`,
    p.place && `📍 ${esc(p.place)}`,
    factsLine && esc(factsLine),
  ];
  const tgTail = [
    BR,
    p.contact && `👤 ${esc(p.contact)}`,
    url && `🔗 <a href="${esc(url)}">${esc(d.more)}</a>`,
    BR,
    p.hashtags.join(' '),
  ];
  const room = Math.min(320, 1024 - visibleLength(join([...tgHead, BR, ...tgTail])) - 4);
  const tgDesc = room > 60 ? shortDescription(p.description, room) : '';
  const telegram = join([...tgHead, ...(tgDesc ? [BR, esc(tgDesc)] : []), ...tgTail]);

  // Обычный текст: те же блоки без разметки
  const plain = (desc, link, extra = []) => join([
    `🏠 ${p.title}`,
    p.kind,
    BR,
    `💰 ${p.price}`,
    p.place && `📍 ${p.place}`,
    factsLine,
    ...(desc ? [BR, desc] : []),
    BR,
    p.contact && `👤 ${p.contact}`,
    link,
    ...extra,
  ]);

  const facebook = plain(shortDescription(p.description, 280), url && `🔗 ${d.more}: ${url}`, [BR, p.hashtags.join(' ')]);
  const viber = plain(shortDescription(p.description, 200), url && `🔗 ${url}`);
  const instagram = plain(shortDescription(p.description, 280), `🔗 ${d.linkBio}`, [
    BR, [...p.hashtags, tag(`${d.tags.re}${d.tags.city}`)].filter((v, i, a) => v && a.indexOf(v) === i).join(' '),
  ]);
  const whatsappDesc = shortDescription(p.description, 200);
  const whatsapp = join([
    `🏠 *${p.title}*`,
    `_${p.kind}_`,
    BR,
    `💰 *${p.price}*`,
    p.place && `📍 ${p.place}`,
    factsLine,
    ...(whatsappDesc ? [BR, whatsappDesc] : []),
    BR,
    p.contact && `👤 ${p.contact}`,
    url && `🔗 ${url}`,
  ]);
  const tiktok = join([
    `🏠 ${p.title}`,
    `💰 ${p.price}${listing.district ? ` · 📍 ${clean(listing.district)}` : ''}`,
    factsLine,
    `🔗 ${d.linkBio}`,
    BR,
    p.hashtags.join(' '),
  ]);

  return { telegram, facebook, instagram, tiktok, whatsapp, viber, button: d.button };
}

/**
 * Ссылки «поделиться» с готовым текстом. Facebook текст не подставляет — его копируют в буфер.
 * Instagram и TikTok ссылок для публикации не имеют: картинку скачиваем, текст копируем.
 */
export function shareUrl(network, text, url) {
  const e = encodeURIComponent;
  switch (network) {
    case 'telegram': return `https://t.me/share/url?url=${e(url)}&text=${e(text)}`;
    case 'facebook': return `https://www.facebook.com/sharer/sharer.php?u=${e(url)}`;
    case 'whatsapp': return `https://wa.me/?text=${e(text)}`;
    case 'viber': return `viber://forward?text=${e(text)}`;
    default: return null;
  }
}
