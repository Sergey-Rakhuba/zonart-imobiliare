import { boot, api, t, esc, $, fmtDate, toast, onLangChange } from '../core.js';

const f = { actor_id: '', action: '', from: '', to: '', q: '', page: 1 };
let actions = [];

async function renderActors() {
  const { items } = await api('GET', '/api/logs/actors');
  const btn = (id, title, sub) => `<li><button type="button" data-actor="${id}" aria-current="${String(f.actor_id) === String(id)}"><strong>${esc(title)}</strong><small>${esc(sub)}</small></button></li>`;
  $('#actors').innerHTML = btn('', t('logs.all'), '') + items.map((a) => btn(a.id, a.full_name, `${t(`role.${a.role}`)} · ${a.events}`)).join('');
  $('#actors').querySelectorAll('[data-actor]').forEach((b) => b.addEventListener('click', () => {
    f.actor_id = b.dataset.actor;
    f.page = 1;
    $('#actors').querySelectorAll('[data-actor]').forEach((x) => x.setAttribute('aria-current', String(x === b)));
    load();
  }));
}

function who(r) {
  if (r.actor_role === 'system') return t('logs.system');
  if (!r.actor_id) return t('logs.anon');
  return `${r.actor_name || '#' + r.actor_id} (${t(`role.${r.actor_role}`) || r.actor_role})`;
}

async function load() {
  const q = new URLSearchParams();
  Object.entries(f).forEach(([k, v]) => { if (v) q.set(k, v); });
  try {
    const r = await api('GET', `/api/logs?${q}`);
    actions = r.actions;
    const sel = $('#l-action');
    sel.innerHTML = `<option value="">${esc(t('cat.any'))}</option>${actions.map((a) => `<option${a === f.action ? ' selected' : ''}>${esc(a)}</option>`).join('')}`;
    $('#log-total').textContent = `${t('cat.found')}: ${r.total}`;
    $('#log-rows').innerHTML = r.items.map((x) => `<tr>
      <td style="white-space:nowrap">${esc(fmtDate(x.created_at, { dateStyle: 'short', timeStyle: 'medium' }))}<br><span class="muted small">#${x.id} · ${esc(x.ip)}</span></td>
      <td>${esc(who(x))}</td>
      <td><span class="act act-${esc(x.action)}">${esc(x.action)}</span><br><span class="small">${esc(x.entity)}${x.entity_id ? ` #${esc(x.entity_id)}` : ''}${x.field ? ` · ${esc(x.field)}` : ''}</span></td>
      <td class="val">${x.old_value === null ? '<span class="muted">—</span>' : esc(x.old_value)}</td>
      <td class="val">${x.new_value === null ? '<span class="muted">—</span>' : esc(x.new_value)}</td></tr>`).join('')
      || `<tr><td colspan="5" class="muted">${esc(t('adm.empty'))}</td></tr>`;
    let pg = '';
    if (r.pages > 1) {
      pg += `<button type="button" data-p="${r.page - 1}" ${r.page <= 1 ? 'disabled' : ''}>‹</button>`;
      for (let i = Math.max(1, r.page - 3); i <= Math.min(r.pages, r.page + 3); i++) pg += `<button type="button" data-p="${i}" ${i === r.page ? 'aria-current="page"' : ''}>${i}</button>`;
      pg += `<button type="button" data-p="${r.page + 1}" ${r.page >= r.pages ? 'disabled' : ''}>›</button>`;
    }
    $('#log-pager').innerHTML = pg;
  } catch (err) {
    toast(err.message, 'error');
  }
}

$('#log-pager').addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (b && !b.disabled) { f.page = Number(b.dataset.p); load(); } });
$('#log-filters').addEventListener('submit', (e) => {
  e.preventDefault();
  Object.assign(f, { action: e.target.action.value, from: e.target.from.value, to: e.target.to.value, q: e.target.q.value.trim(), page: 1 });
  load();
});

await boot({ requireRole: ['admin', 'director'] });
await renderActors();
load();
onLangChange(() => { renderActors(); load(); });
