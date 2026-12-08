// Окно «Рекламировать»: картинка-карточка объявления, выбор адресатов, отправка.
// Telegram (общая группа, личный Telegram агента) отправляет сервер ботом;
// остальные сети агент публикует сам «в 1 клик» на шаге результатов.
import { api, t, esc, $, $$, modal, toast, busy, state, ICONS, SOCIAL_NETWORKS } from './core.js';
import { buildPosts, shareUrl, priceText, factsText, promoLang } from './promo.js';

const NET_LABEL = Object.fromEntries(SOCIAL_NETWORKS);
const HOW = { facebook: 'pr.how_fb', instagram: 'pr.how_media', tiktok: 'pr.how_media', telegram: 'pr.how_share', whatsapp: 'pr.how_share', viber: 'pr.how_share' };

// ======================= Картинка 1080×1350 =======================
const W = 1080;
const H = 1350;
const C = { bg: '#17181b', text: '#eeeff1', text2: '#b4b8bf', gold: '#c8a158', goldLight: '#e6c77f', line: 'rgba(200,161,88,.45)' };

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrap(ctx, text, maxW, maxLines) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxW) { cur = next; continue; }
    if (cur) lines.push(cur);
    cur = w;
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines && words.join(' ') !== lines.join(' ')) {
    let last = lines[maxLines - 1];
    while (last && ctx.measureText(`${last}…`).width > maxW) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last.replace(/[\s,.;:]+$/, '')}…`;
  }
  return lines;
}

function pin(ctx, x, y, s) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s / 24, s / 24);
  ctx.fillStyle = C.gold;
  ctx.beginPath();
  ctx.moveTo(12, 23);
  ctx.bezierCurveTo(12, 23, 3, 14.5, 3, 9);
  ctx.arc(12, 9, 9, Math.PI, 0);
  ctx.bezierCurveTo(21, 14.5, 12, 23, 12, 23);
  ctx.fill();
  ctx.fillStyle = C.bg;
  ctx.beginPath();
  ctx.arc(12, 9, 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

let fontsReady;
function loadFonts() {
  fontsReady ||= Promise.all([
    '600 120px "Cormorant Garamond"', '600 46px Manrope', '500 34px Manrope', '700 30px Manrope', '400 24px Michroma',
  ].map((f) => document.fonts?.load(f).catch(() => null))).catch(() => null);
  return fontsReady;
}

const photoCache = new Map();
/** Рисует карточку объявления на canvas. */
export async function drawCard(canvas, listing, lang) {
  await loadFonts();
  const key = listing.cover_id;
  if (!photoCache.has(key)) photoCache.set(key, loadImage(key ? `/api/photos/${key}` : null));
  const photo = await photoCache.get(key);
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const lg = promoLang(lang);
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  // Фото: верхние 64%, обрезка по центру
  const PH = 900;
  if (photo) {
    const s = Math.max(W / photo.width, PH / photo.height);
    const w = photo.width * s;
    const h = photo.height * s;
    ctx.drawImage(photo, (W - w) / 2, (PH - h) / 2, w, h);
  } else {
    const g = ctx.createLinearGradient(0, 0, W, PH);
    g.addColorStop(0, '#2c2f35');
    g.addColorStop(1, '#17181b');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, PH);
  }
  const fade = ctx.createLinearGradient(0, PH - 360, 0, PH + 2);
  fade.addColorStop(0, 'rgba(23,24,27,0)');
  fade.addColorStop(1, C.bg);
  ctx.fillStyle = fade;
  ctx.fillRect(0, PH - 360, W, 362);
  const top = ctx.createLinearGradient(0, 0, 0, 180);
  top.addColorStop(0, 'rgba(18,19,22,.55)');
  top.addColorStop(1, 'rgba(18,19,22,0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, W, 180);

  // Сделка и тип — плашка слева сверху
  const kind = [t(`deal.${listing.deal}`), t(`type.${listing.type}`), listing.is_new_build ? t('card.new') : ''].filter(Boolean).join('  ·  ');
  ctx.font = '700 30px Manrope';
  const kw = ctx.measureText(kind).width + 56;
  roundRect(ctx, 56, 56, kw, 64, 32);
  ctx.fillStyle = 'rgba(18,19,22,.78)';
  ctx.fill();
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = C.goldLight;
  ctx.textBaseline = 'middle';
  ctx.fillText(kind, 84, 89);

  // Логотип справа сверху
  ctx.font = '400 26px Michroma';
  ctx.textAlign = 'right';
  ctx.fillStyle = C.text;
  ctx.shadowColor = 'rgba(0,0,0,.5)';
  ctx.shadowBlur = 12;
  ctx.fillText('ZONART', W - 56, 89);
  ctx.shadowBlur = 0;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // Цена
  let y = 925;
  const price = priceText(listing, lg);
  ctx.font = '600 124px "Cormorant Garamond"';
  const pg = ctx.createLinearGradient(56, y - 100, 56 + ctx.measureText(price).width, y);
  pg.addColorStop(0, C.goldLight);
  pg.addColorStop(1, C.gold);
  ctx.fillStyle = pg;
  ctx.fillText(price, 52, y);

  // Название — до двух строк
  ctx.font = '600 46px Manrope';
  ctx.fillStyle = C.text;
  y += 74;
  const title = listing[`title_${lg}`] || listing.title_ro || '';
  for (const line of wrap(ctx, title, W - 112, 2)) { ctx.fillText(line, 56, y); y += 58; }

  // Район
  y += 10;
  if (listing.district) {
    pin(ctx, 54, y - 30, 34);
    ctx.font = '500 34px Manrope';
    ctx.fillStyle = C.text2;
    ctx.fillText(wrap(ctx, [listing.district, listing.address].filter(Boolean).join(', '), W - 160, 1)[0], 100, y);
    y += 58;
  }

  // Факты: комнаты · площадь · этаж
  const facts = factsText(listing, lg);
  if (facts.length) {
    ctx.font = '500 34px Manrope';
    let x = 56;
    facts.forEach((f, i) => {
      if (i) {
        ctx.fillStyle = C.gold;
        ctx.beginPath();
        ctx.arc(x + 18, y - 11, 4, 0, Math.PI * 2);
        ctx.fill();
        x += 36;
      }
      ctx.fillStyle = C.text;
      ctx.fillText(f, x, y);
      x += ctx.measureText(f).width;
    });
  }

  // Нижняя строка: бренд и адрес сайта
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(56, H - 104);
  ctx.lineTo(W - 56, H - 104);
  ctx.stroke();
  ctx.font = '400 22px Michroma';
  ctx.fillStyle = C.text2;
  ctx.fillText('ZONART IMOBILIARE', 56, H - 50);
  ctx.font = '700 30px Manrope';
  ctx.fillStyle = C.goldLight;
  ctx.textAlign = 'right';
  ctx.fillText(location.host.replace(/^www\./, ''), W - 56, H - 50);
  ctx.textAlign = 'left';
  return canvas;
}

const toBlob = (canvas) => new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.9));

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// ======================= Окно =======================
export async function openPromote(listingId) {
  const data = await api('GET', `/api/agent/listings/${listingId}/promote`);
  const { listing, agent } = data;
  let lang = state.lang;
  const url = () => `${location.origin}/listing.html?id=${listing.id}&lang=${lang}`;
  const posts = () => buildPosts(listing, agent, { lang, url: url() });

  const tgOk = data.configured;
  // Telegram агента: если подключён к боту — отправит бот, иначе — «поделиться» в 1 клик
  const manualNets = SOCIAL_NETWORKS.map(([k]) => k).filter((k) => data.socials?.[k] && !(k === 'telegram' && data.me.linked));
  const autoRows = [
    {
      id: 'group', icon: ICONS.telegram, name: t('pr.group'),
      sub: !tgOk ? t('pr.bot_off') : (data.group ? `«${data.group.title}»` : t('pr.group_off')),
      disabled: !tgOk || !data.group,
    },
    {
      id: 'me', icon: ICONS.telegram, name: t('pr.my_tg'),
      sub: !tgOk ? t('pr.bot_off') : (data.me.linked ? (data.me.username ? `@${data.me.username}` : t('tg.connected')) : t('pr.my_tg_off')),
      disabled: !tgOk || !data.me.linked,
      action: tgOk && !data.me.linked ? `<a class="btn btn--quiet btn--sm" href="/account.html#profile">${esc(t('pr.connect'))}</a>` : '',
    },
  ];
  const row = (r, kind) => `<div class="promo-item${r.disabled ? ' is-off' : ''}">
      <label class="promo-row">
        <input type="checkbox" name="${kind}" value="${r.id}" ${r.disabled ? 'disabled' : 'checked'}>
        <span class="promo-ico soc--${r.net || 'telegram'}">${r.icon}</span>
        <span class="promo-name"><strong>${esc(r.name)}</strong><small>${esc(r.sub)}</small></span>
      </label>
      ${r.action || (r.disabled ? '' : `<button class="promo-peek" type="button" data-peek="${r.net || 'telegram'}" aria-expanded="false">${esc(t('pr.text'))}</button>`)}
      <pre class="promo-text" hidden></pre>
    </div>`;

  const body = document.createElement('div');
  body.className = 'promo';
  body.innerHTML = `<div class="promo-visual">
      <canvas class="promo-card" width="${W}" height="${H}" role="img" aria-label="${esc(t('pr.card'))}"></canvas>
      <div class="promo-lang" role="group" aria-label="${esc(t('pr.lang'))}"><span>${esc(t('pr.lang'))}</span>
        ${['ro', 'ru', 'en'].map((l) => `<button class="chip" type="button" data-lang="${l}" aria-pressed="${l === lang}">${l.toUpperCase()}</button>`).join('')}</div>
      <button class="btn btn--quiet btn--sm promo-dl" type="button">${esc(t('pr.download'))}</button>
    </div>
    <form class="promo-targets" novalidate>
      <h3>${esc(t('pr.auto'))}</h3>
      ${autoRows.map((r) => row(r, 'auto')).join('')}
      <h3>${esc(t('pr.oneclick'))}</h3>
      ${manualNets.length ? manualNets.map((k) => row({ id: k, net: k, icon: ICONS[k], name: NET_LABEL[k], sub: t(HOW[k]) }, 'manual')).join('')
        : `<p class="muted small promo-empty">${esc(t('pr.no_socials'))} <a href="/account.html#profile">${esc(t('pr.connect'))}</a></p>`}
      <div class="modal-actions promo-actions">
        <button class="btn btn--ghost" type="button" data-all>${esc(t('pr.select_all'))}</button>
        <button class="btn" type="submit" data-send></button>
      </div>
    </form>`;

  const m = modal({ title: t('pr.title'), body, wide: true });
  m.root.querySelector('.modal').classList.add('modal--promo');
  const canvas = $('.promo-card', body);
  const form = $('.promo-targets', body);
  const boxes = () => $$('input[type=checkbox]:not(:disabled)', form);
  const chosen = () => boxes().filter((b) => b.checked);

  const sync = () => {
    const n = chosen().length;
    const send = $('[data-send]', form);
    send.textContent = t('pr.send', { n });
    send.disabled = !n;
    const all = boxes().length && boxes().every((b) => b.checked);
    $('[data-all]', form).textContent = t(all ? 'pr.clear_all' : 'pr.select_all');
    $('[data-all]', form).disabled = !boxes().length;
  };
  const textFor = (net) => posts()[net] || '';
  const refreshTexts = () => $$('.promo-peek[aria-expanded="true"]', form).forEach((b) => {
    const pre = b.parentElement.querySelector('.promo-text');
    pre.textContent = b.dataset.peek === 'telegram' ? textFor('telegram').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : textFor(b.dataset.peek);
  });
  const redraw = () => drawCard(canvas, listing, lang).catch(() => {});

  form.addEventListener('change', sync);
  $('[data-all]', form).addEventListener('click', () => {
    const all = boxes().every((b) => b.checked);
    boxes().forEach((b) => { b.checked = !all; });
    sync();
  });
  form.addEventListener('click', (e) => {
    const b = e.target.closest('.promo-peek');
    if (!b) return;
    const open = b.getAttribute('aria-expanded') !== 'true';
    b.setAttribute('aria-expanded', String(open));
    b.parentElement.querySelector('.promo-text').hidden = !open;
    refreshTexts();
  });
  $$('[data-lang]', body).forEach((b) => b.addEventListener('click', () => {
    lang = b.dataset.lang;
    $$('[data-lang]', body).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    redraw();
    refreshTexts();
  }));
  $('.promo-dl', body).addEventListener('click', async () => downloadBlob(await toBlob(canvas), `zonart-${listing.id}-${lang}.jpg`));
  sync();
  await redraw();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const sel = chosen();
    if (!sel.length) return toast(t('pr.nothing'), 'error');
    const targets = sel.filter((b) => b.name === 'auto').map((b) => b.value);
    const manual = sel.filter((b) => b.name === 'manual').map((b) => b.value);
    const btn = $('[data-send]', form);
    busy(btn, true);
    try {
      const blob = await toBlob(canvas);
      const fd = new FormData();
      fd.append('lang', lang);
      fd.append('targets', JSON.stringify(targets));
      fd.append('manual', JSON.stringify(manual));
      if (targets.length && blob) fd.append('image', blob, `zonart-${listing.id}.jpg`);
      const res = await api('POST', `/api/agent/listings/${listing.id}/promote`, fd, { form: true });
      showResults(m, res, manual, { blob, listing, lang, posts: posts(), url: url() });
    } catch (err) {
      toast(err.message, 'error');
      busy(btn, false);
    }
  });
}

function showResults(m, res, manual, ctx) {
  const name = { group: t('pr.group'), me: t('pr.my_tg') };
  const status = res.results.map((r) => `<li class="${r.ok ? 'is-ok' : 'is-err'}">
      <span class="promo-ico soc--telegram">${ICONS.telegram}</span>
      <span><strong>${esc(name[r.target])}</strong><small>${esc(r.ok ? `${t('pr.sent')}${r.title ? ` · ${r.title}` : ''}` : (res.messages?.[r.error] || t('pr.failed')))}</small></span>
      <span class="promo-mark" aria-label="${esc(t(r.ok ? 'pr.sent' : 'pr.failed'))}">${r.ok ? '✓' : '✕'}</span></li>`).join('');
  const share = manual.map((k) => {
    const href = shareUrl(k, ctx.posts[k], ctx.url);
    const attrs = href ? `href="${esc(href)}"${href.startsWith('https://') ? ' target="_blank" rel="noopener noreferrer"' : ''}` : 'href="#" role="button"';
    return `<a class="promo-share-btn soc--${k}" data-net="${k}" ${attrs}>
      <span class="promo-ico">${ICONS[k]}</span><span>${esc(t('pr.publish_in', { net: NET_LABEL[k] }))}</span><span class="promo-mark" aria-hidden="true"></span></a>`;
  }).join('');
  m.body.innerHTML = `<div class="promo-result">
      ${status ? `<ul class="promo-status">${status}</ul>` : ''}
      ${share ? `<p class="muted">${esc(t('pr.manual_hint'))}</p><div class="promo-share">${share}</div>` : ''}
      <div class="modal-actions"><button class="btn" type="button" data-done>${esc(t('pr.done'))}</button></div>
    </div>`;
  $('#mdl-title', m.root).textContent = t('pr.result');
  m.body.querySelector('[data-done]').addEventListener('click', m.close);
  m.body.querySelectorAll('.promo-share-btn').forEach((a) => a.addEventListener('click', async (e) => {
    const net = a.dataset.net;
    const text = ctx.posts[net];
    if (net === 'instagram' || net === 'tiktok') {
      e.preventDefault();
      await copyText(text);
      // На телефоне — системное меню «Поделиться» с картинкой (там есть Instagram и TikTok)
      const file = ctx.blob && new File([ctx.blob], `zonart-${ctx.listing.id}.jpg`, { type: 'image/jpeg' });
      if (file && navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
        try { await navigator.share({ files: [file], text }); } catch { /* отменено */ }
      } else if (ctx.blob) {
        downloadBlob(ctx.blob, `zonart-${ctx.listing.id}-${ctx.lang}.jpg`);
      }
    } else {
      copyText(text); // ссылка откроется сама — это обычный переход по <a>
    }
    a.classList.add('is-done');
    toast(t('pr.copied'), 'ok', 2500);
  }));
}
