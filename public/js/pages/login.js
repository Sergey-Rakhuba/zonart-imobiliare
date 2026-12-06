import {
  boot, api, t, esc, $, $$, state, phoneField, phoneValid, showErrors, clearErrors, setFieldError, busy, tabs, pwToggle, ICONS, onLangChange, qs, toast,
} from '../core.js';

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
// next=/ (вход с главной) — ведём в кабинет; иначе возвращаем туда, откуда пришли
const nextUrl = (() => { const n = qs().get('next') || ''; return /^\/(?!\/)/.test(n) && n !== '/' && !n.startsWith('/login') ? n : null; })();

function destFor(role) {
  if (nextUrl) return nextUrl;
  return { agent: '/agent.html', admin: '/admin.html', director: '/logs.html' }[role] || '/account.html';
}

const pw = (name, label, auto) => `<div class="field"><label for="${name}">${esc(label)}<span class="req">*</span></label>
  <div class="pw-wrap"><input class="input" id="${name}" name="${name}" type="password" autocomplete="${auto}" required maxlength="128">
  <button class="pw-toggle" type="button" aria-label="${esc(t('f.show_pw'))}" aria-pressed="false">${ICONS.eye}</button></div></div>`;

function googleBlock() {
  if (!state.config.googleClientId) return '';
  return `<div class="google-box"><div id="g-btn"></div></div><div class="divider">${esc(t('auth.or'))}</div>`;
}

function render() {
  const root = $('#auth-root');
  if (state.pending) return state.pending.need === 'password' ? renderSetPassword(root) : renderComplete(root);
  root.innerHTML = `
    <div class="auth">
      <div class="auth-art" aria-hidden="true">${window.zonartLogo('full')}
        <svg class="auth-arc" viewBox="0 0 1000 200" preserveAspectRatio="none"><path d="M-20 200 Q 500 0 1020 200"/></svg></div>
      <div class="auth-form">
        <div class="tabs" role="tablist">
          <button class="tab" role="tab" data-tab="login" aria-controls="p-login">${esc(t('auth.login'))}</button>
          <button class="tab" role="tab" data-tab="register" aria-controls="p-register">${esc(t('auth.register'))}</button>
        </div>
        <div class="auth-panels">
          <section class="tab-panel" role="tabpanel" id="p-login" hidden>
            ${googleBlock()}
            <form id="login-form" novalidate>
              <div class="field"><label for="li-email">${esc(t('f.email'))}<span class="req">*</span></label>
                <input class="input" id="li-email" name="email" type="email" autocomplete="email" required maxlength="254"></div>
              ${pw('password', t('f.password'), 'current-password')}
              <button class="btn btn--block" type="submit">${esc(t('auth.login_btn'))}</button>
              <p class="muted small" style="margin-top:14px">${esc(t('auth.no_account'))} <a href="#register" data-go="register">${esc(t('auth.register'))}</a></p>
            </form>
          </section>
          <section class="tab-panel" role="tabpanel" id="p-register" hidden>
            ${googleBlock()}
            <form id="register-form" novalidate>
              <div class="field"><label for="rg-name">${esc(t('f.full_name'))}<span class="req">*</span></label>
                <input class="input" id="rg-name" name="full_name" autocomplete="name" required maxlength="120"></div>
              <div class="field"><label for="rg-email">${esc(t('f.email'))}<span class="req">*</span></label>
                <input class="input" id="rg-email" name="email" type="email" autocomplete="email" required maxlength="254"></div>
              ${phoneField()}
              <div class="grid-2">${pw('password_reg', t('f.password'), 'new-password')}${pw('password_confirm', t('f.password_confirm'), 'new-password')}</div>
              <p class="hint" style="margin:-8px 0 14px">${esc(t('f.pw_weak'))}</p>
              <div class="field"><label for="rg-social">${esc(t('f.social'))}</label>
                <input class="input" id="rg-social" name="social" maxlength="200" placeholder="${esc(t('f.social_ph'))}"></div>
              <button class="btn btn--block" type="submit">${esc(t('auth.register_btn'))}</button>
              <p class="muted small" style="margin-top:14px">${esc(t('auth.have_account'))} <a href="#login" data-go="login">${esc(t('auth.login'))}</a></p>
            </form>
          </section>
        </div>
      </div>
    </div>`;
  const tb = tabs(root, { initial: 'login' });
  $$('[data-go]', root).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); tb.select(a.dataset.go, true); }));
  pwToggle(root);
  bindLogin($('#login-form'));
  bindRegister($('#register-form'));
  initGoogle();
}

function bindLogin(form) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const email = form.email.value.trim();
    const password = form.password.value;
    let bad = false;
    if (!email) { setFieldError(form, 'email', t('f.required')); bad = true; } else if (!EMAIL_RE.test(email)) { setFieldError(form, 'email', t('f.email_bad')); bad = true; }
    if (!password) { setFieldError(form, 'password', t('f.required')); bad = true; }
    if (bad) return;
    const btn = form.querySelector('[type=submit]');
    busy(btn, true);
    try {
      const r = await api('POST', '/api/auth/login', { email, password });
      if (r.needPassword) {
        state.pending = (await api('GET', '/api/auth/me')).pending;
        render();
        return;
      }
      location.href = destFor(r.role);
    } catch (err) {
      showErrors(form, err);
      busy(btn, false);
    }
  });
}

function bindRegister(form) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const d = Object.fromEntries(new FormData(form).entries());
    const body = {
      full_name: d.full_name.trim().replace(/\s+/g, ' '), email: d.email.trim(), phone_country: d.phone_country, phone: d.phone,
      password: d.password_reg, password_confirm: d.password_confirm, social: d.social.trim(),
    };
    const errs = {};
    if (!body.full_name) errs.full_name = t('f.required');
    else if (body.full_name.split(' ').filter((w) => w.length >= 2).length < 2) errs.full_name = t('f.name_bad');
    if (!body.email) errs.email = t('f.required'); else if (!EMAIL_RE.test(body.email)) errs.email = t('f.email_bad');
    if (!body.phone.trim()) errs.phone = t('f.required'); else if (!phoneValid(body.phone_country, body.phone)) errs.phone = t('f.phone_bad');
    if (!body.password) errs.password_reg = t('f.required');
    else if (body.password.length < 8 || !/\d/.test(body.password) || !/\p{L}/u.test(body.password)) errs.password_reg = t('f.pw_weak');
    if (!body.password_confirm) errs.password_confirm = t('f.required');
    else if (body.password && body.password !== body.password_confirm) errs.password_confirm = t('f.pw_mismatch');
    if (Object.keys(errs).length) {
      Object.entries(errs).forEach(([k, v]) => setFieldError(form, k, v));
      form.querySelector('.has-error input, .has-error select')?.focus();
      return;
    }
    const btn = form.querySelector('[type=submit]');
    busy(btn, true);
    try {
      await api('POST', '/api/auth/register', body);
      location.href = destFor('user');
    } catch (err) {
      if (err.fields?.password) { err.fields.password_reg = err.fields.password; delete err.fields.password; }
      showErrors(form, err);
      busy(btn, false);
    }
  });
}

function renderComplete(root) {
  root.innerHTML = `
    <div class="auth">
      <div class="auth-art" aria-hidden="true">${window.zonartLogo('full')}
        <svg class="auth-arc" viewBox="0 0 1000 200" preserveAspectRatio="none"><path d="M-20 200 Q 500 0 1020 200"/></svg></div>
      <div class="auth-form">
        <h1 style="font-size:2.2rem">${esc(t('auth.complete_title'))}</h1>
        <p class="muted">${esc(state.pending.full_name)} · ${esc(state.pending.email)}</p>
        <p>${esc(t('auth.complete_text'))}</p>
        <form id="complete-form" novalidate>
          ${phoneField()}
          <div class="field"><label for="cp-social">${esc(t('f.social'))}</label><input class="input" id="cp-social" name="social" maxlength="200" placeholder="${esc(t('f.social_ph'))}"></div>
          <button class="btn btn--block" type="submit">${esc(t('auth.complete_btn'))}</button>
          <button class="btn btn--quiet btn--block" type="button" data-logout style="margin-top:8px">${esc(t('hdr.logout'))}</button>
        </form>
      </div>
    </div>`;
  const form = $('#complete-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const d = Object.fromEntries(new FormData(form).entries());
    if (!d.phone.trim()) return setFieldError(form, 'phone', t('f.required'));
    if (!phoneValid(d.phone_country, d.phone)) return setFieldError(form, 'phone', t('f.phone_bad'));
    const btn = form.querySelector('[type=submit]');
    busy(btn, true);
    try {
      await api('POST', '/api/auth/complete-profile', d);
      location.href = destFor('user');
    } catch (err) {
      showErrors(form, err);
      busy(btn, false);
    }
  });
}

/** Вход по временному паролю от администратора: дальше — только после того, как задан свой пароль. */
function renderSetPassword(root) {
  root.innerHTML = `
    <div class="auth">
      <div class="auth-art" aria-hidden="true">${window.zonartLogo('full')}
        <svg class="auth-arc" viewBox="0 0 1000 200" preserveAspectRatio="none"><path d="M-20 200 Q 500 0 1020 200"/></svg></div>
      <div class="auth-form">
        <h1 style="font-size:2.2rem">${esc(t('auth.setpw_title'))}</h1>
        <p class="muted">${esc(state.pending.full_name)} · ${esc(state.pending.email)}</p>
        <p>${esc(t('auth.setpw_text'))}</p>
        <form id="setpw-form" novalidate>
          ${pw('password', t('auth.setpw_new'), 'new-password')}
          ${pw('password_confirm', t('f.password_confirm'), 'new-password')}
          <p class="hint" style="margin:-8px 0 14px">${esc(t('f.pw_weak'))}</p>
          <button class="btn btn--block" type="submit">${esc(t('auth.setpw_btn'))}</button>
          <button class="btn btn--quiet btn--block" type="button" data-logout style="margin-top:8px">${esc(t('hdr.logout'))}</button>
        </form>
      </div>
    </div>`;
  pwToggle(root);
  const form = $('#setpw-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const password = form.password.value;
    const confirm = form.password_confirm.value;
    let bad = false;
    if (!password) { setFieldError(form, 'password', t('f.required')); bad = true; }
    else if (password.length < 8 || !/\d/.test(password) || !/\p{L}/u.test(password)) { setFieldError(form, 'password', t('f.pw_weak')); bad = true; }
    if (!confirm) { setFieldError(form, 'password_confirm', t('f.required')); bad = true; }
    else if (password && password !== confirm) { setFieldError(form, 'password_confirm', t('f.pw_mismatch')); bad = true; }
    if (bad) return form.querySelector('.has-error input')?.focus();
    const btn = form.querySelector('[type=submit]');
    busy(btn, true);
    try {
      const r = await api('POST', '/api/auth/set-password', { password, password_confirm: confirm });
      location.href = destFor(r.role);
    } catch (err) {
      showErrors(form, err);
      busy(btn, false);
    }
  });
}

// ---- Google Identity Services ----
let gsiLoaded = null;
function loadGsi() {
  gsiLoaded ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
  return gsiLoaded;
}

async function initGoogle() {
  if (!state.config.googleClientId) return;
  try {
    await loadGsi();
    window.google.accounts.id.initialize({
      client_id: state.config.googleClientId,
      callback: async ({ credential }) => {
        try {
          const r = await api('POST', '/api/auth/google', { credential });
          if (r.needPhone) {
            const me = await api('GET', '/api/auth/me');
            state.pending = me.pending;
            render();
          } else {
            location.href = destFor(r.role);
          }
        } catch (err) {
          toast(err.message, 'error');
        }
      },
      ux_mode: 'popup',
    });
    document.querySelectorAll('#g-btn').forEach((el) => {
      window.google.accounts.id.renderButton(el, {
        theme: document.documentElement.dataset.theme === 'dark' ? 'filled_black' : 'outline',
        size: 'large', shape: 'rectangular', width: 300, locale: state.lang, text: 'continue_with',
      });
    });
  } catch {
    document.querySelectorAll('.google-box').forEach((b) => { b.innerHTML = `<p class="muted small">${esc(t('err.network'))}</p>`; });
  }
}

await boot();
if (state.user) location.replace(destFor(state.user.role));
else render();
onLangChange(render);
