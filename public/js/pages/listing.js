import {
  boot, api, t, loc, esc, $, $$, ICONS, money, modal, toast, phoneField, phoneValid, showErrors, clearErrors, setFieldError,
  busy, state, onLangChange, qs, reveal, countryByCode, initials, socialLinks,
} from '../core.js';

const id = Number(qs().get('id'));
let item = null;
let photo = 0;

function spec(label, value) {
  return value === null || value === undefined || value === '' ? '' : `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
}

function render() {
  const root = $('#listing-root');
  if (!item) {
    root.innerHTML = `<p><a href="/catalog.html">${esc(t('lst.back'))}</a></p><div class="empty">${esc(t('lst.notfound'))}</div>`;
    return;
  }
  const title = loc(item, 'title');
  document.title = `${title} — ZONART IMOBILIARE`;
  const photos = item.photos || [];
  const area = item.area ? (item.type === 'land' ? `${item.area} m² (${Math.round(item.area / 100)} ari)` : `${item.area} m²`) : '';
  const floor = item.floor !== null && item.floor !== undefined ? `${item.floor}${item.floors_total ? ` / ${item.floors_total}` : ''}` : '';
  const buyKey = item.deal === 'rent' ? 'lst.rent' : 'lst.buy';
  const loggedIn = !!state.user;
  root.innerHTML = `
    <p><a href="/catalog.html?deal=${item.deal}">${esc(t('lst.back'))}</a></p>
    <div class="listing">
      <div>
        <div class="gallery reveal" id="gallery">
          ${photos.map((p, i) => `<img src="/api/photos/${p.id}" alt="${esc(title)} — ${i + 1}" class="${i === photo ? 'is-active' : ''}" ${i ? 'loading="lazy"' : ''}>`).join('')}
          ${photos.length > 1 ? `<button class="hero-arrow g-prev" type="button" aria-label="${esc(t('slider.prev'))}">${ICONS.prev}</button>
          <button class="hero-arrow g-next" type="button" aria-label="${esc(t('slider.next'))}">${ICONS.next}</button>
          <span class="badge g-count" id="g-count"></span>` : ''}
        </div>
        ${photos.length > 1 ? `<div class="thumbs" role="group">${photos.map((p, i) => `<button type="button" data-i="${i}" aria-label="${i + 1}" aria-current="${i === photo}"><img src="/api/photos/${p.id}?size=thumb" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
        <section class="section reveal">
          <h2>${esc(t('lst.description'))}</h2>
          <p class="desc">${esc(loc(item, 'description'))}</p>
        </section>
        <section class="section reveal">
          <h2>${esc(t('lst.details'))}</h2>
          <dl class="specs">
            ${spec(t('lst.deal'), t(`deal.${item.deal}`))}
            ${spec(t('lst.type'), t(`type.${item.type}`) + (item.is_new_build ? ` · ${t('card.new')}` : ''))}
            ${spec(t('lst.district'), item.district)}
            ${spec(t('lst.address'), item.address)}
            ${spec(t('lst.rooms'), item.rooms)}
            ${spec(t('lst.area'), area)}
            ${spec(t('lst.floor'), floor)}
          </dl>
        </section>
      </div>
      <aside class="listing-side">
        <div class="panel reveal">
          <div class="listing-price">${esc(money(item.price, item.currency))}${item.deal === 'rent' ? `<small class="muted" style="font-size:1rem"> ${esc(t('card.month'))}</small>` : ''}</div>
          <h1 style="font-size:1.7rem">${esc(title)}</h1>
          <p class="muted">${esc(item.district)}${item.address ? `, ${esc(item.address)}` : ''}</p>
          <div class="cta-stack">
            <button class="btn" type="button" data-lead="presentation">${esc(t('lst.presentation'))}</button>
            <button class="btn btn--ghost" type="button" data-lead="consultation">${esc(t('lst.consultation'))}</button>
            <button class="btn btn--ghost" type="button" data-lead="buy">${esc(t(buyKey))}</button>
          </div>
        </div>
        <div class="panel reveal" style="--d:100ms">
          <div class="agent-box">
            <div class="avatar" aria-hidden="true">${esc(initials(item.agent_name))}</div>
            <div><div class="muted small">${esc(t('lst.agent'))}</div><strong>${esc(item.agent_name || '')}</strong>
            ${item.agent_phone ? `<div><a href="tel:${esc(item.agent_phone_code + item.agent_phone)}">${esc(item.agent_phone_code)} ${esc(item.agent_phone)}</a></div>` : ''}
            ${socialLinks(item.agent_socials, item.agent_name || '', 'socials socials--sm')}
            ${item.agent_id ? `<a class="agent-link-all" href="/catalog.html?agent=${item.agent_id}">${esc(t('lst.agent_all'))}</a>` : ''}</div>
          </div>
          ${loggedIn ? `<div class="side-actions" style="margin-top:16px">
            <button class="btn btn--ghost btn--sm" type="button" id="fav-btn" aria-pressed="${!!item.is_favorite}">${ICONS.heart}<span>${esc(t(item.is_favorite ? 'lst.unfav' : 'lst.fav'))}</span></button>
            <button class="btn btn--ghost btn--sm" type="button" id="cart-btn" aria-pressed="${!!item.in_cart}">${ICONS.cart}<span>${esc(t(item.in_cart ? 'lst.uncart' : 'lst.cart'))}</span></button>
          </div>` : ''}
        </div>
      </aside>
    </div>`;
  bind();
  showPhoto(photo);
  reveal(root);
}

function showPhoto(i) {
  const imgs = $$('#gallery img');
  if (!imgs.length) return;
  photo = (i + imgs.length) % imgs.length;
  imgs.forEach((im, k) => im.classList.toggle('is-active', k === photo));
  $$('.thumbs button').forEach((b, k) => b.setAttribute('aria-current', String(k === photo)));
  const c = $('#g-count');
  if (c) c.textContent = `${photo + 1} ${t('lst.of')} ${imgs.length}`;
}

function bind() {
  $('.g-prev')?.addEventListener('click', () => showPhoto(photo - 1));
  $('.g-next')?.addEventListener('click', () => showPhoto(photo + 1));
  $('.thumbs')?.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) showPhoto(Number(b.dataset.i)); });
  const g = $('#gallery');
  let x0 = null;
  g?.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  g?.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) showPhoto(photo + (dx < 0 ? 1 : -1)); x0 = null; });
  $$('[data-lead]').forEach((b) => b.addEventListener('click', () => leadForm(b.dataset.lead)));
  $('#fav-btn')?.addEventListener('click', () => toggle('favorites', 'is_favorite'));
  $('#cart-btn')?.addEventListener('click', () => toggle('cart', 'in_cart'));
}

async function toggle(kind, flag) {
  try {
    if (item[flag]) await api('DELETE', `/api/account/${kind}/${item.id}`);
    else await api('POST', `/api/account/${kind}`, { listing_id: item.id });
    item[flag] = !item[flag];
    render();
    toast(t(f(kind, item[flag])), 'ok', 2200);
  } catch (err) {
    toast(err.message, 'error');
  }
}
const f = (kind, on) => (kind === 'favorites' ? (on ? 'lst.fav' : 'lst.unfav') : (on ? 'lst.cart' : 'lst.uncart'));

function leadForm(kind) {
  const u = state.user;
  const form = document.createElement('form');
  form.noValidate = true;
  form.innerHTML = `
    <p class="muted">${esc(t('lead.intro'))}</p>
    <div class="field"><label for="ld-name">${esc(t('lead.name'))}<span class="req">*</span></label>
      <input class="input" id="ld-name" name="name" autocomplete="name" required maxlength="100" value="${esc(u?.full_name || '')}"></div>
    ${phoneField({ value: u?.phone || '', country: u?.phone_code ? countryByCode(u.phone_code) : 'MD' })}
    <div class="field"><label for="ld-msg">${esc(t('lead.message'))}</label><textarea class="textarea" id="ld-msg" name="message" maxlength="1000"></textarea></div>
    <div class="modal-actions"><button class="btn btn--block" type="submit">${esc(t('lead.send'))}</button></div>`;
  const m = modal({ title: `${t(`lead.title.${kind}`)}`, body: form });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const d = Object.fromEntries(new FormData(form).entries());
    let bad = false;
    if (d.name.trim().length < 2) { setFieldError(form, 'name', t('f.required')); bad = true; }
    if (!d.phone.trim()) { setFieldError(form, 'phone', t('f.required')); bad = true; } else if (!phoneValid(d.phone_country, d.phone)) { setFieldError(form, 'phone', t('f.phone_bad')); bad = true; }
    if (bad) return;
    const btn = form.querySelector('[type=submit]');
    busy(btn, true);
    try {
      await api('POST', '/api/leads', { ...d, kind, listing_id: item.id });
      form.innerHTML = `<div class="form-ok" role="status">${esc(t('lead.sent'))}</div><div class="modal-actions"><button class="btn" type="button" data-ok>${esc(t('f.close'))}</button></div>`;
      form.querySelector('[data-ok]').addEventListener('click', m.close);
    } catch (err) {
      showErrors(form, err);
    } finally {
      busy(btn, false);
    }
  });
}

await boot();
try {
  item = id ? await api('GET', `/api/listings/${id}`) : null;
} catch {
  item = null;
}
render();
onLangChange(render);
