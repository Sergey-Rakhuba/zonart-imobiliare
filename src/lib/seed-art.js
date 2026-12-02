// Генератор иллюстраций-заглушек для демо-объектов (никаких чужих фото).
// Возвращает SVG-строку; seed превращает её в WebP через sharp.

function prng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const SKIES = [
  ['#1b1d22', '#3a3326', '#c9a45c'], // сумерки
  ['#0f1014', '#1f2330', '#55607a'], // ночь
  ['#c7cdd6', '#e8e2d4', '#f4e7c9'], // день
];

function windows(r, x, y, w, h, cols, rows, lit) {
  let out = '';
  const gw = w / cols, gh = h / rows;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const on = r() < lit;
      out += `<rect x="${(x + i * gw + gw * 0.22).toFixed(1)}" y="${(y + j * gh + gh * 0.2).toFixed(1)}" width="${(gw * 0.56).toFixed(1)}" height="${(gh * 0.55).toFixed(1)}" fill="${on ? '#e9c77d' : '#2c3038'}" opacity="${on ? (0.55 + r() * 0.45).toFixed(2) : 0.9}"/>`;
    }
  }
  return out;
}

function skyline(r, W, H, ground) {
  let out = '';
  let x = -20;
  while (x < W) {
    const w = 40 + r() * 70;
    const h = 80 + r() * 220;
    out += `<rect x="${x.toFixed(1)}" y="${(ground - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="#24272e" opacity="0.55"/>`;
    x += w + 4;
  }
  return out;
}

export function listingArt(type, seed, variant = 0) {
  const W = 1200, H = 800, ground = 610;
  const r = prng(seed * 31 + variant * 7 + 3);
  const [s1, s2, s3] = SKIES[variant % SKIES.length];
  const night = variant % 3 !== 2;
  const lit = night ? 0.55 : 0.15;
  let body = '';

  if (type === 'apartment' || type === 'commercial') {
    const towers = type === 'commercial' ? 2 : 3;
    for (let t = 0; t < towers; t++) {
      const w = type === 'commercial' ? 300 : 210;
      const h = 330 + r() * 170;
      const x = 120 + t * (W - 240) / towers + r() * 40;
      const fill = type === 'commercial' ? '#2b3a48' : '#30333b';
      body += `<rect x="${x}" y="${ground - h}" width="${w}" height="${h}" fill="${fill}"/>`;
      body += `<rect x="${x}" y="${ground - h}" width="${w}" height="8" fill="#c9a45c" opacity="0.8"/>`;
      if (type === 'commercial') {
        body += `<linearGradient id="g${t}" x1="0" x2="1"><stop offset="0" stop-color="#9fb4c6" stop-opacity="0.35"/><stop offset="1" stop-color="#9fb4c6" stop-opacity="0.05"/></linearGradient>`;
        body += `<rect x="${x + 10}" y="${ground - h + 20}" width="${w - 20}" height="${h - 30}" fill="url(#g${t})"/>`;
      }
      body += windows(r, x + 12, ground - h + 24, w - 24, h - 40, type === 'commercial' ? 8 : 6, Math.floor((h - 40) / 34), lit);
      for (let b = 0; b < 4 && type === 'apartment'; b++) {
        body += `<rect x="${x - 6}" y="${ground - h + 60 + b * 80}" width="${w + 12}" height="5" fill="#8d8f96" opacity="0.6"/>`;
      }
    }
  } else if (type === 'house') {
    const x = 330, w = 540, h = 230;
    body += `<rect x="${x}" y="${ground - h}" width="${w}" height="${h}" fill="#3a3d45"/>`;
    body += `<polygon points="${x - 40},${ground - h} ${x + w / 2},${ground - h - 170} ${x + w + 40},${ground - h}" fill="#26282e"/>`;
    body += `<polyline points="${x - 40},${ground - h} ${x + w / 2},${ground - h - 170} ${x + w + 40},${ground - h}" fill="none" stroke="#c9a45c" stroke-width="7"/>`;
    body += windows(r, x + 40, ground - h + 40, w - 80, 120, 4, 1, night ? 0.9 : 0.3);
    body += `<rect x="${x + w / 2 - 40}" y="${ground - 120}" width="80" height="120" fill="#c9a45c" opacity="0.85"/>`;
    for (let i = 0; i < 6; i++) {
      const tx = 60 + i * 210 + r() * 40;
      if (tx > x - 80 && tx < x + w + 40) continue;
      body += `<ellipse cx="${tx}" cy="${ground - 70}" rx="${40 + r() * 20}" ry="${80 + r() * 30}" fill="#1f2a22" opacity="0.9"/>`;
    }
  } else {
    // участок: поле, линии разметки, деревья на горизонте
    for (let i = 0; i < 14; i++) {
      body += `<path d="M ${-200 + i * 110} ${H} L ${W / 2 + (i - 7) * 24} ${ground}" stroke="#c9a45c" stroke-opacity="0.25" stroke-width="3"/>`;
    }
    for (let i = 0; i < 18; i++) {
      const tx = i * 70 + r() * 30;
      body += `<ellipse cx="${tx}" cy="${ground - 24}" rx="${22 + r() * 16}" ry="${30 + r() * 20}" fill="#1f2a22" opacity="0.85"/>`;
    }
    body += `<rect x="520" y="${ground + 40}" width="160" height="70" fill="none" stroke="#e3c27a" stroke-width="4" stroke-dasharray="14 10"/>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${s1}"/><stop offset="0.65" stop-color="${s2}"/><stop offset="1" stop-color="${s3}"/>
    </linearGradient>
    <linearGradient id="gr" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1a1b1f"/><stop offset="1" stop-color="#0e0f12"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#sky)"/>
  ${night ? `<circle cx="${980 - variant * 120}" cy="140" r="46" fill="#f1dfae" opacity="0.85"/>` : `<circle cx="1000" cy="150" r="70" fill="#fff6dc" opacity="0.9"/>`}
  ${skyline(r, W, H, ground)}
  ${body}
  <rect y="${ground}" width="${W}" height="${H - ground}" fill="url(#gr)"/>
  <rect y="${ground}" width="${W}" height="3" fill="#c9a45c" opacity="0.7"/>
  <text x="40" y="${H - 34}" font-family="sans-serif" font-size="22" letter-spacing="6" fill="#c9a45c" opacity="0.7">ZONART IMOBILIARE · DEMO</text>
</svg>`;
}
