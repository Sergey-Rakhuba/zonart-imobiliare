import { boot, api, t, esc, $, cardHtml, reveal, onLangChange, qs, renderChrome, initials, socialLinks } from '../core.js';

const form = $('#filters');
let districts = [];
let last = null;
// Карточка агента для плашки «Объекты агента»: { id, data } — грузим один раз на агента
let agentInfo = { id: null, data: null };

function params() {
  const p = qs();
  return {
    deal: p.get('deal') || '', type: p.get('type') || '', district: p.get('district') || '', rooms: p.get('rooms') || '',
    price_min: p.get('price_min') || '', price_max: p.get('price_max') || '', new: p.get('new') || '', sort: p.get('sort') || 'new',
    page: Number(p.get('page') || 1), agent: /^\d{1,10}$/.test(p.get('agent') || '') ? p.get('agent') : '',
  };
}

function options() {
  const p = params();
  const opt = (v, label, sel) => `<option value="${esc(v)}"${String(sel) === String(v) ? ' selected' : ''}>${esc(label)}</option>`;
  $('#f-deal').innerHTML = opt('', t('cat.any'), p.deal) + ['sale', 'rent'].map((d) => opt(d, t(`deal.${d}`), p.deal)).join('');
  $('#f-type').innerHTML = opt('', t('cat.any'), p.type) + ['apartment', 'house', 'commercial', 'land'].map((x) => opt(x, t(`types.${x}`), p.type)).join('');
  $('#f-district').innerHTML = opt('', t('cat.any'), p.district) + districts.map((d) => opt(d.district, `${d.district} (${d.n})`, p.district)).join('');
  $('#f-rooms').innerHTML = opt('', t('cat.any'), p.rooms) + ['1', '2', '3', '4'].map((r) => opt(r, r === '4' ? '4+' : r, p.rooms)).join('');
  $('#f-sort').innerHTML = ['new', 'price_asc', 'price_desc', 'area_desc'].map((s) => opt(s, t(`sort.${s}`), p.sort)).join('');
  $('#f-pmin').value = p.price_min;
  $('#f-pmax').value = p.price_max;
  $('#f-new').checked = p.new === '1';
  // Заголовок отражает выбранную сделку и тип
  const parts = [];
  if (p.deal) parts.push(t(`deal.${p.deal}`));
  if (p.type) parts.push(t(`types.${p.type}`).toLowerCase());
  if (p.new === '1') parts.push(t('nav.new').toLowerCase());
  const base = parts.length ? parts.join(' · ').replace(/^./, (c) => c.toUpperCase()) : t('cat.title');
  $('#cat-title').textContent = p.agent && agentInfo.data ? `${t('ag.collection')}: ${agentInfo.data.full_name}` : base;
  document.title = `${$('#cat-title').textContent} — ZONART IMOBILIARE`;
}

function navigate(next) {
  const p = new URLSearchParams();
  Object.entries(next).forEach(([k, v]) => { if (v !== '' && v !== null && v !== undefined && !(k === 'page' && Number(v) === 1) && !(k === 'sort' && v === 'new')) p.set(k, v); });
  history.pushState(null, '', `/catalog.html${p.toString() ? `?${p}` : ''}`);
  load();
}

async function loadAgent(id) {
  if (agentInfo.id === id) return;
  agentInfo = { id, data: null };
  if (!id) return;
  try { agentInfo.data = await api('GET', `/api/agents/${id}`); } catch { agentInfo.data = null; }
}

function agentBanner() {
  const box = $('#agent-banner');
  const a = agentInfo.data;
  if (!params().agent || !a) { box.hidden = true; box.innerHTML = ''; return; }
  const phone = a.phone ? `${a.phone_code} ${a.phone}` : '';
  box.hidden = false;
  box.className = 'agent-banner';
  box.innerHTML = `<div class="agent-mono" aria-hidden="true">${esc(initials(a.full_name))}</div>
    <div class="agent-banner-text"><div class="muted">${esc(t('ag.role'))}</div>
      <div class="agent-banner-name">${esc(a.full_name)}</div>
      ${phone ? `<a href="tel:${esc(phone.replace(/\s/g, ''))}">${esc(phone)}</a>` : ''}
      ${socialLinks(a.socials, a.full_name, 'socials socials--sm')}</div>
    <div class="agent-banner-links"><a href="/agents.html">${esc(t('ag.all_agents'))}</a>
      <a href="/catalog.html">${esc(t('ag.all_listings'))}</a></div>`;
}

async function load() {
  await loadAgent(params().agent);
  options();
  agentBanner();
  renderChrome();
  const p = params();
  const res = $('#results');
  res.setAttribute('aria-busy', 'true');
  if (!last) res.innerHTML = Array.from({ length: 6 }, () => '<div class="skeleton"></div>').join('');
  else res.style.opacity = '.45';
  const q = new URLSearchParams();
  Object.entries(p).forEach(([k, v]) => { if (v) q.set(k, v); });
  q.set('per_page', '9');
  try {
    last = await api('GET', `/api/listings?${q}`);
    res.style.opacity = '';
    res.innerHTML = last.items.length
      ? last.items.map((l, i) => cardHtml(l, { delay: (i % 3) * 70 })).join('')
      : `<div class="empty" style="grid-column:1/-1">${esc(t('cat.empty'))}<br><br><button class="btn btn--ghost btn--sm" type="button" id="empty-reset">${esc(t('cat.reset'))}</button></div>`;
    $('#empty-reset')?.addEventListener('click', () => navigate({ agent: params().agent }));
    $('#found').textContent = `${t('cat.found')}: ${last.total}`;
    pager();
    reveal(res);
  } catch (err) {
    res.style.opacity = '';
    res.innerHTML = `<div class="empty" style="grid-column:1/-1">${esc(err.message)}</div>`;
  } finally {
    res.setAttribute('aria-busy', 'false');
  }
}

function pager() {
  const nav = $('#pager');
  if (!last || last.pages <= 1) { nav.innerHTML = ''; return; }
  const b = (page, label, opts = {}) => `<button type="button" data-page="${page}" ${opts.cur ? 'aria-current="page"' : ''} ${opts.dis ? 'disabled' : ''} ${opts.aria ? `aria-label="${esc(opts.aria)}"` : ''}>${label}</button>`;
  let html = b(last.page - 1, '‹', { dis: last.page <= 1, aria: t('cat.prev') });
  for (let i = 1; i <= last.pages; i++) {
    if (i === 1 || i === last.pages || Math.abs(i - last.page) <= 1) html += b(i, i, { cur: i === last.page, aria: `${t('cat.page')} ${i}` });
    else if (Math.abs(i - last.page) === 2) html += '<span aria-hidden="true">…</span>';
  }
  html += b(last.page + 1, '›', { dis: last.page >= last.pages, aria: t('cat.next') });
  nav.innerHTML = html;
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const fd = new FormData(form);
  const next = Object.fromEntries(fd.entries());
  next.new = $('#f-new').checked ? '1' : '';
  next.sort = $('#f-sort').value;
  next.agent = params().agent;
  navigate(next);
  if (window.innerWidth <= 640) { form.classList.add('is-collapsed'); $('#filters-toggle').setAttribute('aria-expanded', 'false'); }
});
form.addEventListener('reset', (e) => { e.preventDefault(); navigate({ agent: params().agent }); });
$('#f-sort').addEventListener('change', () => navigate({ ...params(), sort: $('#f-sort').value, page: 1 }));
$('#pager').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-page]');
  if (!btn || btn.disabled) return;
  navigate({ ...params(), page: btn.dataset.page });
  $('#cat-title').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
$('#filters-toggle').addEventListener('click', (e) => {
  const open = form.classList.toggle('is-collapsed') === false;
  e.currentTarget.setAttribute('aria-expanded', String(open));
});
window.addEventListener('popstate', load);

await boot();
try { districts = (await api('GET', '/api/districts')).items; } catch { districts = []; }
load();
onLangChange(() => { last = null; load(); });
// Меню слева меняет адрес — перерисовываем без перезагрузки, если ссылка ведёт на каталог
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/catalog.html"]');
  if (!a || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  history.pushState(null, '', a.getAttribute('href'));
  document.body.classList.remove('nav-open');
  document.querySelectorAll('.nav-item.is-open').forEach((x) => x.classList.remove('is-open'));
  load();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}, true);
