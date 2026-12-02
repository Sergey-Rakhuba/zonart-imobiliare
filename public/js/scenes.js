// Рисунки-заглушки для слайдов (архитектура Молдовы). Администратор заменяет их фотографиями в админке.
const W = 1600, H = 900, G = 690;

function sky(id, top, mid, low) {
  return `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset=".62" stop-color="${mid}"/><stop offset="1" stop-color="${low}"/></linearGradient>`;
}

function stars(seed, n = 60) {
  let s = seed, out = '';
  const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < n; i++) out += `<circle cx="${(r() * W).toFixed(0)}" cy="${(r() * 380).toFixed(0)}" r="${(r() * 1.4 + 0.3).toFixed(2)}" fill="#fff" opacity="${(r() * 0.6 + 0.15).toFixed(2)}"/>`;
  return out;
}

function ground(fill = '#0f1013') {
  return `<rect y="${G}" width="${W}" height="${H - G}" fill="${fill}"/>
    <path d="M0 ${G} Q ${W / 2} ${G - 26} ${W} ${G}" fill="none" stroke="#c8a158" stroke-opacity=".55" stroke-width="2"/>`;
}

function trees(y, n, seed, color = '#14171a') {
  let s = seed, out = '';
  const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < n; i++) {
    const x = (i / n) * W + r() * 40;
    const h = 40 + r() * 50;
    out += `<ellipse cx="${x.toFixed(0)}" cy="${(y - h / 2).toFixed(0)}" rx="${(18 + r() * 20).toFixed(0)}" ry="${(h / 2).toFixed(0)}" fill="${color}"/>`;
  }
  return out;
}

const SCENES = {
  // Триумфальная арка, Кишинёв
  arc: () => `${sky('s', '#0e1016', '#2a2a2e', '#7a5f34')}
    <rect width="${W}" height="${H}" fill="url(#s)"/>${stars(3)}
    <circle cx="1240" cy="210" r="54" fill="#f1dfae" opacity=".85"/>
    ${trees(G, 26, 7)}
    <g transform="translate(980 0)" fill="#1b1d22" stroke="#c8a158" stroke-width="2" stroke-opacity=".7">
      <rect x="-190" y="330" width="380" height="${G - 330}"/>
      <rect x="-210" y="300" width="420" height="36"/>
      <rect x="-170" y="260" width="340" height="40"/>
      <path d="M-80 ${G} V470 a80 80 0 0 1 160 0 V${G}" fill="#cfa962" fill-opacity=".18"/>
      ${[-160, -120, 120, 160].map((x) => `<rect x="${x - 9}" y="350" width="18" height="${G - 360}" fill="#24272d"/>`).join('')}
      <rect x="-60" y="226" width="120" height="34"/>
    </g>
    ${ground()}`,

  // Кафедральный собор Рождества Христова
  cathedral: () => `${sky('s', '#11131a', '#2b2d35', '#8a6a37')}
    <rect width="${W}" height="${H}" fill="url(#s)"/>${stars(11)}
    ${trees(G, 30, 13)}
    <g transform="translate(1000 0)" fill="#1b1d22" stroke="#c8a158" stroke-width="2" stroke-opacity=".7">
      <rect x="-230" y="420" width="460" height="${G - 420}"/>
      <path d="M-250 420 L0 360 L250 420Z"/>
      ${[-180, -110, -40, 40, 110, 180].map((x) => `<rect x="${x - 12}" y="440" width="24" height="${G - 450}" fill="#262930"/>`).join('')}
      <rect x="-95" y="270" width="190" height="90"/>
      <path d="M-120 270 Q0 160 120 270Z"/>
      <rect x="-6" y="120" width="12" height="70" fill="#cfa962" stroke="none"/>
      <rect x="-24" y="140" width="48" height="10" fill="#cfa962" stroke="none"/>
      <g transform="translate(-420 0)"><rect x="-55" y="300" width="110" height="${G - 300}"/><rect x="-70" y="280" width="140" height="20"/><path d="M-45 280 L0 150 L45 280Z"/><rect x="-14" y="330" width="28" height="44" fill="#cfa962" fill-opacity=".3"/></g>
    </g>
    ${ground()}`,

  // Сорокская крепость
  soroca: () => `${sky('s', '#121419', '#30302d', '#9a7a40')}
    <rect width="${W}" height="${H}" fill="url(#s)"/>${stars(19, 40)}
    <circle cx="420" cy="230" r="70" fill="#f1dfae" opacity=".7"/>
    <g transform="translate(1000 0)" fill="#1d1f24" stroke="#c8a158" stroke-width="2" stroke-opacity=".7">
      <path d="M-300 ${G} V470 A300 70 0 0 1 300 470 V${G}Z"/>
      ${[-300, -100, 100, 300].map((x) => `<g transform="translate(${x} 0)"><rect x="-58" y="370" width="116" height="${G - 370}" rx="58" ry="20"/>
        ${[-40, -14, 12, 38].map((m) => `<rect x="${m - 8}" y="350" width="16" height="22"/>`).join('')}</g>`).join('')}
      <rect x="-28" y="560" width="56" height="${G - 560}" fill="#cfa962" fill-opacity=".25"/>
    </g>
    <path d="M0 ${G + 60} Q 800 ${G + 20} ${W} ${G + 70} V${H} H0Z" fill="#162027" opacity=".9"/>
    ${ground('#0e1215')}`,

  // Старый Орхей: скала, монастырь и колокольня
  orhei: () => `${sky('s', '#10131a', '#2c3039', '#a07c3d')}
    <rect width="${W}" height="${H}" fill="url(#s)"/>${stars(23, 50)}
    <path d="M0 ${G} C 300 560, 520 520, 760 470 S 1200 440, 1600 520 V${G}Z" fill="#191c21" stroke="#c8a158" stroke-opacity=".5" stroke-width="2"/>
    <path d="M200 ${G} C 500 ${G - 30}, 900 ${G - 10}, 1400 ${G}" fill="none" stroke="#3d4a52" stroke-width="18" opacity=".5"/>
    <g transform="translate(1040 0)" fill="#1c1e23" stroke="#c8a158" stroke-width="2" stroke-opacity=".75">
      <rect x="-40" y="300" width="80" height="170"/>
      <path d="M-48 300 Q0 220 48 300Z"/>
      <rect x="-4" y="200" width="8" height="40" fill="#cfa962" stroke="none"/>
      <rect x="-16" y="212" width="32" height="6" fill="#cfa962" stroke="none"/>
      <rect x="-12" y="330" width="24" height="40" fill="#cfa962" fill-opacity=".3"/>
    </g>
    ${trees(G, 18, 29, '#161a1c')}
    ${ground()}`,

  // Современный Кишинёв
  skyline: () => `${sky('s', '#0d0f14', '#1f232c', '#6b5530')}
    <rect width="${W}" height="${H}" fill="url(#s)"/>${stars(31)}
    ${(() => {
      let x = 0, out = '', s = 37;
      const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
      while (x < W) {
        const w = 70 + r() * 110, h = 180 + r() * 360;
        out += `<rect x="${x.toFixed(0)}" y="${(G - h).toFixed(0)}" width="${w.toFixed(0)}" height="${h.toFixed(0)}" fill="#1a1c21" stroke="#c8a158" stroke-opacity=".35"/>`;
        for (let yy = G - h + 20; yy < G - 20; yy += 26) {
          for (let xx = x + 10; xx < x + w - 14; xx += 18) {
            if (r() < 0.38) out += `<rect x="${xx.toFixed(0)}" y="${yy.toFixed(0)}" width="8" height="12" fill="#e6c77f" opacity="${(0.35 + r() * 0.6).toFixed(2)}"/>`;
          }
        }
        x += w + 10;
      }
      return out;
    })()}
    ${ground()}`,

  // Виноградники (Крикова, Милештий Мичь)
  vineyard: () => `${sky('s', '#151721', '#3a3530', '#c08f45')}
    <rect width="${W}" height="${H}" fill="url(#s)"/>
    <circle cx="1180" cy="${G - 60}" r="120" fill="#f3d79a" opacity=".55"/>
    <path d="M0 ${G - 90} Q 400 ${G - 190} 800 ${G - 120} T 1600 ${G - 140} V${G}H0Z" fill="#1d2120"/>
    ${Array.from({ length: 14 }, (_, i) => `<path d="M${-300 + i * 160} ${H} Q ${700 + (i - 7) * 30} ${G - 40} ${780 + (i - 7) * 40} ${G - 110}" fill="none" stroke="#2c3a2a" stroke-width="${10 - i * 0.4}"/>`).join('')}
    <g transform="translate(360 0)" fill="#1c1e22" stroke="#c8a158" stroke-width="2" stroke-opacity=".7">
      <rect x="-90" y="${G - 210}" width="180" height="100"/><path d="M-110 ${G - 210} L0 ${G - 280} L110 ${G - 210}Z"/>
      <path d="M-30 ${G - 110} V${G - 160} a30 30 0 0 1 60 0 V${G - 110}" fill="#cfa962" fill-opacity=".25"/>
    </g>
    ${ground('#111311')}`,
};

export function sceneSvg(name) {
  const draw = SCENES[name] || SCENES.skyline;
  // уникальные id градиентов, чтобы шесть слайдов на одной странице не конфликтовали
  const body = draw().replaceAll('id="s"', `id="sky-${name}"`).replaceAll('url(#s)', `url(#sky-${name})`);
  return `<svg class="slide-art" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${body}</svg>`;
}
