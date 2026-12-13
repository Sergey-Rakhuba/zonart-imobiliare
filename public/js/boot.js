/* Выполняется синхронно первым в <body>: тема, язык и прелоадер — до первой отрисовки, без мигания. */
(function () {
  var doc = document.documentElement;
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* приватный режим */ } },
  };

  // ---- Тема ----
  var theme = store.get('zonart.theme');
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  doc.setAttribute('data-theme', theme);

  // ---- Переходы между страницами (View Transitions) ----
  // Если посетитель кликнул дальше раньше, чем закончилась анимация, браузер прерывает её
  // и пишет в консоль необработанную ошибку AbortError. Это нормально — гасим её.
  var quiet = function (e) {
    var vt = e.viewTransition;
    if (!vt) return;
    [vt.ready, vt.finished, vt.updateCallbackDone].forEach(function (p) { if (p && p.catch) p.catch(function () {}); });
  };
  window.addEventListener('pagereveal', quiet);
  window.addEventListener('pageswap', quiet);

  // ---- Язык: сохранённый выбор, иначе язык браузера ----
  var lang = store.get('zonart.lang');
  // Ссылка из рекламного поста несёт язык поста (?lang=ru), если посетитель язык ещё не выбирал
  if (['ro', 'ru', 'en'].indexOf(lang) < 0) {
    var q = /[?&]lang=(ro|ru|en)\b/.exec(location.search);
    if (q) lang = q[1];
  }
  if (['ro', 'ru', 'en'].indexOf(lang) < 0) {
    var langs = (navigator.languages || [navigator.language || 'ro']).map(function (l) { return String(l).slice(0, 2).toLowerCase(); });
    lang = 'ro';
    for (var i = 0; i < langs.length; i++) { if (['ro', 'ru', 'en'].indexOf(langs[i]) >= 0) { lang = langs[i]; break; } }
  }
  doc.setAttribute('lang', lang);
  document.cookie = 'lang=' + lang + '; path=/; max-age=31536000; samesite=lax';

  // ---- Логотип (вектор по мотивам логотипа владельца) ----
  var uid = 0;
  window.zonartLogo = function (variant, opts) {
    uid += 1;
    var s = 'zl' + uid;
    var shine = opts && opts.shine && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var defs =
      '<defs>' +
      '<linearGradient id="' + s + 'm" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" style="stop-color:var(--logo-metal-1)"/><stop offset=".45" style="stop-color:var(--logo-metal-2)"/>' +
      '<stop offset=".55" style="stop-color:var(--logo-metal-3)"/><stop offset="1" style="stop-color:var(--logo-metal-1)"/></linearGradient>' +
      '<linearGradient id="' + s + 'g" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0" style="stop-color:var(--gold-deep)"/><stop offset=".5" style="stop-color:var(--gold-light)"/><stop offset="1" style="stop-color:var(--gold-deep)"/></linearGradient>' +
      (shine
        ? '<linearGradient id="' + s + 's" gradientUnits="userSpaceOnUse" x1="-160" y1="0" x2="-40" y2="60">' +
          '<stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".95"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>' +
          '<animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="620 0" dur="1.7s" begin="0.3s" repeatCount="indefinite"/></linearGradient>'
        : '') +
      '</defs>';
    function mark(metal, gold, win) {
      return '<path d="M24 56 C 6 46, 16 18, 58 13" fill="none" stroke="' + gold + '" stroke-width="4.5" stroke-linecap="round"/>' +
        '<path d="M28 50 L60 20 L94 50" fill="none" stroke="' + metal + '" stroke-width="8" stroke-linejoin="miter" stroke-linecap="square"/>' +
        '<path d="M40 50 L60 31 L82 50" fill="none" stroke="' + metal + '" stroke-width="3" opacity=".75"/>' +
        '<rect x="78" y="24" width="7" height="14" fill="' + metal + '"/>' +
        '<g ' + win + '><rect x="55" y="38" width="4.4" height="4.4"/><rect x="60.6" y="38" width="4.4" height="4.4"/>' +
        '<rect x="55" y="43.6" width="4.4" height="4.4"/><rect x="60.6" y="43.6" width="4.4" height="4.4"/></g>';
    }
    var M = 'url(#' + s + 'm)', Gd = 'url(#' + s + 'g)', S = 'url(#' + s + 's)';
    var winStyle = 'style="fill:var(--logo-window)"';
    if (variant === 'mark') {
      return '<svg class="logo logo--mark" viewBox="0 0 120 64" role="img" aria-label="ZONART IMOBILIARE">' + defs + mark(M, Gd, winStyle) + '</svg>';
    }
    if (variant === 'full') {
      var full = function (metal, gold, win, tag) {
        return '<g transform="translate(110 0) scale(1.5)">' + mark(metal, gold, win) + '</g>' +
          '<text x="200" y="150" text-anchor="middle" class="logo-word" font-size="50" fill="' + metal + '">ZONΛRT</text>' +
          '<text x="200" y="185" text-anchor="middle" class="logo-sub" font-size="20" letter-spacing="9" fill="' + metal + '">IMOBILIARE</text>' +
          '<line x1="40" y1="212" x2="108" y2="212" stroke="' + gold + '" stroke-width="1.2"/>' +
          '<line x1="292" y1="212" x2="360" y2="212" stroke="' + gold + '" stroke-width="1.2"/>' +
          '<text x="200" y="216" text-anchor="middle" class="logo-tag" font-size="11" letter-spacing="3.5" ' + tag + '>PROPRIETĂȚI PREMIUM</text>';
      };
      return '<svg class="logo logo--full" viewBox="0 0 400 230" role="img" aria-label="ZONART IMOBILIARE — Proprietăți Premium">' + defs +
        full(M, Gd, winStyle, 'style="fill:var(--logo-tag)"') +
        (shine ? '<g aria-hidden="true" style="mix-blend-mode:screen">' + full(S, S, 'fill="' + S + '"', 'fill="' + S + '"') + '</g>' : '') +
        '</svg>';
    }
    return '<svg class="logo logo--compact" viewBox="0 0 300 64" role="img" aria-label="ZONART IMOBILIARE">' + defs + mark(M, Gd, winStyle) +
      '<text x="118" y="36" class="logo-word" font-size="27" fill="' + M + '">ZONΛRT</text>' +
      '<text x="119" y="55" class="logo-sub" font-size="11.2" letter-spacing="5.6" fill="' + M + '">IMOBILIARE</text></svg>';
  };

  // ---- Прелоадер: при первом заходе за сеанс ----
  // Сценарий (~8 с): в центре по очереди всплывают слова «Мы — работаем — Надежно! — Удобно! — Быстро!»,
  // затем логотип проявляется из тумана. Клик или любая клавиша — пропустить.
  // При «уменьшить движение» в системе — статичный логотип с подписью, 1,8 с.
  var seen = false;
  try { seen = sessionStorage.getItem('zonart.preloaded') === '1'; } catch (e) { /* ignore */ }
  if (seen || /[?&]nopreload=1/.test(location.search)) { doc.classList.add('no-preloader'); return; }
  try { sessionStorage.setItem('zonart.preloaded', '1'); } catch (e) { /* ignore */ }

  var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var WORD_START = 300, WORD_MS = 1050, LOGO_AT = 5400, LOGO_MS = 1800, FOG_MS = 2800;
  var MIN_MS = reduced ? 1800 : 8000, SAFETY_MS = 12000;

  var words = {
    ro: ['Noi', 'lucrăm', 'Sigur!', 'Comod!', 'Rapid!'],
    ru: ['Мы', 'работаем', 'Надежно!', 'Удобно!', 'Быстро!'],
    en: ['We', 'work', 'Reliably!', 'Conveniently!', 'Fast!'],
  }[lang];
  var phrase = words[0] + ' ' + words[1] + ' — ' + words.slice(2).join(' ');
  var label = { ro: 'Se încarcă', ru: 'Загрузка', en: 'Loading' }[lang];

  var start = Date.now();
  var el = document.createElement('div');
  el.id = 'preloader';
  if (reduced) el.className = 'is-static';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.style.cssText = '--word-ms:' + WORD_MS + 'ms;--logo-at:' + LOGO_AT + 'ms;--logo-ms:' + LOGO_MS + 'ms;--fog-ms:' + FOG_MS + 'ms;--total:' + MIN_MS + 'ms';
  var wordsHtml = words.map(function (w, i) {
    return '<span class="pre-word' + (i > 1 ? ' is-accent' : '') + '" style="--d:' + (WORD_START + i * WORD_MS) + 'ms">' + w + '</span>';
  }).join('');
  el.innerHTML =
    '<div class="pre-stage">' +
      '<div class="pre-center">' +
        '<div class="pre-fog" aria-hidden="true"><i></i><i></i><i></i></div>' +
        '<div class="pre-logo">' + window.zonartLogo('full', { shine: true }) + '</div>' +
        '<div class="pre-words" aria-hidden="true">' + wordsHtml + '</div>' +
      '</div>' +
      '<p class="pre-static" aria-hidden="true">' + phrase + '</p>' +
      '<div class="pre-bar" aria-hidden="true"><span></span></div>' +
      '<span class="visually-hidden">' + label + '. ' + phrase + '</span>' +
    '</div>' +
    '<svg class="pre-arc" viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true"><path d="M-20 190 Q 500 -40 1020 190" /></svg>';
  document.body.insertBefore(el, document.body.firstChild);
  doc.classList.add('is-preloading');

  var done = false;
  function skip(e) {
    // Tab оставляем для навигации; остальные клавиши и клик закрывают заставку
    if (e && e.type === 'keydown' && e.key === 'Tab') return;
    hide();
  }
  function hide() {
    if (done) return;
    done = true;
    document.removeEventListener('pointerdown', skip, true);
    document.removeEventListener('keydown', skip, true);
    el.classList.add('is-done');
    doc.classList.remove('is-preloading');
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 700);
  }
  document.addEventListener('pointerdown', skip, true);
  document.addEventListener('keydown', skip, true);
  window.addEventListener('load', function () {
    setTimeout(hide, Math.max(0, MIN_MS - (Date.now() - start)));
  });
  setTimeout(hide, SAFETY_MS);
})();
