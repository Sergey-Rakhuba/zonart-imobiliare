// Open Graph для страницы объявления: соцсети и мессенджеры не выполняют JS,
// поэтому заголовок, описание и фото подставляются в HTML на сервере.
import fs from 'node:fs/promises';
import { query } from '../db.js';
import { config } from '../config.js';
import { toInt } from './validate.js';
import { priceText, factsText, shortDescription, promoLang } from '../../public/js/promo.js';
import { langOf } from './messages.js';
import { DICT } from '../../public/js/i18n.js';

const attr = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function listingMeta(file) {
  let html = null;
  return async (req, res, next) => {
    try {
      const id = toInt(req.query.id, { min: 1 });
      if (!id) return next();
      const { rows } = await query(
        `SELECT l.*, (SELECT p.id FROM listing_photos p WHERE p.listing_id=l.id ORDER BY p.sort, p.id LIMIT 1) AS cover_id
         FROM listings l WHERE l.id=$1 AND l.status='published'`, [id]);
      const l = rows[0];
      if (!l) return next();
      if (!html || !config.isProd) html = await fs.readFile(file, 'utf8');
      const lang = promoLang(['ro', 'ru', 'en'].includes(req.query.lang) ? req.query.lang : langOf(req));
      const title = l[`title_${lang}`] || l.title_ro;
      const desc = [priceText(l, lang), l.district, ...factsText(l, lang)].filter(Boolean).join(' · ')
        + (l[`description_${lang}`] ? ` — ${shortDescription(l[`description_${lang}`], 160)}` : '');
      const url = `${config.appUrl}/listing.html?id=${l.id}`;
      const tags = [
        ['og:type', 'website'], ['og:site_name', 'ZONART IMOBILIARE'], ['og:url', url],
        ['og:title', title], ['og:description', desc],
        ...(l.cover_id ? [['og:image', `${config.appUrl}/api/photos/${l.cover_id}.webp`], ['og:image:alt', title]] : []),
      ].map(([k, v]) => `<meta property="${k}" content="${attr(v)}">`);
      tags.push('<meta name="twitter:card" content="summary_large_image">');
      const out = html
        .replace(/<html lang="[a-z]+"/, `<html lang="${lang}"`)
        .replace(/<title>[^<]*<\/title>/, `<title>${attr(title)} · ZONART</title>`)
        .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${attr(desc)}">\n${tags.join('\n')}`);
      res.set('Cache-Control', 'no-cache');
      res.type('html').send(out);
    } catch (err) {
      next(err);
    }
  };
}

// ---------------------------------------------------------------------------
// Заголовок, описание, Open Graph и язык <html> для остальных публичных страниц.
// Поисковики и мессенджеры видят текст на языке посетителя (?lang= → cookie → Accept-Language).
const LANGS = ['ro', 'ru', 'en'];
const tr = (lang, key) => DICT[lang]?.[key] ?? DICT.ro[key] ?? '';
const SUBPAGES = { about: 'nav.about', services: 'nav.services', mortgage: 'nav.mortgage', blog: 'nav.blog' };
const PUBLIC_PAGES = {
  index: (lang) => `ZONART IMOBILIARE — ${tr(lang, 'brand.tagline')}`,
  catalog: (lang, q) => {
    const key = q.deal === 'sale' ? 'nav.sale' : q.deal === 'rent' ? 'nav.rent' : q.new_build ? 'nav.new' : 'cat.title';
    return `${tr(lang, key)} — ZONART IMOBILIARE`;
  },
  contacts: (lang) => `${tr(lang, 'nav.contacts')} — ZONART IMOBILIARE`,
  agents: (lang) => `${tr(lang, 'ag.title')} — ZONART IMOBILIARE`,
  map: (lang) => `${tr(lang, 'nav.map')} — ZONART IMOBILIARE`,
  page: (lang, q) => `${tr(lang, SUBPAGES[q.p] || 'nav.about')} — ZONART IMOBILIARE`,
};
const OG_LOCALE = { ro: 'ro_MD', ru: 'ru_RU', en: 'en_US' };

/** Обложка для превью ссылок: первый активный слайд с фото, иначе логотип. */
async function coverSlide() {
  const { rows } = await query(
    `SELECT id, extract(epoch FROM updated_at)::bigint AS v FROM slides
     WHERE active AND image IS NOT NULL ORDER BY sort, id LIMIT 1`);
  return rows[0] || null;
}

export function requestLang(req) {
  const q = String(req.query?.lang || '');
  return LANGS.includes(q) ? q : langOf(req);
}

export function pageMeta(publicDir) {
  const cache = new Map();
  const read = async (name) => {
    if (!cache.has(name) || !config.isProd) cache.set(name, await fs.readFile(`${publicDir}/${name}.html`, 'utf8'));
    return cache.get(name);
  };
  return async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const m = /^\/(?:([a-z]+)(?:\.html)?)?$/.exec(req.path);
    const name = m ? (m[1] || 'index') : null;
    if (!name || !PUBLIC_PAGES[name]) return next();
    try {
      const lang = requestLang(req);
      const q = Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, String(v)]));
      const title = PUBLIC_PAGES[name](lang, q);
      const desc = tr(lang, 'meta.desc');
      const slide = await coverSlide();
      const image = slide ? `${config.appUrl}/api/slides/${slide.id}/image?v=${slide.v}` : `${config.appUrl}/img/og.png`;
      const pathOnly = name === 'index' ? '/' : `/${name}.html`;
      const keep = name === 'page' && SUBPAGES[q.p] ? `?p=${q.p}` : name === 'catalog' && ['sale', 'rent'].includes(q.deal) ? `?deal=${q.deal}` : '';
      const url = `${config.appUrl}${pathOnly}${keep}`;
      const tags = [
        ['og:type', 'website'], ['og:site_name', 'ZONART IMOBILIARE'], ['og:url', url], ['og:locale', OG_LOCALE[lang]],
        ['og:title', title], ['og:description', desc], ['og:image', image], ['og:image:alt', 'ZONART IMOBILIARE'],
      ].map(([k, v]) => `<meta property="${k}" content="${attr(v)}">`);
      tags.push('<meta name="twitter:card" content="summary_large_image">', `<link rel="canonical" href="${attr(url)}">`);
      let out = (await read(name))
        .replace(/<html lang="[a-z]+"/, `<html lang="${lang}"`)
        .replace(/<title>[^<]*<\/title>/, `<title>${attr(title)}</title>`)
        .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${attr(desc)}">\n${tags.join('\n')}`);
      // Главная: первый слайд сразу в HTML, чтобы шапка не была пустой, пока грузится JS
      if (name === 'index' && slide) {
        const src = `/api/slides/${slide.id}/image?v=${slide.v}`;
        out = out
          .replace('</head>', `<link rel="preload" as="image" href="${src}" fetchpriority="high">\n</head>`)
          .replace('<div class="hero-track" id="hero-track"></div>',
            `<div class="hero-track" id="hero-track"><article class="slide is-active"><img class="slide-img" src="${src}" alt="" fetchpriority="high"></article></div>`);
      }
      res.set('Cache-Control', 'no-cache').set('Vary', 'Cookie, Accept-Language');
      if (req.method === 'HEAD') return res.type('html').end();
      res.type('html').send(out);
    } catch (err) {
      next(err);
    }
  };
}

// ---------------------------------------------------------------------------
// robots.txt и sitemap.xml
const CLOSED = ['/admin', '/agent', '/logs', '/account', '/login', '/api/'];

export function robots(_req, res) {
  const lines = ['User-agent: *', ...CLOSED.map((p) => `Disallow: ${p}`), 'Allow: /api/photos/', 'Allow: /api/slides/', '', `Sitemap: ${config.appUrl}/sitemap.xml`, ''];
  res.set('Cache-Control', 'public, max-age=3600').type('text/plain').send(lines.join('\n'));
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function sitemap(_req, res, next) {
  try {
    const { rows } = await query(
      `SELECT id, updated_at FROM listings WHERE status='published' ORDER BY updated_at DESC LIMIT 45000`);
    const u = config.appUrl;
    const fixed = ['/', '/catalog.html', '/catalog.html?deal=sale', '/catalog.html?deal=rent', '/map.html', '/agents.html', '/contacts.html',
      ...Object.keys(SUBPAGES).map((p) => `/page.html?p=${p}`)];
    const entries = [
      ...fixed.map((p) => `<url><loc>${xml(u + p)}</loc></url>`),
      ...rows.map((r) => `<url><loc>${xml(`${u}/listing.html?id=${r.id}`)}</loc><lastmod>${new Date(r.updated_at).toISOString()}</lastmod></url>`),
    ];
    res.set('Cache-Control', 'public, max-age=900').type('application/xml').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`);
  } catch (err) {
    next(err);
  }
}
