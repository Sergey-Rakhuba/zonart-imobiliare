import {
  boot, api, t, esc, $, tabs, modal, toast, busy, showErrors, clearErrors, fmtDate, state, phoneField, onLangChange, confirmDialog,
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
          <button class="btn btn--quiet btn--sm" type="button" data-reset="${u.id}" data-name="${esc(u.full_name)}" data-email="${esc(u.email)}">${esc(t('adm.reset_pw'))}</button></div>`}</td>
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

const loaders = { users: renderUsers, texts: renderTexts, slides: renderSlides, contacts: renderContacts, db: renderDb };
await boot({ requireRole: ['admin'] });
tabs($('#adm-root'), { onChange: (id) => { currentTab = id; loaders[id]().catch((err) => toast(err.message, 'error')); } });
onLangChange(() => loaders[currentTab]());
