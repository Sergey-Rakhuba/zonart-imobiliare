import {
  boot, api, t, loc, esc, $, state, tabs, phoneField, phoneValid, showErrors, clearErrors, setFieldError, busy, toast, money, fmtDate,
  countryByCode, pwToggle, ICONS, onLangChange, SOCIAL_NETWORKS,
} from '../core.js';

const loaders = {
  profile: renderProfile,
  favorites: () => renderList('favorites', 'acc.empty_fav'),
  cart: renderCart,
  history: () => renderList('history', 'acc.empty_hist', 'viewed_at'),
  purchases: renderPurchases,
};

function row(l, { remove, dateField } = {}) {
  const img = l.cover_id ? `<img src="/api/photos/${l.cover_id}?size=thumb" alt="" loading="lazy">` : '<div class="ph"></div>';
  return `<div class="row-item">
    ${img}
    <div><a class="t" href="/listing.html?id=${l.id}">${esc(loc(l, 'title'))}</a>
      <div class="m">${esc(t(`deal.${l.deal}`))} · ${esc(l.district)} · ${esc(money(l.price, l.currency))}${dateField ? ` · ${esc(fmtDate(l[dateField]))}` : ''}</div></div>
    ${remove ? `<button class="btn btn--quiet btn--sm" type="button" data-remove="${l.id}">${esc(t('acc.remove'))}</button>` : '<span></span>'}
  </div>`;
}

async function renderList(kind, emptyKey, dateField) {
  const p = $(`#p-${kind}`);
  try {
    const { items } = await api('GET', `/api/account/${kind}`);
    p.innerHTML = items.length
      ? `<div class="row-list">${items.map((l) => row(l, { remove: kind === 'favorites', dateField })).join('')}</div>`
      : `<div class="empty">${esc(t(emptyKey))}<br><br><a class="btn btn--ghost btn--sm" href="/catalog.html">${esc(t('home.all'))}</a></div>`;
    p.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', async () => {
      await api('DELETE', `/api/account/${kind}/${b.dataset.remove}`);
      renderList(kind, emptyKey, dateField);
    }));
  } catch (err) {
    p.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

async function renderCart() {
  const p = $('#p-cart');
  const { items } = await api('GET', '/api/account/cart');
  if (!items.length) {
    p.innerHTML = `<div class="empty">${esc(t('acc.empty_cart'))}<br><br><a class="btn btn--ghost btn--sm" href="/catalog.html">${esc(t('home.all'))}</a></div>`;
    return;
  }
  const totals = {};
  items.forEach((l) => { totals[l.currency] = (totals[l.currency] || 0) + l.price; });
  p.innerHTML = `<div class="row-list">${items.map((l) => row(l, { remove: true })).join('')}</div>
    <div class="panel" style="margin-top:18px">
      <p><strong>${esc(t('acc.total'))}:</strong> ${Object.entries(totals).map(([c, v]) => esc(money(v, c))).join(' + ')}</p>
      <p class="muted small">${esc(t('acc.checkout_note'))}</p>
      <button class="btn" type="button" id="checkout">${esc(t('acc.checkout'))}</button>
    </div>`;
  p.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', async () => {
    await api('DELETE', `/api/account/cart/${b.dataset.remove}`);
    renderCart();
  }));
  $('#checkout').addEventListener('click', async (e) => {
    busy(e.currentTarget, true);
    try {
      await api('POST', '/api/account/cart/checkout', {});
      toast(t('acc.checkout_done'), 'ok');
      location.hash = 'purchases';
      location.reload();
    } catch (err) {
      toast(err.message, 'error');
      busy(e.currentTarget, false);
    }
  });
}

async function renderPurchases() {
  const p = $('#p-purchases');
  const { items } = await api('GET', '/api/account/purchases');
  p.innerHTML = items.length
    ? `<div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('logs.date'))}</th><th>${esc(t('ag.listing'))}</th><th>${esc(t('ag.price'))}</th><th>${esc(t('ag.status'))}</th></tr></thead>
      <tbody>${items.map((x) => `<tr><td>${esc(fmtDate(x.created_at))}</td><td>${x.listing_id ? `<a href="/listing.html?id=${x.listing_id}">${esc(x.title)}</a>` : esc(x.title)}</td>
      <td>${esc(money(x.price, x.currency))}</td><td>${esc(t(`status.${x.status}`))}</td></tr>`).join('')}</tbody></table></div>`
    : `<div class="empty">${esc(t('acc.empty_purch'))}</div>`;
}

const SOCIAL_PH = {
  facebook: 'facebook.com/…', instagram: '@…', tiktok: '@…', telegram: '@… / +373 …', whatsapp: '+373 …', viber: '+373 …',
};

/** Сохранённая ссылка → то, что агент привык видеть: номер телефона для мессенджеров, иначе ссылка. */
function socialInputValue(net, url) {
  if (!url) return '';
  if (net === 'whatsapp') return url.replace(/^https:\/\/wa\.me\//, '+');
  if (net === 'viber') return url.replace(/^viber:\/\/chat\?number=%2B/, '+');
  if (net === 'telegram') return url.replace(/^https:\/\/t\.me\/(?!\+)/, '@').replace(/^https:\/\/t\.me\//, '');
  return url;
}

function socialsFieldset(socials) {
  return `<fieldset class="socials-edit">
    <legend>${esc(t('f.socials'))}</legend>
    <p class="hint">${esc(t('f.socials_hint'))}</p>
    <div class="grid-2">${SOCIAL_NETWORKS.map(([k, label]) => `<div class="field">
      <label for="pf-soc-${k}"><span class="soc-label">${ICONS[k]}${esc(label)}</span></label>
      <input class="input" id="pf-soc-${k}" name="socials.${k}" value="${esc(socialInputValue(k, socials[k]))}" maxlength="300"
        placeholder="${esc(SOCIAL_PH[k])}" autocomplete="off" spellcheck="false"></div>`).join('')}</div>
  </fieldset>`;
}

/** Личный Telegram агента: бот присылает туда рекламные посты. */
async function renderTgLink(box, prefetched) {
  const s = prefetched || await api('GET', '/api/account/telegram');
  const head = `<h2>${esc(t('tg.my_title'))}</h2><p class="hint">${esc(t('tg.my_hint'))}</p>`;
  if (!s.configured) { box.innerHTML = `${head}<p class="muted">${esc(t('tg.off'))}</p>`; return; }
  if (s.linked) {
    box.innerHTML = `${head}<div class="tg-status"><span class="promo-ico soc--telegram">${ICONS.telegram}</span>
      <span>${esc(t('tg.connected'))}${s.username ? `: <strong>@${esc(s.username)}</strong>` : ''}</span>
      <button class="btn btn--quiet btn--sm" type="button" data-unlink>${esc(t('tg.unlink'))}</button></div>`;
    $('[data-unlink]', box).addEventListener('click', async (e) => {
      busy(e.currentTarget, true);
      try { await api('DELETE', '/api/account/telegram'); renderTgLink(box, { ...s, linked: false, username: '' }); } catch (err) { toast(err.message, 'error'); busy(e.currentTarget, false); }
    });
    return;
  }
  box.innerHTML = `${head}<div class="tg-inline"><a class="btn" data-link href="#" target="_blank" rel="noopener">${ICONS.telegram}${esc(t('tg.link'))}</a></div>
    <div data-step hidden><p class="hint">${esc(t('tg.link_step'))}</p>
    <button class="btn btn--ghost btn--sm" type="button" data-check>${esc(t('tg.check'))}</button></div>`;
  const link = $('[data-link]', box);
  let polling = null;
  const check = async (manual) => {
    try {
      const r = await api('POST', '/api/account/telegram/check');
      if (r.linked) { clearInterval(polling); toast(t('tg.connected'), 'ok'); renderTgLink(box, { ...s, linked: true, username: r.username }); return; }
      if (manual) toast(t('tg.not_yet'), 'info');
    } catch (err) {
      if (manual) toast(err.message, 'error');
    }
  };
  // Ссылку с кодом получаем заранее, чтобы клик открыл Telegram сразу (без блокировки всплывающих окон)
  try {
    const { url } = await api('POST', '/api/account/telegram/link');
    link.href = url;
  } catch (err) {
    box.insertAdjacentHTML('beforeend', `<p class="form-error">${esc(err.message)}</p>`);
    link.remove();
    return;
  }
  link.addEventListener('click', () => {
    $('[data-step]', box).hidden = false;
    clearInterval(polling);
    let n = 0;
    polling = setInterval(() => { n += 1; if (n > 20 || !box.isConnected) clearInterval(polling); else check(false); }, 4000);
  });
  $('[data-check]', box).addEventListener('click', async (e) => { busy(e.currentTarget, true); await check(true); busy(e.currentTarget, false); });
}

async function renderProfile() {
  const u = state.user;
  const p = $('#p-profile');
  const pwField = (name, label, auto) => `<div class="field"><label for="pf-${name}">${esc(label)}</label><div class="pw-wrap">
    <input class="input" id="pf-${name}" name="${name}" type="password" autocomplete="${auto}" maxlength="128">
    <button class="pw-toggle" type="button" aria-label="${esc(t('f.show_pw'))}">${ICONS.eye}</button></div></div>`;
  p.innerHTML = `<div class="text-page">
    <form class="panel" id="profile-form" novalidate>
      <h2>${esc(t('acc.profile'))}</h2>
      <div class="field"><label for="pf-name">${esc(t('f.full_name'))}<span class="req">*</span></label><input class="input" id="pf-name" name="full_name" value="${esc(u.full_name)}" maxlength="120"></div>
      <div class="field"><label>${esc(t('f.email'))}</label><input class="input" value="${esc(u.email)}" disabled></div>
      ${phoneField({ value: u.phone || '', country: u.phone_code ? countryByCode(u.phone_code) : 'MD' })}
      <div class="field"><label for="pf-social">${esc(t('f.social'))}</label><input class="input" id="pf-social" name="social" value="${esc(u.social)}" maxlength="200" placeholder="${esc(t('f.social_ph'))}"></div>
      ${u.role === 'agent' ? socialsFieldset(u.socials || {}) : ''}
      <button class="btn" type="submit">${esc(t('f.save'))}</button>
    </form>
    ${['agent', 'admin'].includes(u.role) ? '<section class="panel" id="tg-link"></section>' : ''}
    <form class="panel" id="pw-form" novalidate>
      <h2>${esc(t('acc.password'))}</h2>
      ${u.has_password ? pwField('current', t('acc.current_pw'), 'current-password') : ''}
      ${pwField('password', t('acc.new_pw'), 'new-password')}
      ${pwField('password_confirm', t('f.password_confirm'), 'new-password')}
      <p class="hint">${esc(t('f.pw_weak'))}</p>
      <button class="btn btn--ghost" type="submit">${esc(t('f.save'))}</button>
    </form></div>`;
  pwToggle(p);
  if ($('#tg-link')) renderTgLink($('#tg-link')).catch(() => {});
  const form = $('#profile-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const d = Object.fromEntries(new FormData(form).entries());
    if (!phoneValid(d.phone_country, d.phone)) return setFieldError(form, 'phone', t('f.phone_bad'));
    // Поля socials.* → объект socials (сервер вернёт ошибки с теми же именами полей)
    const soc = {};
    for (const k of Object.keys(d)) if (k.startsWith('socials.')) { soc[k.slice(8)] = d[k]; delete d[k]; }
    if (Object.keys(soc).length) d.socials = soc;
    const btn = form.querySelector('[type=submit]');
    busy(btn, true);
    try {
      await api('PATCH', '/api/account/profile', d);
      const me = await api('GET', '/api/auth/me');
      state.user = me.user;
      toast(t('f.saved'), 'ok');
    } catch (err) {
      showErrors(form, err);
    } finally {
      busy(btn, false);
    }
  });
  const pf = $('#pw-form');
  pf.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(pf);
    const d = Object.fromEntries(new FormData(pf).entries());
    if (d.password !== d.password_confirm) return setFieldError(pf, 'password_confirm', t('f.pw_mismatch'));
    const btn = pf.querySelector('[type=submit]');
    busy(btn, true);
    try {
      await api('POST', '/api/account/password', d);
      pf.reset();
      toast(t('f.saved'), 'ok');
    } catch (err) {
      showErrors(pf, err);
    } finally {
      busy(btn, false);
    }
  });
}

await boot({ requireRole: ['user', 'agent', 'admin', 'director'] });
let currentTab = 'profile';
tabs($('#acc-root'), { onChange: (id) => { currentTab = id; loaders[id]().catch((err) => toast(err.message, 'error')); } });
onLangChange(() => loaders[currentTab]());
