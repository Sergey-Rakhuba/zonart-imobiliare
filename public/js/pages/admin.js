import {
  boot, api, t, esc, $, tabs, modal, toast, busy, showErrors, clearErrors, fmtDate, state, phoneField, onLangChange, confirmDialog, ICONS,
} from '../core.js';
import { sceneSvg } from '../scenes.js';

const ROLES = ['user', 'agent', 'admin', 'director'];
let currentTab = 'users';
const users = { page: 1, q: '', role: '' };

function pagerHtml(r, attr) {
  if (r.pages <= 1) return '';
  let h = '';
  for (let i = 1; i <= r.pages; i++) h += `<button type="button" ${attr}="${i}" ${i === r.page ? 'aria-current="page"' : ''}>${i}</button>`;
  return `<nav class="pager">${h}</nav>`;
}

// ===================== Пользователи =====================
async function renderUsers() {
  const p = $('#p-users');
  const q = new URLSearchParams({ page: users.page });
  if (users.q) q.set('q', users.q);
  if (users.role) q.set('role', users.role);
  const r = await api('GET', `/api/admin/users?${q}`);
  p.innerHTML = `
    <form class="toolbar" id="u-filter">
      <div class="field"><label for="u-q">${esc(t('f.search'))}</label><input class="input" id="u-q" name="q" type="search" value="${esc(users.q)}"></div>
      <div class="field"><label for="u-role">${esc(t('adm.role'))}</label><select class="select" id="u-role" name="role"><option value="">${esc(t('cat.any'))}</option>
        ${ROLES.map((x) => `<option value="${x}"${users.role === x ? ' selected' : ''}>${esc(t(`role.${x}`))}</option>`).join('')}</select></div>
      <button class="btn btn--sm" type="submit">${esc(t('cat.apply'))}</button>
      <span style="flex:1"></span>
      <button class="btn btn--ghost btn--sm" type="button" id="u-create">${esc(t('adm.create_user'))}</button>
    </form>
    <div class="table-wrap"><table class="table"><thead><tr><th>ID</th><th>${esc(t('f.full_name'))}</th><th>${esc(t('f.email'))}</th><th>${esc(t('f.phone'))}</th>
      <th>${esc(t('adm.role'))}</th><th>${esc(t('ag.status'))}</th><th></th></tr></thead><tbody>
      ${r.items.map((u) => `<tr>
        <td>${u.id}</td><td>${esc(u.full_name)}${u.has_google ? ' <span class="muted small">(Google)</span>' : ''}</td><td>${esc(u.email)}</td>
        <td>${u.phone ? `${esc(u.phone_code)} ${esc(u.phone)}` : '—'}</td>
        <td><select class="select" data-role="${u.id}" aria-label="${esc(t('adm.role'))}" style="min-height:36px" ${u.id === state.user.id ? 'disabled' : ''}>
          ${ROLES.map((x) => `<option value="${x}"${u.role === x ? ' selected' : ''}>${esc(t(`role.${x}`))}</option>`).join('')}</select></td>
        <td>${u.is_blocked ? `<span class="act act-DENIED">${esc(t('adm.blocked'))}</span>` : '<span class="status-dot is-on"></span>'}
          ${u.must_change_password ? `<span class="pw-pending">${esc(t('adm.pw_pending'))}</span>` : ''}
          ${u.is_locked ? `<button class="btn btn--quiet btn--sm" type="button" data-unlock="${u.id}">${esc(t('adm.unlock'))}</button>` : ''}</td>
        <td>${u.id === state.user.id ? '' : `<div class="row-actions">
          <button class="btn btn--ghost btn--sm" type="button" data-block="${u.id}" data-state="${u.is_blocked}">${esc(t(u.is_blocked ? 'adm.unblock' : 'adm.block'))}</button>
          <button class="btn btn--quiet btn--sm" type="button" data-reset="${u.id}" data-name="${esc(u.full_name)}" data-email="${esc(u.email)}">${esc(t('adm.reset_pw'))}</button></div>`}
          <button class="btn btn--quiet btn--sm" type="button" data-events="${u.id}">${esc(t('ev.open'))}</button></td>
      </tr>`).join('')}</tbody></table></div>
    ${pagerHtml(r, 'data-upage')}`;
  $('#u-filter').addEventListener('submit', (e) => { e.preventDefault(); users.q = e.target.q.value; users.role = e.target.role.value; users.page = 1; renderUsers(); });
  p.querySelectorAll('[data-upage]').forEach((b) => b.addEventListener('click', () => { users.page = Number(b.dataset.upage); renderUsers(); }));
  p.querySelectorAll('[data-role]').forEach((s) => s.addEventListener('change', async () => {
    try { await api('PATCH', `/api/admin/users/${s.dataset.role}`, { role: s.value }); toast(t('f.saved'), 'ok'); } catch (err) { toast(err.message, 'error'); renderUsers(); }
  }));
  p.querySelectorAll('[data-block]').forEach((b) => b.addEventListener('click', async () => {
    try { await api('PATCH', `/api/admin/users/${b.dataset.block}`, { is_blocked: b.dataset.state !== 'true' }); renderUsers(); } catch (err) { toast(err.message, 'error'); }
  }));
  p.querySelectorAll('[data-unlock]').forEach((b) => b.addEventListener('click', async () => {
    await api('PATCH', `/api/admin/users/${b.dataset.unlock}`, { unlock: true }); renderUsers();
  }));
  p.querySelectorAll('[data-reset]').forEach((b) => b.addEventListener('click', () => resetPassword(b.dataset)));
  p.querySelectorAll('[data-events]').forEach((b) => b.addEventListener('click', () => {
    Object.assign(ev, { userId: b.dataset.events, scope: 'all', action: '', from: '', to: '', q: '', page: 1 });
    adminTabs.select('events');
  }));
  $('#u-create').addEventListener('click', createUser);
}

async function resetPassword({ reset: id, name, email }) {
  const ok = await confirmDialog(t('adm.reset_q').replace('{name}', name), { yes: t('adm.reset_pw'), note: t('adm.reset_note') });
  if (!ok) return;
  try {
    const r = await api('POST', `/api/admin/users/${id}/reset-password`);
    showTempPassword({ title: t('adm.reset_done'), name, email, password: r.temp_password });
    renderUsers();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/** Временный пароль показывается один раз: администратор копирует его и передаёт сотруднику. */
function showTempPassword({ title, name, email, password }) {
  const m = modal({
    title,
    body: `<p>${esc(name)} · ${esc(email)}</p>
      <div class="temp-pw"><code class="temp-pw-value" aria-label="${esc(t('adm.temp_pw'))}">${esc(password)}</code>
        <button class="btn btn--sm" type="button" data-copy>${esc(t('adm.copy'))}</button></div>
      <p class="muted small">${esc(t('adm.temp_pw_note'))}</p>
      <div class="modal-actions"><button class="btn btn--ghost" type="button" data-done>${esc(t('f.close'))}</button></div>`,
  });
  $('[data-copy]', m.body).addEventListener('click', async (e) => {
    try { await navigator.clipboard.writeText(password); e.target.textContent = t('adm.copied'); } catch { getSelection().selectAllChildren($('.temp-pw-value', m.body)); }
  });
  $('[data-done]', m.body).addEventListener('click', m.close);
}

function createUser() {
  const form = document.createElement('form');
  form.noValidate = true;
  form.innerHTML = `
    <div class="field"><label for="cu-name">${esc(t('f.full_name'))}<span class="req">*</span></label><input class="input" id="cu-name" name="full_name" required></div>
    <div class="field"><label for="cu-email">${esc(t('f.email'))}<span class="req">*</span></label><input class="input" id="cu-email" name="email" type="email" required></div>
    ${phoneField({ required: false })}
    <div class="grid-2">
      <div class="field"><label for="cu-pw">${esc(t('f.password'))}</label><input class="input" id="cu-pw" name="password" type="text" autocomplete="off" placeholder="${esc(t('adm.pw_auto'))}"></div>
      <div class="field"><label for="cu-role">${esc(t('adm.role'))}</label><select class="select" id="cu-role" name="role">${['agent', 'director', 'admin', 'user'].map((x) => `<option value="${x}">${esc(t(`role.${x}`))}</option>`).join('')}</select></div>
    </div>
    <p class="muted small">${esc(t('adm.first_login_note'))}</p>
    <div class="modal-actions"><button class="btn" type="submit">${esc(t('f.save'))}</button></div>`;
  const m = modal({ title: t('adm.create_user'), body: form });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    try {
      const d = Object.fromEntries(new FormData(form).entries());
      const r = await api('POST', '/api/admin/users', d);
      m.close();
      renderUsers();
      if (r.temp_password) showTempPassword({ title: t('adm.created'), name: d.full_name, email: d.email, password: r.temp_password });
      else toast(t('adm.created'), 'ok');
    } catch (err) {
      showErrors(form, err);
    }
  });
}

// ===================== Журнал событий =====================
// Слева — все пользователи сайта (поиск, роль), справа — история выбранного: его действия
// и действия других над его учётной записью. Пишет журнал только сервер.
const ev = { userId: '', scope: 'all', action: '', from: '', to: '', q: '', page: 1 };
const evUsers = { q: '', role: '', page: 1 };

/** Понятное название события: «Вход», «Просмотр объекта», «Изменение: Пользователь · full_name». */
function evLabel(x) {
  const k = `ev.${x.action}`;
  const name = t(k) !== k ? t(k) : x.action;
  return x.action === 'VIEW' && x.entity === 'listing' ? t('ev.VIEW_listing') : name;
}
function evObject(x) {
  const k = `ent.${x.entity}`;
  const ent = x.entity ? (t(k) !== k ? t(k) : x.entity) : '';
  const link = x.entity === 'listing' && x.entity_id ? `<a href="/listing.html?id=${encodeURIComponent(x.entity_id)}" target="_blank" rel="noopener">#${esc(x.entity_id)}</a>` : (x.entity_id ? `#${esc(x.entity_id)}` : '');
  return [ent && `${esc(ent)} ${link}`.trim(), x.field && `<span class="muted">${esc(x.field)}</span>`].filter(Boolean).join(' · ');
}
function evWho(x) {
  if (x.actor_role === 'system') return esc(t('logs.system'));
  if (!x.actor_id) return esc(t('logs.anon'));
  return `${esc(x.actor_name || `#${x.actor_id}`)}<br><span class="muted small">${esc(t(`role.${x.actor_role}`) || x.actor_role)}</span>`;
}
const evDate = (d) => (d ? fmtDate(d, { dateStyle: 'short', timeStyle: 'short' }) : '—');

async function loadVisitStats() {
  const box = $('#visit-stats');
  if (!box) return;
  try {
    const s = await api('GET', '/api/admin/stats/visits');
    const item = (label, value, extra = '') => `<div class="visit-stat"><dt>${esc(label)}</dt><dd>${esc(value)}${extra}</dd></div>`;
    box.innerHTML = `<h2 class="visit-stats-title" title="${esc(t('st.hint'))}">${esc(t('st.title'))}</h2>
      <dl class="visit-stats-row">
        ${item(t('st.anon'), s.anonymous_today)}
        ${item(t('st.reg'), s.registered_today, ` <small class="muted">· ${esc(t('st.total'))} ${esc(s.registered_total)}</small>`)}
        ${item(t('st.new'), s.new_today)}
      </dl>
      <p class="muted small">${esc(s.views_today)} ${esc(t('st.views'))} · ${esc(t('st.hint'))}</p>`;
  } catch (err) {
    box.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
  }
}

async function renderEvents() {
  const p = $('#p-events');
  if (!$('#ev-layout', p)) {
    p.innerHTML = `<section class="visit-stats" id="visit-stats" aria-live="polite"></section>
    <div class="logs-layout" id="ev-layout">
      <aside class="ev-side">
        <form id="evu-filter" class="ev-side-filter">
          <input class="input" type="search" name="q" placeholder="${esc(t('ev.find_user'))}" aria-label="${esc(t('ev.find_user'))}" value="${esc(evUsers.q)}">
          <select class="select" name="role" aria-label="${esc(t('adm.role'))}"><option value="">${esc(t('ev.all_roles'))}</option>
            ${ROLES.map((x) => `<option value="${x}"${evUsers.role === x ? ' selected' : ''}>${esc(t(`role.${x}`))}</option>`).join('')}</select>
        </form>
        <ul class="actor-list" id="ev-users" aria-label="${esc(t('adm.users'))}"></ul>
        <nav class="pager pager--sm" id="ev-upager"></nav>
      </aside>
      <section id="ev-main"></section></div>`;
    const uf = $('#evu-filter', p);
    let timer;
    uf.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { evUsers.q = uf.q.value.trim(); evUsers.role = uf.role.value; evUsers.page = 1; loadEvUsers(); }, 250); });
    uf.addEventListener('submit', (e) => e.preventDefault());
    $('#ev-upager', p).addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (b && !b.disabled) { evUsers.page = Number(b.dataset.p); loadEvUsers(); } });
  }
  await Promise.all([loadVisitStats(), loadEvUsers(), loadEvents()]);
}

function pager(r) {
  if (r.pages <= 1) return '';
  let h = `<button type="button" data-p="${r.page - 1}" ${r.page <= 1 ? 'disabled' : ''} aria-label="‹">‹</button>`;
  for (let i = Math.max(1, r.page - 2); i <= Math.min(r.pages, r.page + 2); i++) h += `<button type="button" data-p="${i}" ${i === r.page ? 'aria-current="page"' : ''}>${i}</button>`;
  return `${h}<button type="button" data-p="${r.page + 1}" ${r.page >= r.pages ? 'disabled' : ''} aria-label="›">›</button>`;
}

async function loadEvUsers() {
  const q = new URLSearchParams({ page: evUsers.page });
  if (evUsers.q) q.set('q', evUsers.q);
  if (evUsers.role) q.set('role', evUsers.role);
  const r = await api('GET', `/api/admin/events/users?${q}`);
  const item = (id, title, sub) => `<li><button type="button" data-ev-user="${id}" aria-current="${String(ev.userId) === String(id)}">
    <strong>${esc(title)}</strong><small>${sub}</small></button></li>`;
  $('#ev-users').innerHTML = item('', t('ev.all'), esc(`${r.all_events} ${t('ev.count')}`))
    + r.items.map((u) => item(u.id, u.full_name,
      `${esc(t(`role.${u.role}`))}${u.is_blocked ? ` · ${esc(t('adm.blocked'))}` : ''} · ${u.events} ${esc(t('ev.count'))}<br>${esc(u.email)}`)).join('')
    + (r.items.length ? '' : `<li class="muted small" style="padding:10px 12px">${esc(t('adm.empty'))}</li>`);
  $('#ev-upager').innerHTML = pager(r);
  $('#ev-users').querySelectorAll('[data-ev-user]').forEach((b) => b.addEventListener('click', () => {
    Object.assign(ev, { userId: b.dataset.evUser, scope: 'all', action: '', page: 1 });
    $('#ev-users').querySelectorAll('[data-ev-user]').forEach((x) => x.setAttribute('aria-current', String(x === b)));
    loadEvents().then(() => { if (matchMedia('(max-width: 960px)').matches) $('#ev-main').scrollIntoView({ block: 'start' }); });
  }));
}

async function loadEvents() {
  const main = $('#ev-main');
  const q = new URLSearchParams();
  ['action', 'from', 'to', 'q', 'page'].forEach((k) => { if (ev[k]) q.set(k, ev[k]); });
  if (ev.userId) { q.set('user_id', ev.userId); q.set('scope', ev.scope); }
  let r;
  try {
    r = await api('GET', `/api/admin/events?${q}`);
  } catch (err) {
    main.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
    return;
  }
  const u = r.user;
  const head = u ? `<div class="ev-head">
      <div><h2>${esc(u.full_name)}</h2>
        <p class="muted">${esc(u.email)}${u.phone ? ` · ${esc(u.phone_code)} ${esc(u.phone)}` : ''}${u.has_google ? ' · Google' : ''}</p></div>
      <dl class="ev-facts">
        <div><dt>${esc(t('adm.role'))}</dt><dd>${esc(t(`role.${u.role}`))}${u.is_blocked ? ` <span class="act act-DENIED">${esc(t('adm.blocked'))}</span>` : ''}</dd></div>
        <div><dt>${esc(t('ev.registered'))}</dt><dd>${esc(evDate(u.created_at))}</dd></div>
        <div><dt>${esc(t('ev.last'))}</dt><dd>${esc(evDate(u.last_at))}</dd></div>
      </dl></div>
    <div class="seg ev-seg" role="group" aria-label="${esc(t('ev.scope'))}">
      ${['all', 'by', 'about'].map((s) => `<button type="button" data-scope="${s}" aria-pressed="${ev.scope === s}">${esc(t(`ev.scope_${s}`))}</button>`).join('')}
    </div>` : `<div class="ev-head"><div><h2>${esc(t('ev.all'))}</h2><p class="muted">${esc(t('ev.all_hint'))}</p></div></div>`;
  main.innerHTML = `${head}
    <form class="toolbar" id="ev-filter">
      <div class="field"><label for="ev-action">${esc(t('logs.action'))}</label><select class="select" id="ev-action" name="action">
        <option value="">${esc(t('cat.any'))}</option>${r.actions.map((a) => `<option value="${esc(a)}"${a === ev.action ? ' selected' : ''}>${esc(evLabel({ action: a }))}</option>`).join('')}</select></div>
      <div class="field"><label for="ev-from">${esc(t('logs.from'))}</label><input class="input" type="date" id="ev-from" name="from" value="${esc(ev.from)}"></div>
      <div class="field"><label for="ev-to">${esc(t('logs.to'))}</label><input class="input" type="date" id="ev-to" name="to" value="${esc(ev.to)}"></div>
      <div class="field"><label for="ev-q">${esc(t('f.search'))}</label><input class="input" type="search" id="ev-q" name="q" value="${esc(ev.q)}"></div>
      <button class="btn btn--sm" type="submit">${esc(t('cat.apply'))}</button>
    </form>
    <p class="muted small" id="ev-total">${esc(t('cat.found'))}: ${r.total}</p>
    <div class="table-wrap"><table class="table ev-table"><thead><tr>
      <th>${esc(t('logs.date'))}</th><th>${esc(t('logs.who'))}</th><th>${esc(t('logs.event'))}</th><th>${esc(t('logs.old'))}</th><th>${esc(t('logs.new'))}</th>
    </tr></thead><tbody id="ev-rows">
      ${r.items.map((x) => `<tr${x.about ? ' class="is-about"' : ''}>
        <td class="nowrap">${esc(evDate(x.created_at))}<br><span class="muted small">${esc(x.ip || '—')}</span></td>
        <td>${evWho(x)}${x.about ? `<br><span class="ev-about">${esc(t('ev.about_badge'))}</span>` : ''}</td>
        <td><span class="act act-${esc(x.action)}" title="${esc(x.action)}">${esc(evLabel(x))}</span><div class="small">${evObject(x)}</div></td>
        <td class="val">${x.old_value === null ? '<span class="muted">—</span>' : esc(x.old_value)}</td>
        <td class="val">${x.new_value === null ? '<span class="muted">—</span>' : esc(x.new_value)}</td></tr>`).join('')
        || `<tr><td colspan="5" class="muted">${esc(t('ev.empty'))}</td></tr>`}
    </tbody></table></div>
    <nav class="pager" id="ev-pager">${pager(r)}</nav>`;
  main.querySelectorAll('[data-scope]').forEach((b) => b.addEventListener('click', () => { ev.scope = b.dataset.scope; ev.page = 1; loadEvents(); }));
  $('#ev-filter', main).addEventListener('submit', (e) => {
    e.preventDefault();
    Object.assign(ev, { action: e.target.action.value, from: e.target.from.value, to: e.target.to.value, q: e.target.q.value.trim(), page: 1 });
    loadEvents();
  });
  $('#ev-pager', main).addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (b && !b.disabled) { ev.page = Number(b.dataset.p); loadEvents(); } });
}

// ===================== Тексты =====================
async function renderTexts() {
  const p = $('#p-texts');
  const { items } = await api('GET', '/api/admin/texts');
  p.innerHTML = `<p class="muted">${esc('## — заголовок, - — пункт списка, пустая строка — новый абзац.')}</p>
    ${items.map((x) => `<form class="panel" data-key="${esc(x.key)}" style="margin-bottom:14px">
      <h3 style="font-family:var(--font-body);font-size:1rem">${esc(x.key)} <span class="muted small">· ${esc(fmtDate(x.updated_at))}</span></h3>
      <div class="grid-3">${['ro', 'ru', 'en'].map((l) => `<div class="field"><label for="tx-${esc(x.key)}-${l}">${l.toUpperCase()}</label>
        <textarea class="textarea" id="tx-${esc(x.key)}-${l}" name="${l}" rows="${x[l].length > 120 ? 6 : 2}">${esc(x[l])}</textarea></div>`).join('')}</div>
      <button class="btn btn--sm" type="submit">${esc(t('f.save'))}</button></form>`).join('')}`;
  p.querySelectorAll('form[data-key]').forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = f.querySelector('[type=submit]');
    busy(btn, true);
    try { await api('PUT', `/api/admin/texts/${encodeURIComponent(f.dataset.key)}`, Object.fromEntries(new FormData(f).entries())); toast(t('f.saved'), 'ok'); } catch (err) { toast(err.message, 'error'); }
    busy(btn, false);
  }));
}

// ===================== Слайды =====================
async function renderSlides() {
  const p = $('#p-slides');
  const { items } = await api('GET', '/api/admin/slides');
  p.innerHTML = items.map((s) => `<form class="panel" data-slide="${s.id}" style="margin-bottom:16px;display:grid;grid-template-columns:minmax(0,260px) minmax(0,1fr);gap:20px">
      <div><div style="aspect-ratio:16/9;border-radius:8px;overflow:hidden;position:relative;background:#111">
        ${s.has_image ? `<img src="/api/slides/${s.id}/image?v=${s.v}" alt="" style="width:100%;height:100%;object-fit:cover">` : sceneSvg(s.scene).replace('class="slide-art"', 'style="width:100%;height:100%"')}</div>
        <div class="field" style="margin-top:10px"><label for="si-${s.id}">${esc(t('adm.upload_image'))}</label><input class="input" id="si-${s.id}" type="file" accept="image/jpeg,image/png,image/webp" data-upload="${s.id}">
        <span class="hint">${esc(t('ag.photos_hint'))}</span></div>
        ${s.has_image ? `<button class="btn btn--quiet btn--sm" type="button" data-noimg="${s.id}">${esc(t('adm.remove_image'))}</button>` : ''}
      </div>
      <div>
        ${['title', 'subtitle', 'cta'].map((f) => `<div class="grid-3">${['ro', 'ru', 'en'].map((l) => `<div class="field"><label for="sl-${s.id}-${f}-${l}">${esc(t(f === 'title' ? 'ag.event_title' : f === 'subtitle' ? 'adm.subtitle' : 'adm.cta'))} ${l.toUpperCase()}</label>
          <input class="input" id="sl-${s.id}-${f}-${l}" name="${f}_${l}" value="${esc(s[`${f}_${l}`])}" maxlength="300"></div>`).join('')}</div>`).join('')}
        <div class="grid-3">
          <div class="field"><label for="sl-${s.id}-link">${esc(t('adm.link'))}</label><input class="input" id="sl-${s.id}-link" name="link" value="${esc(s.link)}"></div>
          <div class="field"><label for="sl-${s.id}-sort">#</label><input class="input" id="sl-${s.id}-sort" name="sort" type="number" min="0" value="${s.sort}"></div>
          <label class="check" style="align-self:center"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}><span>${esc(t('adm.active'))}</span></label>
        </div>
        <button class="btn btn--sm" type="submit">${esc(t('f.save'))}</button>
      </div></form>`).join('');
  p.querySelectorAll('form[data-slide]').forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(f).entries());
    body.active = f.active.checked;
    body.sort = Number(body.sort);
    try { await api('PATCH', `/api/admin/slides/${f.dataset.slide}`, body); toast(t('f.saved'), 'ok'); } catch (err) { showErrors(f, err); }
  }));
  p.querySelectorAll('[data-upload]').forEach((inp) => inp.addEventListener('change', async () => {
    const file = inp.files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('image', file);
    try { await api('POST', `/api/admin/slides/${inp.dataset.upload}/image`, fd, { form: true }); toast(t('f.saved'), 'ok'); renderSlides(); } catch (err) { toast(err.message, 'error'); }
  }));
  p.querySelectorAll('[data-noimg]').forEach((b) => b.addEventListener('click', async () => { await api('DELETE', `/api/admin/slides/${b.dataset.noimg}/image`); renderSlides(); }));
}

// ===================== Обращения =====================
let cpage = 1;
async function renderContacts() {
  const p = $('#p-contacts');
  const r = await api('GET', `/api/admin/contacts?page=${cpage}`);
  p.innerHTML = r.items.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('logs.date'))}</th><th>${esc(t('lead.name'))}</th>
    <th>${esc(t('ct.email'))} / ${esc(t('ct.phone'))}</th><th>${esc(t('ct.message'))}</th><th>${esc(t('adm.handled'))}</th></tr></thead><tbody>
    ${r.items.map((c) => `<tr style="${c.handled ? 'opacity:.6' : ''}"><td>${esc(fmtDate(c.created_at))}</td><td>${esc(c.name)}</td>
      <td>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a><br>` : ''}${esc(c.phone)}</td><td class="val">${esc(c.message)}</td>
      <td><label class="check"><input type="checkbox" data-handled="${c.id}" ${c.handled ? 'checked' : ''}><span class="visually-hidden">${esc(t('adm.mark_handled'))}</span></label></td></tr>`).join('')}
    </tbody></table></div>${pagerHtml(r, 'data-cpage')}` : `<div class="empty">${esc(t('adm.empty'))}</div>`;
  p.querySelectorAll('[data-handled]').forEach((c) => c.addEventListener('change', async () => {
    await api('PATCH', `/api/admin/contacts/${c.dataset.handled}`, { handled: c.checked });
    renderContacts();
  }));
  p.querySelectorAll('[data-cpage]').forEach((b) => b.addEventListener('click', () => { cpage = Number(b.dataset.cpage); renderContacts(); }));
}

// ===================== База данных =====================
async function renderDb() {
  const p = $('#p-db');
  const d = await api('GET', '/api/admin/db');
  p.innerHTML = `
    <div class="stat-row">
      <div class="stat"><b>${esc(d.size.pretty)}</b><span>${esc(t('adm.size'))}</span></div>
      <div class="stat"><b>${d.migrations.length}</b><span>${esc(t('adm.migrations'))}</span></div>
      <div class="stat"><b>${d.tables.find((x) => x.table === 'audit_logs')?.rows ?? 0}</b><span>audit_logs</span></div>
    </div>
    <div class="toolbar">
      <button class="btn btn--sm" type="button" id="verify">${esc(t('adm.verify'))}</button>
      <a class="btn btn--ghost btn--sm" href="/api/admin/db/backup" download>${esc(t('adm.backup'))}</a>
      <a class="btn btn--ghost btn--sm" href="/api/admin/db/export-listings" download>${esc(t('adm.export'))}</a>
    </div>
    <div id="verify-out"></div>
    <div class="text-page">
      <div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('adm.table'))}</th><th>${esc(t('adm.rows'))}</th><th>MB</th></tr></thead>
        <tbody>${d.tables.map((x) => `<tr><td>${esc(x.table)}</td><td>${x.rows}</td><td>${esc(x.size)}</td></tr>`).join('')}</tbody></table></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>#</th><th>${esc(t('adm.migrations'))}</th><th>${esc(t('logs.date'))}</th></tr></thead>
        <tbody>${d.migrations.map((m) => `<tr><td>${m.version}</td><td>${esc(m.name)}</td><td>${esc(fmtDate(m.applied_at))}</td></tr>`).join('')}</tbody></table></div>
    </div>`;
  $('#verify').addEventListener('click', async (e) => {
    busy(e.currentTarget, true);
    try {
      const r = await api('GET', '/api/admin/db/verify-audit');
      $('#verify-out').innerHTML = r.ok
        ? `<div class="form-ok" role="status">${esc(t('adm.verify_ok'))}: ${r.total}</div>`
        : `<div class="form-error" role="alert">${esc(t('adm.verify_bad'))}: ${r.problems.map((x) => `#${x.bad_id} ${esc(x.reason)}`).join('; ')}</div>`;
    } catch (err) { toast(err.message, 'error'); }
    busy(e.currentTarget, false);
  });
}

// ===================== Telegram-бот =====================
async function renderTelegram(prefetched) {
  const p = $('#p-telegram');
  const s = prefetched || await api('GET', '/api/admin/telegram');
  const chatRow = (c) => {
    const chosen = s.group?.chat_id === c.chat_id;
    const kind = c.type === 'private' ? t('tg.private') : (c.username ? `@${c.username}` : c.type);
    return `<li class="${chosen ? 'is-chosen' : ''}${c.active ? '' : ' is-gone'}">
      <span class="promo-ico soc--telegram">${ICONS.telegram}</span>
      <span><strong>${esc(c.title)}</strong><small>${esc(kind)}${c.type === 'private' && c.username ? ` · @${esc(c.username)}` : ''}${c.active ? '' : ` · ${esc(t('tg.left'))}`}</small></span>
      ${chosen ? `<span class="tg-badge">${esc(t('tg.chosen'))}</span>`
        : (c.active ? `<button class="btn btn--ghost btn--sm" type="button" data-chat="${esc(c.chat_id)}">${esc(t('tg.choose'))}</button>` : '<span></span>')}
    </li>`;
  };
  p.innerHTML = `<div class="tg-panel">
    ${s.public_url ? '' : `<p class="tg-warn">${esc(t('tg.local', { url: s.app_url }))}</p>`}
    <section class="panel">
      <h2>${esc(t('tg.bot'))}</h2>
      ${s.configured ? `<div class="tg-status"><span class="promo-ico soc--telegram">${ICONS.telegram}</span>
          <span>${esc(t('tg.connected'))}: <strong>@${esc(s.bot?.username || '…')}</strong>${s.from_env ? ` <span class="muted small">(${esc(t('tg.from_env'))})</span>` : ''}</span>
          ${s.from_env ? '' : `<button class="btn btn--quiet btn--sm" type="button" id="tg-off">${esc(t('tg.disconnect'))}</button>`}</div>` : ''}
      <form id="tg-token-form" class="tg-inline" novalidate ${s.configured ? 'hidden' : ''}>
        <div class="field"><label for="tg-token">${esc(t('tg.token'))}</label>
          <input class="input" id="tg-token" name="token" type="password" autocomplete="off" spellcheck="false" placeholder="123456789:AA…"></div>
        <button class="btn" type="submit">${esc(t('tg.save'))}</button>
      </form>
      ${s.configured && !s.from_env ? `<button class="btn btn--quiet btn--sm" type="button" id="tg-replace">${esc(t('tg.replace'))}</button>` : ''}
      <p class="hint">${esc(t('tg.token_hint'))}</p>
    </section>
    ${s.configured ? `<section class="panel">
      <h2>${esc(t('tg.group'))}</h2>
      <p class="hint">${esc(t('tg.group_hint'))}</p>
      ${s.chats.length ? `<ul class="tg-chats">${s.chats.map(chatRow).join('')}</ul>` : `<p class="muted">${esc(t('tg.no_chats'))}</p>`}
      <div class="modal-actions" style="justify-content:flex-start;margin-top:14px">
        <button class="btn btn--ghost btn--sm" type="button" id="tg-refresh">${esc(t('tg.refresh'))}</button>
        ${s.group ? `<button class="btn btn--sm" type="button" id="tg-test">${esc(t('tg.test'))}</button>` : ''}
      </div>
    </section>` : ''}
  </div>`;
  const act = (sel, fn) => $(sel, p)?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    busy(b, true);
    try { await fn(b); } catch (err) { toast(err.message, 'error'); busy(b, false); }
  });
  $('#tg-token-form', p).addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    clearErrors(form);
    const btn = $('button[type=submit]', form);
    busy(btn, true);
    try {
      renderTelegram(await api('PUT', '/api/admin/telegram/token', { token: form.elements.token.value.trim() }));
      toast(t('tg.connected'), 'ok');
    } catch (err) {
      showErrors(form, err);
      busy(btn, false);
    }
  });
  act('#tg-replace', async () => { $('#tg-token-form', p).hidden = false; $('#tg-token', p).focus(); $('#tg-replace', p).remove(); });
  act('#tg-off', async () => {
    if (!(await confirmDialog(t('tg.disconnect'), { yes: t('tg.disconnect') }))) { renderTelegram(s); return; }
    renderTelegram(await api('PUT', '/api/admin/telegram/token', { token: '' }));
  });
  act('#tg-refresh', async () => renderTelegram(await api('POST', '/api/admin/telegram/refresh')));
  act('#tg-test', async (b) => { await api('POST', '/api/admin/telegram/test'); toast(t('tg.test_ok'), 'ok'); busy(b, false); });
  p.querySelectorAll('[data-chat]').forEach((b) => b.addEventListener('click', async () => {
    busy(b, true);
    try { renderTelegram(await api('PUT', '/api/admin/telegram/group', { chat_id: b.dataset.chat })); } catch (err) { toast(err.message, 'error'); busy(b, false); }
  }));
}

const loaders = { users: renderUsers, events: renderEvents, texts: renderTexts, slides: renderSlides, contacts: renderContacts, telegram: () => renderTelegram(), db: renderDb };
await boot({ requireRole: ['admin'] });
const adminTabs = tabs($('#adm-root'), { onChange: (id) => { currentTab = id; loaders[id]().catch((err) => toast(err.message, 'error')); } });
onLangChange(() => { $('#p-events').innerHTML = ''; loaders[currentTab](); });
