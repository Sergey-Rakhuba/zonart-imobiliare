// Open Graph для страницы объявления: соцсети и мессенджеры не выполняют JS,
// поэтому заголовок, описание и фото подставляются в HTML на сервере.
import fs from 'node:fs/promises';
import { query } from '../db.js';
import { config } from '../config.js';
import { toInt } from './validate.js';
import { priceText, factsText, shortDescription, promoLang } from '../../public/js/promo.js';
import { langOf } from './messages.js';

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
        .replace(/<title>[^<]*<\/title>/, `<title>${attr(title)} · ZONART</title>`)
        .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${attr(desc)}">\n${tags.join('\n')}`);
      res.set('Cache-Control', 'no-cache');
      res.type('html').send(out);
    } catch (err) {
      next(err);
    }
  };
}
