import { DICT } from './i18n.js';
import { COUNTRIES, DEFAULT_COUNTRY } from './countries.js';

// ======================= Состояние =======================
export const state = {
  lang: document.documentElement.lang || 'ro',
  user: null,
  pending: null,
  config: { googleClientId: null, ownerLogo: null },
  texts: {},
};

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ======================= Перевод =======================
export function t(key, vars) {
  let s = DICT[state.lang]?.[key] ?? DICT.ro[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
  return s;
}

/** Текст, редактируемый в админке: site_texts[key][lang]. */
export function siteText(key, fallback = '') {
  const v = state.texts[key];
  return (v && (v[state.lang] || v.ro)) || fallback;
}

/** Поле объекта на текущем языке: obj.title_ru и т.п. */
export function loc(obj, field) {
  return obj?.[`${field}_${state.lang}`] || obj?.[`${field}_ro`] || '';
}

export function applyI18n(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-attr]').forEach((el) => {
    el.dataset.i18nAttr.split(',').forEach((pair) => {
      const [attr, key] = pair.split(':');
      el.setAttribute(attr.trim(), t(key.trim()));
    });
  });
}

const langListeners = new Set();
export function onLangChange(fn) { langListeners.add(fn); }

export function setLang(lang) {
  if (!['ro', 'ru', 'en'].includes(lang) || lang === state.lang) return;
  state.lang = lang;
  store.set('zonart.lang', lang);
  document.documentElement.lang = lang;
  document.cookie = `lang=${lang}; path=/; max-age=31536000; samesite=lax`;
  renderChrome();
  applyI18n();
  document.querySelector('meta[name="description"]')?.setAttribute('content', t('meta.desc'));
  if (document.body.dataset.page === 'home') document.title = `ZONART IMOBILIARE — ${t('brand.tagline')}`;
  langListeners.forEach((fn) => fn(lang));
  if (state.user) api('PATCH', '/api/account/profile', { lang }).catch(() => {});
}

export function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  store.set('zonart.theme', theme);
}

// ======================= Утилиты =======================
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function html(strings, ...vals) {
  return strings.reduce((acc, s, i) => acc + s + (i < vals.length ? (vals[i]?.__raw ?? esc(vals[i])) : ''), '');
}
export const raw = (s) => ({ __raw: String(s ?? '') });

const LOCALE = { ro: 'ro-RO', ru: 'ru-RU', en: 'en-GB' };
export function money(n, currency = 'EUR') {
  if (n === null || n === undefined) return '';
  try {
    return new Intl.NumberFormat(LOCALE[state.lang], { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
  } catch {
    return `${n} ${currency}`;
  }
}
export function fmtDate(d, opts = { dateStyle: 'medium', timeStyle: 'short' }) {
  if (!d) return '';
  return new Intl.DateTimeFormat(LOCALE[state.lang], opts).format(new Date(d));
}
export const locale = () => LOCALE[state.lang];

export function qs() { return new URLSearchParams(location.search); }

/** Безопасный мини-рендер текстов из админки: ## заголовки, - списки, абзацы. HTML экранируется. */
export function renderRich(text) {
  const blocks = String(text || '').split(/\n{2,}/);
  return blocks.map((b) => {
    const lines = b.split('\n');
    if (lines.every((l) => /^\s*-\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${esc(l.replace(/^\s*-\s+/, ''))}</li>`).join('')}</ul>`;
    if (/^##\s+/.test(b)) return `<h2>${esc(b.replace(/^##\s+/, ''))}</h2>`;
    return `<p>${esc(b).replace(/\n/g, '<br>')}</p>`;
  }).join('');
}

// ======================= API =======================
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || t('err.generic'));
    this.status = status;
    this.code = body?.error;
    this.fields = body?.fields || {};
  }
}

function csrfToken() {
  const m = document.cookie.match(/(?:^|;\s*)zcsrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

export async function api(method, url, body, { form } = {}) {
  const headers = { 'X-Lang': state.lang, Accept: 'application/json' };
  if (method !== 'GET') headers['X-CSRF-Token'] = csrfToken();
  let payload;
  if (form) payload = body;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  let res;
  try {
    res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, { message: t('err.network') });
  }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json().catch(() => ({})) : null;
  if (!res.ok) {
    // Первый запрос мог прийти без CSRF-cookie: сервер её выставил — повторяем один раз.
    if (res.status === 403 && data?.error === 'csrf' && !api._retried) {
      api._retried = true;
      try { return await api(method, url, body, { form }); } finally { api._retried = false; }
    }
    throw new ApiError(res.status, data);
  }
  return data;
}

// ======================= Уведомления и окна =======================
export function toast(message, type = 'info', ms = 4200) {
  let box = $('.toasts');
  if (!box) {
    box = document.createElement('div');
    box.className = 'toasts';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    document.body.appendChild(box);
  }
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => { el.classList.add('is-leaving'); setTimeout(() => el.remove(), 400); }, ms);
}

export function modal({ title, body, wide = false, onClose } = {}) {
  const root = document.createElement('div');
  root.className = 'modal-root';
  const lastFocus = document.activeElement;
  root.innerHTML = `<div class="modal-backdrop"></div>
    <div class="modal${wide ? ' modal--wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="mdl-title">
      <button class="icon-btn modal-close" type="button" aria-label="${esc(t('f.close'))}">${ICONS.close}</button>
      <h2 id="mdl-title">${esc(title || '')}</h2>
      <div class="modal-body"></div>
    </div>`;
  const bodyEl = $('.modal-body', root);
  if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);
  document.body.appendChild(root);
  document.body.style.overflow = 'hidden';
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    root.classList.add('is-closing');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => { root.remove(); if (!$('.modal-root')) document.body.style.overflow = ''; lastFocus?.focus?.(); onClose?.(); }, reducedMotion() ? 0 : 180);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'Tab') { // удерживаем фокус внутри окна
      const f = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', root).filter((x) => !x.disabled && x.offsetParent);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  };
  document.addEventListener('keydown', onKey);
  $('.modal-close', root).addEventListener('click', close);
  $('.modal-backdrop', root).addEventListener('click', close);
  // Фокус в первое поле — только если пользователь ещё сам не перешёл внутрь окна
  const focusFirst = () => { if (!root.querySelector('.modal').contains(document.activeElement)) ($('input, select, textarea', bodyEl) || $('.modal-close', root)).focus(); };
  focusFirst();
  setTimeout(focusFirst, 30);
  return { root, body: bodyEl, close };
}

export function confirmDialog(text, { yes, note } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const m = modal({
      title: text,
      body: `${note ? `<p class="muted">${esc(note)}</p>` : ''}<div class="modal-actions"><button class="btn btn--ghost" data-no type="button">${esc(t('f.cancel'))}</button><button class="btn btn--danger" data-yes type="button">${esc(yes || t('ag.delete'))}</button></div>`,
      onClose: () => { if (!answered) resolve(false); },
    });
    $('[data-yes]', m.body).onclick = () => { answered = true; resolve(true); m.close(); };
    $('[data-no]', m.body).onclick = () => m.close();
  });
}

// ======================= Формы =======================
export function clearErrors(form) {
  $$('.field.has-error', form).forEach((f) => f.classList.remove('has-error'));
  $$('.field-error', form).forEach((e) => { e.textContent = ''; });
  const fe = $('.form-error', form);
  if (fe) fe.hidden = true;
}

export function setFieldError(form, name, message) {
  const input = form.querySelector(`[name="${name}"]`);
  const field = input?.closest('.field') || form.querySelector(`[data-field="${name}"]`);
  if (!field) return false;
  field.classList.add('has-error');
  let err = $('.field-error', field);
  if (!err) { err = document.createElement('div'); err.className = 'field-error'; field.appendChild(err); }
  err.textContent = message;
  input?.setAttribute('aria-invalid', 'true');
  return true;
}

export function showErrors(form, err) {
  clearErrors(form);
  let shown = false;
  for (const [k, v] of Object.entries(err.fields || {})) shown = setFieldError(form, k, v) || shown;
  if (!shown || !Object.keys(err.fields || {}).length) {
    let fe = $('.form-error', form);
    if (!fe) { fe = document.createElement('div'); fe.className = 'form-error'; fe.setAttribute('role', 'alert'); form.prepend(fe); }
    fe.textContent = err.message;
    fe.hidden = false;
  }
  const first = $('.field.has-error input, .field.has-error select, .field.has-error textarea', form);
  first?.focus();
}

export function busy(btn, on) {
  if (!btn) return;
  btn.classList.toggle('is-busy', on);
  btn.disabled = on;
}

export function formData(form) {
  const out = {};
  new FormData(form).forEach((v, k) => { out[k] = typeof v === 'string' ? v : v; });
  $$('input[type=checkbox]', form).forEach((c) => { if (c.name) out[c.name] = c.checked; });
  return out;
}

/** Поле телефона: страна (флаг + код) + номер. По умолчанию Молдова +373. */
export function phoneField({ name = 'phone', countryName = 'phone_country', country = DEFAULT_COUNTRY, value = '', required = true, label } = {}) {
  const idx = { ro: 3, ru: 4, en: 5 }[state.lang];
  const opts = COUNTRIES.map((c) => `<option value="${c[0]}"${c[0] === country ? ' selected' : ''}>${c[2]} ${esc(c[idx])} ${c[1]}</option>`).join('');
  const id = `ph-${Math.random().toString(36).slice(2, 8)}`;
  return `<div class="field" data-field="${name}">
    <label for="${id}">${esc(label || t('f.phone'))}${required ? '<span class="req" aria-hidden="true">*</span>' : ''}</label>
    <div class="phone-field">
      <select class="select" name="${countryName}" aria-label="${esc(t('f.country'))}">${opts}</select>
      <input class="input" id="${id}" name="${name}" type="tel" inputmode="tel" autocomplete="tel-national" value="${esc(value)}" ${required ? 'required' : ''} placeholder="69 123 456">
    </div>
    <div class="field-error" data-for="${countryName}"></div>
  </div>`;
}

export function phoneValid(iso, raw) {
  const c = COUNTRIES.find((x) => x[0] === iso);
  if (!c) return false;
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === c[7] + 1 && d.startsWith('0')) d = d.slice(1);
  return d.length >= c[6] && d.length <= c[7];
}

export function countryByCode(code) {
  return COUNTRIES.find((c) => c[1] === code)?.[0] || DEFAULT_COUNTRY;
}

export function pwToggle(root) {
  $$('.pw-toggle', root).forEach((b) => {
    b.addEventListener('click', () => {
      const inp = b.parentElement.querySelector('input');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      b.setAttribute('aria-pressed', String(show));
    });
  });
}

// ======================= Иконки =======================
export const ICONS = {
  megaphone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="M3 10v4h3l7 4V6L6 10H3z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  prev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 5l7 7-7 7"/></svg>',
  moon: '<svg class="i-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
  sun: '<svg class="i-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  burger: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M4 12h16M4 17h10"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.4-3.6 4.2-5.4 7.5-5.4s6.1 1.8 7.5 5.4"/></svg>',
  eye: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  apartment: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2"/></svg>',
  house: '<svg viewBox="0 0 24 24"><path d="M3 11l9-7 9 7M5 9.5V20h14V9.5M10 20v-5h4v5"/></svg>',
  commercial: '<svg viewBox="0 0 24 24"><path d="M3 9l2-5h14l2 5M4 9v11h16V9M3 9h18M9 20v-6h6v6"/></svg>',
  land: '<svg viewBox="0 0 24 24"><path d="M3 19l5-7 4 5 3-4 6 6zM15 7a2 2 0 1 0 0-.01"/></svg>',
  heart: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 20s-7-4.4-9-9a4.8 4.8 0 0 1 9-3 4.8 4.8 0 0 1 9 3c-2 4.6-9 9-9 9z"/></svg>',
  phone: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M5 3.5h3.2l1.6 4.3-2.2 1.4a11 11 0 0 0 7.2 7.2l1.4-2.2 4.3 1.6V19a1.6 1.6 0 0 1-1.7 1.6A16.6 16.6 0 0 1 3.4 5.2 1.6 1.6 0 0 1 5 3.5Z"/></svg>',
  cart: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 4h2l2.4 11h11L21 7H6.2"/><circle cx="9" cy="19.5" r="1.4"/><circle cx="17" cy="19.5" r="1.4"/></svg>',
  // Соцсети и мессенджеры — одноцветные знаки (currentColor), в стиле остальных иконок
  facebook: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M13.6 21v-7.3h2.5l.4-3h-2.9V8.9c0-.8.3-1.4 1.5-1.4h1.5V4.8c-.3 0-1.2-.1-2.2-.1-2.2 0-3.7 1.3-3.7 3.8v2.2H8.2v3h2.5V21h2.9Z"/></svg>',
  instagram: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r="1" fill="currentColor" stroke="none"/></svg>',
  tiktok: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M14.3 3h2.9c.3 2.1 1.6 3.5 3.6 3.7v3c-1.4 0-2.6-.4-3.6-1.1v6.1a5.4 5.4 0 1 1-5.4-5.4l.8.1v3.1a2.4 2.4 0 1 0 1.7 2.3V3Z"/></svg>',
  telegram: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M21 4 3 11.2l5.6 2L18 7.5l-7.3 7.2.2 5.3 3-3.4 4.4 3.2L21 4Z"/></svg>',
  whatsapp: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 20.5l1.3-3.9A8.5 8.5 0 1 1 8.2 19.4L4 20.5Z"/><path d="M9.3 8.4c.2-.4.4-.5.8-.5h.4c.2 0 .4.1.5.4l.6 1.5c.1.2 0 .5-.1.7l-.5.5c.6 1.1 1.4 2 2.5 2.5l.5-.5c.2-.2.5-.2.7-.1l1.5.6c.3.1.4.3.4.5v.4c0 .4-.1.6-.5.8-.6.4-1.3.5-2 .3-2.3-.7-4.2-2.6-4.9-4.9-.2-.7-.1-1.4.3-2Z" fill="currentColor" stroke="none"/></svg>',
  viber: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c4.7 0 8 1.7 8 7.2 0 5.2-3 7-8 7h-1.1L7.8 20v-3.1C5 16 4 13.9 4 10.2 4 4.7 7.3 3 12 3Z"/><path d="M9.6 7.8c.2-.3.4-.4.7-.4h.3c.2 0 .3.1.4.3l.5 1.3c.1.2 0 .4-.1.6l-.4.4c.5 1 1.2 1.7 2.2 2.2l.4-.4c.2-.2.4-.2.6-.1l1.3.5c.2.1.3.2.3.4v.3c0 .3-.1.5-.4.7-.5.3-1.1.4-1.7.2-2-.6-3.6-2.2-4.2-4.2-.2-.6-.1-1.2.1-1.8Z" fill="currentColor" stroke="none"/><path d="M13.4 5.9a4 4 0 0 1 3.4 3.4"/></svg>',
};

// ======================= Соцсети агента =======================
export const SOCIAL_NETWORKS = [
  ['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok'],
  ['telegram', 'Telegram'], ['whatsapp', 'WhatsApp'], ['viber', 'Viber'],
];

/** Иконки-ссылки на соцсети агента. Ссылки уже проверены сервером; здесь — повторная проверка схемы. */
export function socialLinks(socials, name, cls = 'socials') {
  const items = SOCIAL_NETWORKS.filter(([k]) => {
    const u = socials?.[k];
    return typeof u === 'string' && (u.startsWith('https://') || u.startsWith('viber://chat?number='));
  });
  if (!items.length) return '';
  return `<ul class="${cls}">${items.map(([k, label]) => {
    const u = socials[k];
    const ext = u.startsWith('https://') ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<li><a class="soc soc--${k}" href="${esc(u)}"${ext} aria-label="${esc(label)}: ${esc(name)}" title="${esc(label)}">${ICONS[k]}</a></li>`;
  }).join('')}</ul>`;
}

// ======================= Шапка, меню, подвал =======================
const TYPES = ['apartment', 'house', 'commercial', 'land'];

function navHtml() {
  const path = location.pathname;
  const q = qs();
  const cur = (cond) => (cond ? ' aria-current="page"' : '');
  const flyout = (deal) => `<div class="flyout" id="fly-${deal}" role="menu">
      ${TYPES.map((tp) => `<a role="menuitem" href="/catalog.html?deal=${deal}&type=${tp}">${ICONS[tp]}<span>${esc(t(`types.${tp}`))}</span></a>`).join('')}
      <a role="menuitem" class="flyout-all" href="/catalog.html?deal=${deal}">${esc(t('nav.all'))}</a>
    </div>`;
  const deal = (d) => `<li class="nav-item has-flyout" data-deal="${d}">
      <button class="nav-link" type="button" aria-expanded="false" aria-controls="fly-${d}"${cur(path === '/catalog.html' && q.get('deal') === d)}>
        <span>${esc(t(`nav.${d}`))}</span><i class="nav-chev" aria-hidden="true"></i></button>
      ${flyout(d)}</li>`;
  const link = (href, key, active) => `<li class="nav-item"><a class="nav-link" href="${href}"${cur(active)}>${esc(t(key))}</a></li>`;
  const p = q.get('p');
  return `<nav aria-label="${esc(t('nav.menu'))}"><ul class="nav-list">
      ${deal('sale')}${deal('rent')}
      ${link('/catalog.html?new=1', 'nav.new', path === '/catalog.html' && q.get('new') === '1')}
      ${link('/map.html', 'nav.map', path === '/map.html')}
    </ul>
    <div class="nav-sep" aria-hidden="true"></div>
    <ul class="nav-list">
      ${link('/page.html?p=services', 'nav.services', p === 'services')}
      ${link('/page.html?p=mortgage', 'nav.mortgage', p === 'mortgage')}
      ${link('/page.html?p=about', 'nav.about', p === 'about')}
      ${link('/agents.html', 'nav.agents', path === '/agents.html' || (path === '/catalog.html' && q.has('agent')))}
      ${link('/page.html?p=blog', 'nav.blog', p === 'blog')}
      ${link('/contacts.html', 'nav.contacts', path === '/contacts.html')}
    </ul></nav>
    <div class="nav-foot">
      <a href="tel:${esc(siteText('contact_phone', '').replace(/\s/g, ''))}">${esc(siteText('contact_phone', ''))}</a><br>
      <span>${esc(siteText('contact_hours', ''))}</span>
    </div>`;
}

function userMenuHtml() {
  const u = state.user;
  if (!u) {
    return `<a class="btn btn--sm btn--ghost hdr-login" href="/login.html?next=${encodeURIComponent(location.pathname + location.search)}">
      ${ICONS.user.replace('<svg', '<svg width="18" height="18"')}<span class="hdr-login-text">${esc(t('hdr.login'))}</span></a>`;
  }
  const links = [`<a href="/account.html">${esc(t('hdr.account'))}</a>`];
  if (['agent', 'admin'].includes(u.role)) links.push(`<a href="/agent.html">${esc(t('hdr.agent'))}</a>`);
  if (u.role === 'admin') links.push(`<a href="/admin.html">${esc(t('hdr.admin'))}</a>`);
  if (['admin', 'director'].includes(u.role)) links.push(`<a href="/logs.html">${esc(t('hdr.logs'))}</a>`);
  return `<div class="user-menu">
      <button class="icon-btn" type="button" aria-haspopup="true" aria-expanded="false" aria-label="${esc(u.full_name)}">${ICONS.user}</button>
      <div class="dropdown">
        <div class="who"><strong>${esc(u.full_name)}</strong><span>${esc(t(`role.${u.role}`))} · ${esc(u.email)}</span></div>
        ${links.join('')}
        <button type="button" data-logout>${esc(t('hdr.logout'))}</button>
      </div></div>`;
}

function logoHtml(variant = 'compact') {
  if (state.config.ownerLogo && variant !== 'full') return `<img class="owner-logo" src="${esc(state.config.ownerLogo)}" alt="ZONART IMOBILIARE">`;
  return window.zonartLogo(variant);
}

export function renderChrome() {
  const header = $('#site-header');
  if (header) {
    header.className = 'site-header';
    header.innerHTML = `
      <button class="icon-btn burger" type="button" aria-label="${esc(t('nav.menu'))}" aria-expanded="false" aria-controls="site-nav">${ICONS.burger}</button>
      <a class="brand" href="/" aria-label="ZONART IMOBILIARE">${logoHtml()}</a>
      <span class="spacer"></span>
      <div class="hdr-lang"><div class="seg" role="group" aria-label="${esc(t('hdr.lang'))}">
        ${['ro', 'ru', 'en'].map((l) => `<button type="button" data-lang="${l}" aria-pressed="${l === state.lang}">${{ ro: 'RO', ru: 'РУС', en: 'EN' }[l]}</button>`).join('')}
      </div></div>
      <button class="icon-btn theme-toggle" type="button" aria-label="${esc(t('hdr.theme'))}">${ICONS.moon}${ICONS.sun}</button>
      ${userMenuHtml()}`;
  }
  const nav = $('#site-nav');
  if (nav) {
    nav.className = 'site-nav';
    nav.innerHTML = navHtml();
  }
  const foot = $('#site-footer');
  if (foot) {
    foot.className = 'site-footer';
    foot.innerHTML = `<div>${window.zonartLogo('compact')}</div>
      <div>${esc(siteText('contact_address'))} · <a href="mailto:${esc(siteText('contact_email'))}">${esc(siteText('contact_email'))}</a></div>
      <div>© ${new Date().getFullYear()} ZONART IMOBILIARE. ${esc(t('foot.rights'))}</div>`;
  }
}

function bindChrome() {
  document.addEventListener('click', async (e) => {
    const langBtn = e.target.closest('[data-lang]');
    if (langBtn) { setLang(langBtn.dataset.lang); return; }
    if (e.target.closest('.theme-toggle')) {
      setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
      return;
    }
    if (e.target.closest('.burger')) {
      const open = !document.body.classList.contains('nav-open');
      document.body.classList.toggle('nav-open', open);
      $('.burger')?.setAttribute('aria-expanded', String(open));
      return;
    }
    if (e.target.closest('.nav-backdrop')) { closeNav(); return; }
    const dealBtn = e.target.closest('.nav-item.has-flyout > .nav-link');
    if (dealBtn) {
      const item = dealBtn.parentElement;
      const open = !item.classList.contains('is-open');
      $$('.nav-item.is-open').forEach((x) => { x.classList.remove('is-open'); $('.nav-link', x).setAttribute('aria-expanded', 'false'); });
      item.classList.toggle('is-open', open);
      dealBtn.setAttribute('aria-expanded', String(open));
      return;
    }
    if (!e.target.closest('.nav-item.has-flyout')) {
      $$('.nav-item.is-open').forEach((x) => { x.classList.remove('is-open'); $('.nav-link', x)?.setAttribute('aria-expanded', 'false'); });
    }
    const um = e.target.closest('.user-menu > .icon-btn');
    if (um) {
      const menu = um.parentElement;
      const open = !menu.classList.contains('is-open');
      menu.classList.toggle('is-open', open);
      um.setAttribute('aria-expanded', String(open));
      return;
    }
    if (!e.target.closest('.user-menu')) $$('.user-menu.is-open').forEach((m) => m.classList.remove('is-open'));
    if (e.target.closest('[data-logout]')) {
      try { await api('POST', '/api/auth/logout'); } catch { /* ignore */ }
      location.href = '/';
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeNav();
      $$('.nav-item.is-open').forEach((x) => x.classList.remove('is-open'));
      $$('.user-menu.is-open').forEach((m) => m.classList.remove('is-open'));
    }
  });
  // Плавный уход со страницы там, где нет View Transitions API
  if (!('startViewTransition' in document)) {
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[href]');
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || a.target || a.hasAttribute('download')) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname.startsWith('/api/') || (url.pathname === location.pathname && url.hash)) return;
      if (reducedMotion()) return;
      e.preventDefault();
      document.documentElement.classList.add('is-leaving');
      setTimeout(() => { location.href = url.href; }, 190);
    });
    window.addEventListener('pageshow', () => document.documentElement.classList.remove('is-leaving'));
  }
}

function closeNav() {
  document.body.classList.remove('nav-open');
  $('.burger')?.setAttribute('aria-expanded', 'false');
}

// ======================= Появление при прокрутке =======================
let io;
export function reveal(root = document) {
  const els = $$('.reveal:not(.is-in)', root);
  if (reducedMotion() || !('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('is-in')); return; }
  io ||= new IntersectionObserver((entries) => {
    entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); } });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
  els.forEach((e) => io.observe(e));
}

// ======================= Вкладки с плавным индикатором =======================
export function tabs(container, { onChange, initial, hash = true } = {}) {
  const list = $('.tabs', container);
  const btns = $$('[role=tab]', list);
  let ink = $('.tab-ink', list);
  if (!ink) { ink = document.createElement('span'); ink.className = 'tab-ink'; list.appendChild(ink); }
  const select = (id, focus) => {
    btns.forEach((b) => {
      const on = b.dataset.tab === id;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      const panel = $(`#${b.getAttribute('aria-controls')}`);
      if (panel) panel.hidden = !on;
      if (on) {
        ink.style.left = `${b.offsetLeft}px`;
        ink.style.width = `${b.offsetWidth}px`;
        if (focus) b.focus();
      }
    });
    if (hash && history.replaceState) history.replaceState(null, '', `#${id}`);
    onChange?.(id);
  };
  btns.forEach((b, i) => {
    b.addEventListener('click', () => select(b.dataset.tab));
    b.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const n = btns[(i + (e.key === 'ArrowRight' ? 1 : btns.length - 1)) % btns.length];
        select(n.dataset.tab, true);
      }
    });
  });
  const start = btns.find((b) => b.dataset.tab === ((hash && location.hash.slice(1)) || initial)) || btns[0];
  requestAnimationFrame(() => select(start.dataset.tab));
  window.addEventListener('resize', () => { const cur = btns.find((b) => b.getAttribute('aria-selected') === 'true'); if (cur) { ink.style.left = `${cur.offsetLeft}px`; ink.style.width = `${cur.offsetWidth}px`; } });
  return { select };
}

// ======================= Карточка объекта =======================
/** Монограмма агента: первые буквы двух первых слов имени. */
export function initials(name) {
  return String(name || 'Z').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || 'Z';
}

export function cardHtml(l, { delay = 0 } = {}) {
  const img = l.cover_id
    ? `<img src="/api/photos/${l.cover_id}?size=thumb" alt="" loading="lazy" width="640" height="480">`
    : '<div class="ph" aria-hidden="true"></div>';
  const price = money(l.price, l.currency);
  const badges = [`<span class="badge">${esc(t(`deal.${l.deal}`))}</span>`];
  if (l.is_new_build) badges.push(`<span class="badge badge--gold">${esc(t('card.new'))}</span>`);
  const meta = [esc(t(`type.${l.type}`)), esc(l.district)];
  if (l.rooms) meta.push(`${l.rooms} ${esc(t('card.rooms'))}`);
  if (l.area) meta.push(`${l.type === 'land' ? Math.round(l.area / 100) + ' ari' : Math.round(l.area) + ' m²'}`);
  return `<a class="card reveal" style="--d:${delay}ms" href="/listing.html?id=${l.id}">
    <div class="card-media">${img}<div class="card-badges">${badges.join('')}</div></div>
    <div class="card-body">
      <div class="card-price">${esc(price)}${l.deal === 'rent' ? `<small> ${esc(t('card.month'))}</small>` : ''}</div>
      <div class="card-title">${esc(loc(l, 'title'))}</div>
      <div class="card-meta">${meta.map((m) => `<span>${m}</span>`).join('')}</div>
    </div></a>`;
}

// ======================= Запуск страницы =======================
export async function boot({ requireRole } = {}) {
  const tasks = [
    api('GET', '/api/auth/me').then((r) => { state.user = r.user; state.pending = r.pending; }).catch(() => {}),
    api('GET', '/api/config').then((c) => { state.config = c; }).catch(() => {}),
    api('GET', '/api/texts').then((x) => { state.texts = x || {}; }).catch(() => {}),
  ];
  // Меню рисуем сразу, данные пользователя подставим после ответа сервера
  if (!$('.nav-backdrop')) {
    const bd = document.createElement('div');
    bd.className = 'nav-backdrop';
    document.body.appendChild(bd);
  }
  renderChrome();
  applyI18n();
  bindChrome();
  await Promise.all(tasks);
  if (state.user?.lang && !store.get('zonart.lang') && state.user.lang !== state.lang) setLang(state.user.lang);
  renderChrome();
  applyI18n();
  reveal();
  if (requireRole && (!state.user || !requireRole.includes(state.user.role))) {
    location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search)}`;
    throw new Error('redirect');
  }
  return state;
}
