import { boot, api, t, loc, esc, $, ICONS, cardHtml, reveal, onLangChange, siteText, reducedMotion, state } from '../core.js';
import { sceneSvg } from '../scenes.js';

let slides = [];
// Если в базе нет ни одного активного слайда, показываем один запасной, чтобы шапка не была пустой
let useFallback = false;
const fallbackSlides = () => [{
  id: 0, scene: 'arc', link: '/catalog.html',
  [`title_${state.lang}`]: 'ZONART IMOBILIARE', [`subtitle_${state.lang}`]: t('brand.tagline'), [`cta_${state.lang}`]: t('nav.all'),
}];
let current = 0;
let timer = null;
const INTERVAL = 6000;

function renderSlides() {
  if (useFallback) { slides = fallbackSlides(); current = 0; }
  const single = slides.length <= 1;
  ['#hero-prev', '#hero-next', '#hero-dots', '#hero-count'].forEach((sel) => { $(sel).hidden = single; });
  const track = $('#hero-track');
  track.innerHTML = slides.map((s, i) => `
    <article class="slide${i === current ? ' is-active' : ''}" aria-roledescription="slide" aria-label="${i + 1} / ${slides.length}" ${i === current ? '' : 'aria-hidden="true"'}>
      ${s.has_image ? `<img class="slide-img" src="/api/slides/${s.id}/image?v=${s.v}" alt="" ${i === 0 ? '' : 'loading="lazy"'}>` : sceneSvg(s.scene)}
      <div class="slide-copy">
        <h2>${esc(loc(s, 'title'))}</h2>
        <p>${esc(loc(s, 'subtitle'))}</p>
        ${loc(s, 'cta') ? `<a class="btn" href="${esc(s.link)}" ${i === current ? '' : 'tabindex="-1"'}>${esc(loc(s, 'cta'))}</a>` : ''}
      </div>
    </article>`).join('');
  $('#hero-dots').innerHTML = slides.map((_, i) =>
    `<button class="hero-dot" type="button" data-i="${i}" aria-label="${esc(t('slider.goto'))} ${i + 1}" aria-current="${i === current}"><span></span></button>`).join('');
  $('#hero-prev').innerHTML = ICONS.prev;
  $('#hero-next').innerHTML = ICONS.next;
  updateCount();
}

function updateCount() {
  $('#hero-count').textContent = `${String(current + 1).padStart(2, '0')} / ${String(slides.length).padStart(2, '0')}`;
}

function go(i) {
  if (!slides.length) return;
  current = (i + slides.length) % slides.length;
  document.querySelectorAll('.slide').forEach((el, k) => {
    const on = k === current;
    el.classList.toggle('is-active', on);
    if (on) el.removeAttribute('aria-hidden'); else el.setAttribute('aria-hidden', 'true');
    el.querySelectorAll('a').forEach((a) => { if (on) a.removeAttribute('tabindex'); else a.setAttribute('tabindex', '-1'); });
  });
  document.querySelectorAll('.hero-dot').forEach((d, k) => d.setAttribute('aria-current', String(k === current)));
  updateCount();
  restart();
}

function restart() {
  clearInterval(timer);
  if (document.hidden || slides.length <= 1) return;
  timer = setInterval(() => go(current + 1), INTERVAL);
}

function bindSlider() {
  $('#hero-prev').addEventListener('click', () => go(current - 1));
  $('#hero-next').addEventListener('click', () => go(current + 1));
  $('#hero-dots').addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) go(Number(b.dataset.i)); });
  const hero = $('#hero');
  hero.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') go(current - 1); if (e.key === 'ArrowRight') go(current + 1); });
  hero.addEventListener('mouseenter', () => clearInterval(timer));
  hero.addEventListener('mouseleave', restart);
  hero.addEventListener('focusin', () => clearInterval(timer));
  hero.addEventListener('focusout', restart);
  document.addEventListener('visibilitychange', restart);
  // Свайп
  let x0 = null, y0 = null;
  hero.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  hero.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    const dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) go(current + (dx < 0 ? 1 : -1));
    x0 = null;
  });
}

function renderQuickSearch() {
  const deal = $('#qs-deal'), type = $('#qs-type');
  const dv = deal.value, tv = type.value;
  deal.innerHTML = ['sale', 'rent'].map((d) => `<option value="${d}">${esc(t(`deal.${d}`))}</option>`).join('');
  type.innerHTML = `<option value="">${esc(t('cat.any'))}</option>` + ['apartment', 'house', 'commercial', 'land'].map((x) => `<option value="${x}">${esc(t(`types.${x}`))}</option>`).join('');
  if (dv) deal.value = dv;
  if (tv) type.value = tv;
  $('#intro-title').textContent = siteText('home_intro_title', t('brand.tagline'));
  $('#intro-body').textContent = siteText('home_intro_body');
}

let featured = [];
function renderFeatured() {
  $('#featured').innerHTML = featured.map((l, i) => cardHtml(l, { delay: i * 80 })).join('');
  reveal($('#featured'));
}

$('#quick-search').addEventListener('submit', (e) => {
  // пустые поля не попадают в адрес
  [...e.target.elements].forEach((el) => { if (el.name && !el.value) el.disabled = true; });
  setTimeout(() => [...e.target.elements].forEach((el) => { el.disabled = false; }), 0);
});

// Пока нет данных — фон первого слайда (если сервер не подставил фото), чтобы шапка не была пустой
if (!$('#hero-track').children.length) $('#hero-track').innerHTML = `<article class="slide is-active">${sceneSvg('arc')}</article>`;
// Данные запрашиваются сразу, параллельно с загрузкой шапки и словарей
const data = Promise.all([api('GET', '/api/slides'), api('GET', '/api/listings?per_page=6')]);
data.catch(() => {});
await boot();
renderQuickSearch();
try {
  const [s, f] = await data;
  slides = s.items;
  featured = f.items;
  useFallback = slides.length === 0;
} catch (err) {
  useFallback = true;
  $('#featured').innerHTML = `<div class="empty">${esc(err.message)}</div>`;
}
renderSlides();
bindSlider();
renderFeatured();
if (!reducedMotion()) restart();

onLangChange(() => { renderSlides(); renderQuickSearch(); renderFeatured(); });
