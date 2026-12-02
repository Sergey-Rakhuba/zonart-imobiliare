import { boot, t, esc, $, siteText, renderRich, money, onLangChange, qs, reveal } from '../core.js';

const PAGES = { about: 'nav.about', services: 'nav.services', mortgage: 'nav.mortgage', blog: 'nav.blog' };
const key = PAGES[qs().get('p')] ? qs().get('p') : 'about';
const calc = { price: 90000, down: 20, rate: 8.5, years: 20 };

function monthly() {
  const loan = calc.price * (1 - calc.down / 100);
  const r = calc.rate / 100 / 12;
  const n = calc.years * 12;
  const pay = r ? (loan * r) / (1 - (1 + r) ** -n) : loan / n;
  return { loan, pay };
}

function render() {
  document.title = `${t(PAGES[key])} — ZONART IMOBILIARE`;
  const side = key === 'mortgage'
    ? `<form class="panel reveal" id="calc" style="--d:120ms">
        <h2>${esc(t('mort.calc'))}</h2>
        ${[['price', 'mort.price', 5000, 0, 5000000], ['down', 'mort.down', 1, 0, 90], ['rate', 'mort.rate', 0.1, 0, 30], ['years', 'mort.years', 1, 1, 35]]
          .map(([n, l, step, min, max]) => `<div class="field"><label for="c-${n}">${esc(t(l))}</label><input class="input" id="c-${n}" name="${n}" type="number" step="${step}" min="${min}" max="${max}" value="${calc[n]}"></div>`).join('')}
        <div class="muted small">${esc(t('mort.monthly'))}</div><div class="calc-out" id="c-out" aria-live="polite"></div>
        <div class="muted small" id="c-loan"></div></form>`
    : `<aside class="panel reveal" style="--d:120ms"><h3>${esc(t('ct.title'))}</h3>
        <p><a href="tel:${esc(siteText('contact_phone').replace(/\s/g, ''))}">${esc(siteText('contact_phone'))}</a><br>
        <a href="mailto:${esc(siteText('contact_email'))}">${esc(siteText('contact_email'))}</a></p>
        <p class="muted">${esc(siteText('contact_address'))}<br>${esc(siteText('contact_hours'))}</p>
        <a class="btn btn--ghost btn--sm" href="/contacts.html">${esc(t('ct.form'))}</a></aside>`;
  $('#page-root').innerHTML = `<article class="prose reveal">${renderRich(siteText(`page_${key}`, `## ${t(PAGES[key])}`)).replace('<h2>', '<h1>').replace('</h2>', '</h1>')}</article>${side}`;
  const form = $('#calc');
  if (form) {
    const upd = () => {
      ['price', 'down', 'rate', 'years'].forEach((n) => { const v = Number(form[n].value); if (Number.isFinite(v) && v >= 0) calc[n] = v; });
      const { loan, pay } = monthly();
      $('#c-out').textContent = money(Math.round(pay), 'EUR');
      $('#c-loan').textContent = `${t('mort.loan')}: ${money(Math.round(loan), 'EUR')}`;
    };
    form.addEventListener('input', upd);
    form.addEventListener('submit', (e) => e.preventDefault());
    upd();
  }
  reveal();
}

await boot();
render();
onLangChange(render);
