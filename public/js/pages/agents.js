import { boot, api, t, esc, $, reveal, onLangChange, initials, ICONS, socialLinks } from '../core.js';

let agents = null;
let loadError = '';

function agentCard(a, i) {
  // Полоса из трёх последних объектов агента; если фото меньше — пустые ячейки остаются тёмными
  const strip = [0, 1, 2].map((k) => (a.previews[k]
    ? `<img src="/api/photos/${a.previews[k]}?size=thumb" alt="" loading="lazy" width="640" height="480">`
    : '<span class="agent-strip-ph"></span>')).join('');
  const phone = a.phone ? `${a.phone_code} ${a.phone}` : '';
  const stats = [['ag.total', a.listings], ['deal.sale', a.sale], ['deal.rent', a.rent]]
    .map(([k, n]) => `<div><dt>${esc(t(k))}</dt><dd>${n}</dd></div>`).join('');
  const action = a.listings
    ? `<a class="btn btn--sm" href="/catalog.html?agent=${a.id}">${esc(t('ag.view'))} (${a.listings})</a>`
    : `<span class="muted small">${esc(t('ag.none'))}</span>`;
  return `<article class="agent-card reveal" style="--d:${(i % 3) * 80}ms" aria-labelledby="ag-${a.id}">
    <div class="agent-strip" aria-hidden="true">${strip}</div>
    <div class="agent-body">
      <div class="agent-mono" aria-hidden="true">${esc(initials(a.full_name))}</div>
      <h2 class="agent-name" id="ag-${a.id}">${esc(a.full_name)}</h2>
      <p class="agent-role">${esc(t('ag.role'))}</p>
      ${socialLinks(a.socials, a.full_name, 'socials agent-socials')}
      <dl class="agent-stats">${stats}</dl>
      ${a.districts.length ? `<p class="agent-districts"><span class="muted">${esc(t('ag.districts'))}:</span> ${a.districts.map(esc).join(', ')}</p>` : ''}
      <div class="agent-actions">${action}
        ${phone ? `<a class="btn btn--ghost btn--sm agent-call" href="tel:${esc(phone.replace(/\s/g, ''))}" aria-label="${esc(t('ag.call'))}: ${esc(phone)}">${ICONS.phone}<span>${esc(phone)}</span></a>` : ''}
      </div>
    </div>
  </article>`;
}

function render() {
  document.title = `${t('ag.title')} — ZONART IMOBILIARE`;
  const root = $('#agents');
  if (loadError) { root.innerHTML = `<div class="empty" style="grid-column:1/-1">${esc(loadError)}</div>`; return; }
  if (!agents) { root.innerHTML = Array.from({ length: 3 }, () => '<div class="skeleton"></div>').join(''); return; }
  root.innerHTML = agents.length
    ? agents.map(agentCard).join('')
    : `<div class="empty" style="grid-column:1/-1">${esc(t('ag.empty'))}</div>`;
  root.setAttribute('aria-busy', 'false');
  reveal(root);
}

await boot();
render();
try {
  agents = (await api('GET', '/api/agents')).items;
} catch (err) {
  loadError = err.message;
}
render();
onLangChange(render);
