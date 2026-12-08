import {
  boot, api, t, loc, esc, $, $$, tabs, modal, toast, busy, showErrors, clearErrors, setFieldError, money, fmtDate, locale,
  confirmDialog, onLangChange, ICONS,
} from '../core.js';
import { openPromote } from '../promo-ui.js';

const LEAD_KINDS = ['presentation', 'consultation', 'buy'];
const EVENT_KINDS = ['presentation', 'consultation', 'buy', 'showing', 'meeting', 'other'];
let currentTab = 'tasks';

// ===================== Задачи =====================
async function renderTasks() {
  const p = $('#p-tasks');
  const { items, counts } = await api('GET', '/api/agent/leads?status=new');
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const pill = $('#tasks-count');
  pill.hidden = !total;
  pill.textContent = total;
  p.innerHTML = `<div class="board">${LEAD_KINDS.map((k) => {
    const list = items.filter((x) => x.kind === k);
    return `<div class="board-col"><h3><span>${esc(t(`kind.${k}`))}</span><span class="count-pill">${list.length}</span></h3>
      ${list.length ? list.map((l) => `<button class="todo k-${k}" type="button" data-lead="${l.id}">
          <strong>${esc(l.name)}</strong><span>${esc(l.phone)}</span>
          <span>${esc(loc(l, 'title') || '—')}</span><span>${esc(fmtDate(l.created_at))}</span></button>`).join('')
        : `<p class="muted small">${esc(t('ag.empty_tasks'))}</p>`}
    </div>`;
  }).join('')}</div>`;
  p.querySelectorAll('[data-lead]').forEach((b) => b.addEventListener('click', () => openLead(items.find((x) => String(x.id) === b.dataset.lead))));
}

function dateInputs({ date = '', time = '10:00', duration = 60, minDate = '' } = {}) {
  return `<div class="grid-3">
    <div class="field"><label for="ev-date">${esc(t('ag.date'))}<span class="req">*</span></label><input class="input" id="ev-date" name="date" type="date" required value="${esc(date)}"${minDate ? ` min="${esc(minDate)}"` : ''}></div>
    <div class="field"><label for="ev-time">${esc(t('ag.time'))}<span class="req">*</span></label><input class="input" id="ev-time" name="time" type="time" required value="${esc(time)}"></div>
    <div class="field"><label for="ev-dur">${esc(t('ag.duration'))}<span class="req">*</span></label><input class="input" id="ev-dur" name="duration_min" type="number" min="5" max="1440" step="5" required value="${duration}"></div>
  </div>`;
}

const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const isoTime = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Дата и время из формы → ISO с учётом часового пояса браузера. */
function startsAt(form, errs) {
  const date = form.date.value, time = form.time.value;
  if (!date) errs.date = t('f.required');
  if (!time) errs.time = t('f.required');
  if (!date || !time) return null;
  return new Date(`${date}T${time}`).toISOString();
}

function openLead(lead) {
  const form = document.createElement('form');
  form.noValidate = true;
  const tomorrow = new Date(Date.now() + 864e5);
  form.innerHTML = `
    <dl class="specs" style="margin-bottom:16px">
      <div><dt>${esc(t('lead.name'))}</dt><dd>${esc(lead.name)}</dd></div>
      <div><dt>${esc(t('lead.phone'))}</dt><dd><a href="tel:${esc(lead.phone.replace(/\s/g, ''))}">${esc(lead.phone)}</a></dd></div>
      <div><dt>${esc(t('ag.listing'))}</dt><dd>${lead.listing_id ? `<a href="/listing.html?id=${lead.listing_id}" target="_blank" rel="noopener">${esc(loc(lead, 'title'))}</a>` : '—'}</dd></div>
      <div><dt>${esc(t('logs.date'))}</dt><dd>${esc(fmtDate(lead.created_at))}</dd></div>
    </dl>
    ${lead.message ? `<p class="desc">${esc(lead.message)}</p>` : ''}
    <div class="field"><label for="ld-comment">${esc(t('ag.comment'))}<span class="req">*</span></label><textarea class="textarea" id="ld-comment" name="comment" required maxlength="2000"></textarea></div>
    ${dateInputs({ date: isoDate(tomorrow) })}
    <div class="modal-actions">
      <button class="btn btn--ghost" type="button" data-reject>${esc(t('ag.reject'))}</button>
      <button class="btn" type="submit">${esc(t('ag.to_calendar'))}</button>
    </div>`;
  const m = modal({ title: `${t('ag.lead_title')} #${lead.id} · ${t(`kind.${lead.kind}`)}`, body: form });
  const commentOk = () => {
    if (!form.comment.value.trim()) { setFieldError(form, 'comment', t('f.required')); form.comment.focus(); return false; }
    return true;
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const errs = {};
    const s = startsAt(form, errs);
    if (!commentOk()) return;
    if (Object.keys(errs).length) return Object.entries(errs).forEach(([k, v]) => setFieldError(form, k, v));
    const btn = form.querySelector('[type=submit]');
    busy(btn, true);
    try {
      await api('POST', `/api/agent/leads/${lead.id}/schedule`, { comment: form.comment.value, starts_at: s, duration_min: Number(form.duration_min.value) });
      m.close();
      toast(t('f.saved'), 'ok');
      renderTasks();
    } catch (err) {
      showErrors(form, err);
      busy(btn, false);
    }
  });
  form.querySelector('[data-reject]').addEventListener('click', async (e) => {
    clearErrors(form);
    if (!commentOk()) return;
    busy(e.currentTarget, true);
    try {
      await api('POST', `/api/agent/leads/${lead.id}/reject`, { comment: form.comment.value });
      m.close();
      toast(t('status.rejected'), 'ok');
      renderTasks();
    } catch (err) {
      showErrors(form, err);
      busy(e.currentTarget, false);
    }
  });
}

// ===================== Календарь =====================
const cal = { month: new Date(new Date().getFullYear(), new Date().getMonth(), 1), kind: '', status: '' };

async function renderCalendar() {
  const p = $('#p-calendar');
  const first = cal.month;
  const start = new Date(first);
  const dow = (first.getDay() + 6) % 7; // неделя с понедельника
  start.setDate(1 - dow);
  const end = new Date(start);
  end.setDate(start.getDate() + 42);
  const q = new URLSearchParams({ from: start.toISOString(), to: end.toISOString() });
  if (cal.kind) q.set('kind', cal.kind);
  if (cal.status) q.set('status', cal.status);
  const { items } = await api('GET', `/api/agent/events?${q}`);
  const title = new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric' }).format(first);
  const dows = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(new Date(2024, 0, 1 + i)));
  const today = isoDate(new Date());
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const key = isoDate(d);
    const evs = items.filter((e) => isoDate(new Date(e.starts_at)) === key);
    cells += `<div class="cal-day${d.getMonth() !== first.getMonth() ? ' is-other' : ''}${key === today ? ' is-today' : ''}">
      <span class="cal-num">${d.getDate()}</span>
      ${evs.map((e) => `<button class="cal-ev k-${e.kind} is-${e.status}" type="button" data-ev="${e.id}" title="${esc(`${isoTime(new Date(e.starts_at))} ${e.title}`)}">
        ${esc(isoTime(new Date(e.starts_at)))} ${esc(e.title)}${e.reschedule_count ? ` · ${esc(t('ag.reschedule_n'))}${e.reschedule_count}` : ''}</button>`).join('')}
    </div>`;
  }
  p.innerHTML = `
    <div class="cal-head">
      <h2>${esc(title)}</h2>
      <button class="icon-btn" type="button" data-nav="-1" aria-label="${esc(t('cat.prev'))}">${ICONS.prev}</button>
      <button class="btn btn--ghost btn--sm" type="button" data-nav="0">${esc(t('ag.today'))}</button>
      <button class="icon-btn" type="button" data-nav="1" aria-label="${esc(t('cat.next'))}">${ICONS.next}</button>
      <select class="select" id="cal-kind" style="width:auto;min-height:38px" aria-label="${esc(t('ag.kind'))}">
        <option value="">${esc(t('ag.all_kinds'))}</option>${EVENT_KINDS.map((k) => `<option value="${k}"${cal.kind === k ? ' selected' : ''}>${esc(t(`kind.${k}`))}</option>`).join('')}</select>
      <select class="select" id="cal-status" style="width:auto;min-height:38px" aria-label="${esc(t('ag.status'))}">
        <option value="">${esc(t('ag.all_statuses'))}</option>${['planned', 'done', 'failed'].map((s) => `<option value="${s}"${cal.status === s ? ' selected' : ''}>${esc(t(`status.${s}`))}</option>`).join('')}</select>
      <button class="btn btn--sm" type="button" id="add-ev">${esc(t('ag.add_event'))}</button>
    </div>
    <div class="cal-grid">${dows.map((d) => `<div class="cal-dow">${esc(d)}</div>`).join('')}${cells}</div>
    <div class="legend">${EVENT_KINDS.map((k) => `<span class="k-${k}"><i></i>${esc(t(`kind.${k}`))}</span>`).join('')}</div>`;
  p.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => {
    const n = Number(b.dataset.nav);
    cal.month = n === 0 ? new Date(new Date().getFullYear(), new Date().getMonth(), 1) : new Date(cal.month.getFullYear(), cal.month.getMonth() + n, 1);
    renderCalendar();
  }));
  $('#cal-kind').addEventListener('change', (e) => { cal.kind = e.target.value; renderCalendar(); });
  $('#cal-status').addEventListener('change', (e) => { cal.status = e.target.value; renderCalendar(); });
  $('#add-ev').addEventListener('click', addEvent);
  p.querySelectorAll('[data-ev]').forEach((b) => b.addEventListener('click', () => openEvent(b.dataset.ev)));
}

function addEvent() {
  const form = document.createElement('form');
  form.noValidate = true;
  form.innerHTML = `
    <div class="grid-2">
      <div class="field"><label for="ae-kind">${esc(t('ag.kind'))}</label><select class="select" id="ae-kind" name="kind">${EVENT_KINDS.map((k) => `<option value="${k}">${esc(t(`kind.${k}`))}</option>`).join('')}</select></div>
      <div class="field"><label for="ae-title">${esc(t('ag.event_title'))}<span class="req">*</span></label><input class="input" id="ae-title" name="title" maxlength="200" required></div>
    </div>
    ${dateInputs({ date: isoDate(new Date()) })}
    <div class="field"><label for="ae-comment">${esc(t('ag.comment'))}</label><textarea class="textarea" id="ae-comment" name="comment" maxlength="2000"></textarea></div>
    <div class="modal-actions"><button class="btn" type="submit">${esc(t('f.save'))}</button></div>`;
  const m = modal({ title: t('ag.add_event'), body: form });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const errs = {};
    if (!form.title.value.trim()) errs.title = t('f.required');
    const s = startsAt(form, errs);
    if (Object.keys(errs).length) return Object.entries(errs).forEach(([k, v]) => setFieldError(form, k, v));
    try {
      await api('POST', '/api/agent/events', { kind: form.kind.value, title: form.title.value, starts_at: s, duration_min: Number(form.duration_min.value), comment: form.comment.value });
      m.close();
      renderCalendar();
    } catch (err) {
      showErrors(form, err);
    }
  });
}

async function openEvent(id) {
  const ev = await api('GET', `/api/agent/events/${id}`);
  const start = new Date(ev.starts_at);
  const closed = ev.status !== 'planned';
  // Для переноса подставляем текущее время записи, а если оно уже прошло — ближайший следующий час
  let moveDefault = start;
  if (start.getTime() <= Date.now()) { moveDefault = new Date(); moveDefault.setMinutes(0, 0, 0); moveDefault.setHours(moveDefault.getHours() + 1); }
  const body = document.createElement('div');
  body.innerHTML = `
    <p><span class="badge k-${ev.kind}" style="background:var(--k);color:#1a1408">${esc(t(`kind.${ev.kind}`))}</span>
      <span class="status-dot${ev.status === 'done' ? ' is-on' : ''}" style="margin-left:10px">${esc(t(`status.${ev.status}`))}</span>
      ${ev.reschedule_count ? `<span class="badge badge--gold" style="margin-left:10px">${esc(t('ag.reschedule_n'))}${ev.reschedule_count}</span>` : ''}</p>
    <dl class="specs">
      <div><dt>${esc(t('ag.date'))}</dt><dd>${esc(fmtDate(ev.starts_at, { dateStyle: 'full', timeStyle: 'short' }))}</dd></div>
      <div><dt>${esc(t('ag.duration'))}</dt><dd>${ev.duration_min}</dd></div>
    </dl>
    ${ev.comment ? `<p class="desc" style="margin-top:12px">${esc(ev.comment)}</p>` : ''}
    ${ev.result_comment ? `<p><strong>${esc(t('ag.result'))}:</strong> ${esc(ev.result_comment)}</p>` : ''}
    ${ev.reschedules.length ? `<h3 style="margin-top:16px">${esc(t('ag.history'))}</h3><ol class="history">${ev.reschedules.map((r) => `<li><strong>${esc(t('ag.reschedule_n'))}${r.n}</strong>: ${esc(fmtDate(r.old_start))} → ${esc(fmtDate(r.new_start))}<br><span class="muted">${esc(r.reason)}</span></li>`).join('')}</ol>` : ''}
    ${closed ? `<p class="form-ok" style="margin-top:16px">${esc(t('ag.closed'))}</p>` : `
      <div class="tabs" role="tablist" style="margin-top:18px">
        <button class="tab" role="tab" data-tab="ev-result" aria-controls="ev-result">${esc(t('ag.result'))}</button>
        <button class="tab" role="tab" data-tab="ev-move" aria-controls="ev-move">${esc(t('ag.reschedule'))}</button>
      </div>
      <form class="tab-panel" id="ev-result" novalidate>
        <div class="field"><label for="er-comment">${esc(t('ag.comment'))}<span class="req">*</span></label><textarea class="textarea" id="er-comment" name="comment" required maxlength="2000"></textarea></div>
        <div class="modal-actions"><button class="btn btn--ghost" type="button" data-result="failed">${esc(t('ag.failed'))}</button><button class="btn" type="button" data-result="done">${esc(t('ag.done'))}</button></div>
      </form>
      <form class="tab-panel" id="ev-move" novalidate hidden>
        ${dateInputs({ date: isoDate(moveDefault), time: isoTime(moveDefault), duration: ev.duration_min, minDate: isoDate(new Date()) })}
        <div class="field"><label for="em-reason">${esc(t('ag.reason'))}<span class="req">*</span></label><textarea class="textarea" id="em-reason" name="reason" required maxlength="2000"></textarea></div>
        <div class="modal-actions"><button class="btn" type="submit">${esc(t('ag.reschedule'))} (${esc(t('ag.reschedule_n'))}${ev.reschedule_count + 1})</button></div>
      </form>`}`;
  const m = modal({ title: ev.title, body, wide: false });
  if (closed) return;
  tabs(body, { initial: 'ev-result', hash: false });
  const rf = $('#ev-result', body);
  rf.querySelectorAll('[data-result]').forEach((b) => b.addEventListener('click', async () => {
    clearErrors(rf);
    if (!rf.comment.value.trim()) return setFieldError(rf, 'comment', t('f.required'));
    busy(b, true);
    try {
      await api('POST', `/api/agent/events/${ev.id}/complete`, { result: b.dataset.result, comment: rf.comment.value });
      m.close();
      renderCalendar();
    } catch (err) {
      showErrors(rf, err);
      busy(b, false);
    }
  }));
  const mf = $('#ev-move', body);
  mf.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(mf);
    const errs = {};
    const s = startsAt(mf, errs);
    // Прошедшие дата и время запрещены: ошибку показываем у даты, а если выбрана сегодняшняя дата — у времени
    if (s && new Date(s).getTime() <= Date.now()) errs[mf.date.value === isoDate(new Date()) ? 'time' : 'date'] = t('ag.past_time');
    if (!mf.reason.value.trim()) errs.reason = t('f.required');
    if (Object.keys(errs).length) return Object.entries(errs).forEach(([k, v]) => setFieldError(mf, k, v));
    try {
      await api('POST', `/api/agent/events/${ev.id}/reschedule`, { starts_at: s, duration_min: Number(mf.duration_min.value), reason: mf.reason.value });
      m.close();
      renderCalendar();
    } catch (err) {
      // ответ сервера про время относится к полю «Время»
      if (err.fields?.starts_at) { err.fields.time = err.fields.starts_at; delete err.fields.starts_at; }
      showErrors(mf, err);
    }
  });
}

// ===================== Мои карточки =====================
async function renderListings() {
  const p = $('#p-listings');
  const { items } = await api('GET', '/api/agent/listings');
  p.innerHTML = `<div class="toolbar"><button class="btn" type="button" id="new-listing">${esc(t('ag.new_listing'))}</button></div>
    ${items.length ? `<div class="row-list">${items.map((l) => `<div class="row-item">
      ${l.cover_id ? `<img src="/api/photos/${l.cover_id}?size=thumb" alt="" loading="lazy">` : '<div class="ph"></div>'}
      <div><div class="t">${esc(loc(l, 'title'))}</div>
        <div class="m">${esc(t(`deal.${l.deal}`))} · ${esc(t(`type.${l.type}`))} · ${esc(l.district)} · ${esc(money(l.price, l.currency))}</div>
        <div class="m"><span class="status-dot${l.status === 'published' ? ' is-on' : ''}">${esc(t(l.status === 'published' ? 'ag.published' : 'ag.hidden'))}</span>
        ${l.new_leads ? ` · <strong style="color:var(--accent)">${l.new_leads} ${esc(t('ag.new_leads'))}</strong>` : ''}</div></div>
      <div class="side-actions">
        ${l.status === 'published' ? `<button class="btn btn--sm btn-promote" type="button" data-promote="${l.id}">${ICONS.megaphone}${esc(t('pr.button'))}</button>
        <a class="btn btn--quiet btn--sm" href="/listing.html?id=${l.id}" target="_blank" rel="noopener">${esc(t('ag.open'))}</a>` : ''}
        <button class="btn btn--ghost btn--sm" type="button" data-edit="${l.id}">${esc(t('ag.edit_listing'))}</button></div>
    </div>`).join('')}</div>` : `<div class="empty">${esc(t('adm.empty'))}</div>`}`;
  $('#new-listing').addEventListener('click', () => editListing(null));
  p.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editListing(b.dataset.edit)));
  p.querySelectorAll('[data-promote]').forEach((b) => b.addEventListener('click', async () => {
    busy(b, true);
    try {
      await openPromote(b.dataset.promote);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      busy(b, false);
    }
  }));
}

// ======================= Автоперевод названия и описания =======================
const TR_LANGS = ['ro', 'ru', 'en'];
const TR_BASES = ['title', 'description'];

function trNote(el, text) {
  const field = el.closest('.field');
  let note = field.querySelector('.tr-note');
  if (!text) { note?.remove(); el.classList.remove('is-auto'); return; }
  if (!note) { note = document.createElement('div'); note.className = 'tr-note'; note.setAttribute('aria-live', 'polite'); el.after(note); }
  note.textContent = text;
}

/** Перевод поля base_from в другие языки. force — по кнопке: перезаписать и то, что агент написал сам. */
async function autoTranslate(form, base, from, force) {
  const src = form.elements[`${base}_${from}`];
  const text = src.value.trim();
  if (!text) { if (force) toast(t('tr.empty'), 'error'); return; }
  const targets = TR_LANGS.filter((l) => l !== from)
    .map((l) => ({ lang: l, el: form.elements[`${base}_${l}`] }))
    .filter(({ el }) => force || !el.value.trim() || el.dataset.auto === '1');
  if (!targets.length) return;
  const seq = (form._trSeq = form._trSeq || {});
  const my = (seq[base] = (seq[base] || 0) + 1);
  const snapshot = new Map(targets.map(({ el }) => [el, el.value]));
  targets.forEach(({ el }) => { el.classList.add('is-translating'); trNote(el, t('tr.busy')); });
  const btns = form.querySelectorAll(`[data-tr-base="${base}"]`);
  btns.forEach((b) => { b.disabled = true; });
  try {
    const r = await api('POST', '/api/agent/translate', { from, to: targets.map((x) => x.lang), fields: { [base]: text } });
    if (seq[base] !== my) return; // пока ждали, агент изменил исходный текст — придёт новый перевод
    for (const { lang, el } of targets) {
      if (el.value !== snapshot.get(el)) { trNote(el, ''); continue; } // агент начал печатать сам — не трогаем
      el.value = r.translations[lang][base];
      el.dataset.auto = '1';
      el.classList.add('is-auto');
      el.closest('.field').classList.remove('has-error');
      el.closest('.field').querySelector('.field-error')?.remove();
      trNote(el, t('tr.done').replace('{lang}', from.toUpperCase()));
    }
  } catch (err) {
    targets.forEach(({ el }) => trNote(el, el.dataset.auto === '1' ? t('tr.done').replace('{lang}', '?') : ''));
    toast(err.message, 'error');
  } finally {
    targets.forEach(({ el }) => el.classList.remove('is-translating'));
    btns.forEach((b) => { b.disabled = false; });
  }
}

function setupAutoTranslate(form) {
  const first = form.elements.title_ro.closest('.field');
  const lead = document.createElement('p');
  lead.className = 'hint tr-lead';
  lead.textContent = t('tr.lead');
  first.before(lead);
  for (const base of TR_BASES) {
    for (const lang of TR_LANGS) {
      const el = form.elements[`${base}_${lang}`];
      const label = form.querySelector(`label[for="${el.id}"]`);
      const head = document.createElement('div');
      head.className = 'field-head';
      label.before(head);
      head.append(label);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tr-btn';
      btn.dataset.trBase = base;
      btn.title = t('tr.btn_title');
      btn.setAttribute('aria-label', `${t('tr.btn_title')} (${lang.toUpperCase()})`);
      btn.textContent = t('tr.btn');
      btn.addEventListener('click', () => autoTranslate(form, base, lang, true));
      head.append(btn);
      // Агент правит поле сам — оно больше не «автоматическое» и не будет перезаписано
      el.addEventListener('input', () => {
        el.dataset.edited = '1';
        if (el.dataset.auto) { delete el.dataset.auto; trNote(el, ''); }
      });
      el.addEventListener('change', () => {
        if (!el.dataset.edited) return;
        delete el.dataset.edited;
        autoTranslate(form, base, lang, false);
      });
    }
  }
}

async function editListing(id) {
  const l = id ? await api('GET', `/api/agent/listings/${id}`) : { deal: 'sale', type: 'apartment', currency: 'EUR', status: 'hidden', photos: [] };
  const v = (k) => esc(l[k] ?? '');
  const sel = (name, opts, labelKey) => `<div class="field"><label for="le-${name}">${esc(t(labelKey))}</label><select class="select" id="le-${name}" name="${name}">
    ${opts.map(([val, lab]) => `<option value="${val}"${String(l[name]) === String(val) ? ' selected' : ''}>${esc(lab)}</option>`).join('')}</select></div>`;
  const inp = (name, labelKey, type = 'text', req = false, extra = '') => `<div class="field"><label for="le-${name}">${esc(t(labelKey))}${req ? '<span class="req">*</span>' : ''}</label>
    <input class="input" id="le-${name}" name="${name}" type="${type}" value="${v(name)}" ${req ? 'required' : ''} ${extra}></div>`;
  const ta = (name, labelKey) => `<div class="field"><label for="le-${name}">${esc(t(labelKey))}</label><textarea class="textarea" id="le-${name}" name="${name}">${v(name)}</textarea></div>`;
  const form = document.createElement('form');
  form.noValidate = true;
  form.innerHTML = `
    <div class="grid-3">
      ${sel('deal', [['sale', t('deal.sale')], ['rent', t('deal.rent')]], 'cat.deal')}
      ${sel('type', ['apartment', 'house', 'commercial', 'land'].map((x) => [x, t(`type.${x}`)]), 'cat.type')}
      ${sel('status', [['hidden', t('ag.hidden')], ['published', t('ag.published')]], 'ag.status')}
    </div>
    <label class="check" style="margin-bottom:16px"><input type="checkbox" name="is_new_build" ${l.is_new_build ? 'checked' : ''}><span>${esc(t('ag.new_build'))}</span></label>
    ${inp('title_ro', 'ag.title_ro', 'text', true, 'maxlength="200"')}${inp('title_ru', 'ag.title_ru', 'text', true, 'maxlength="200"')}${inp('title_en', 'ag.title_en', 'text', true, 'maxlength="200"')}
    ${ta('description_ro', 'ag.desc_ro')}${ta('description_ru', 'ag.desc_ru')}${ta('description_en', 'ag.desc_en')}
    <div class="grid-3">
      ${inp('price', 'ag.price', 'number', true, 'min="0" step="100"')}
      ${sel('currency', [['EUR', 'EUR'], ['USD', 'USD'], ['MDL', 'MDL']], 'ag.currency')}
      ${inp('district', 'cat.district', 'text', true, 'maxlength="80"')}
    </div>
    ${inp('address', 'lst.address', 'text', false, 'maxlength="200"')}
    <div class="grid-3">
      ${inp('rooms', 'cat.rooms', 'number', false, 'min="0" max="100"')}${inp('area', 'ag.area', 'number', false, 'min="0" step="0.1"')}${inp('floor', 'ag.floor', 'number')}
      ${inp('floors_total', 'ag.floors_total', 'number', false, 'min="0"')}${inp('lat', 'ag.lat', 'number', false, 'step="any"')}${inp('lng', 'ag.lng', 'number', false, 'step="any"')}
    </div>
    <fieldset class="panel" style="margin:6px 0 16px;border-style:dashed">
      <legend class="small" style="padding:0 8px;color:var(--accent)">${esc(t('ag.private'))}</legend>
      <div class="grid-2">${inp('cadastral_number', 'ag.cadastral', 'text', false, 'maxlength="100"')}${inp('commission', 'ag.commission', 'text', false, 'maxlength="100"')}</div>
      ${inp('owner_contact', 'ag.owner', 'text', false, 'maxlength="300"')}
      ${ta('notes', 'ag.notes')}
    </fieldset>
    <h3>${esc(t('ag.photos'))}</h3>
    <div id="photos-box"></div>
    <div class="modal-actions">
      ${id ? `<button class="btn btn--quiet" type="button" data-del style="margin-right:auto;color:var(--danger)">${esc(t('ag.delete'))}</button>` : ''}
      <button class="btn" type="submit">${esc(t('f.save'))}</button>
    </div>`;
  setupAutoTranslate(form);
  const m = modal({ title: id ? t('ag.edit_listing') : t('ag.new_listing'), body: form, wide: true, onClose: () => renderListings() });
  let listingId = id;
  const renderPhotos = (photos) => {
    const box = $('#photos-box', form);
    if (!listingId) { box.innerHTML = `<p class="muted small">${esc(t('ag.save_first'))}</p>`; return; }
    box.innerHTML = `<div class="photo-grid">${photos.map((ph, i) => `<div class="photo-tile"><img src="/api/photos/${ph.id}?size=thumb" alt="">
      <div class="bar">${i === 0 ? `<span class="small muted">${esc(t('ag.cover'))}</span>` : `<button type="button" data-cover="${ph.id}">${esc(t('ag.make_cover'))}</button>`}
      <button type="button" data-delphoto="${ph.id}">${esc(t('ag.delete'))}</button></div></div>`).join('')}</div>
      <div class="field" style="margin-top:12px"><label for="le-photos">${esc(t('ag.upload'))}</label>
      <input class="input" id="le-photos" type="file" accept="image/jpeg,image/png,image/webp" multiple><span class="hint">${esc(t('ag.photos_hint'))}</span></div>`;
    $('#le-photos', box).addEventListener('change', async (e) => {
      const files = [...e.target.files];
      if (!files.length) return;
      if (files.some((f) => f.size > 5 * 1024 * 1024)) { toast(t('ag.photos_hint'), 'error'); e.target.value = ''; return; }
      const fd = new FormData();
      files.forEach((f) => fd.append('photos', f));
      try {
        await api('POST', `/api/agent/listings/${listingId}/photos`, fd, { form: true });
        refreshPhotos();
      } catch (err) {
        toast(err.message, 'error');
        e.target.value = '';
      }
    });
    box.querySelectorAll('[data-delphoto]').forEach((b) => b.addEventListener('click', async () => { await api('DELETE', `/api/agent/photos/${b.dataset.delphoto}`); refreshPhotos(); }));
    box.querySelectorAll('[data-cover]').forEach((b) => b.addEventListener('click', async () => { await api('POST', `/api/agent/photos/${b.dataset.cover}/cover`); refreshPhotos(); }));
  };
  const refreshPhotos = async () => renderPhotos((await api('GET', `/api/agent/listings/${listingId}`)).photos);
  renderPhotos(l.photos || []);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const fd = new FormData(form);
    const body = {};
    for (const [k, val] of fd.entries()) if (typeof val === 'string') body[k] = val.trim() === '' && !['description_ro', 'description_ru', 'description_en', 'notes', 'address', 'cadastral_number', 'owner_contact', 'commission'].includes(k) ? null : val;
    body.is_new_build = form.is_new_build.checked;
    ['title_ro', 'title_ru', 'title_en', 'district', 'price'].forEach((k) => { if (!body[k]) { body[k] = ''; } });
    const missing = ['title_ro', 'title_ru', 'title_en', 'district', 'price'].filter((k) => !String(body[k]).trim());
    if (missing.length) { missing.forEach((k) => setFieldError(form, k, t('f.required'))); form.querySelector('.has-error input')?.focus(); return; }
    const btn = form.querySelector('[type=submit]');
    busy(btn, true);
    try {
      if (listingId) await api('PATCH', `/api/agent/listings/${listingId}`, body);
      else {
        const r = await api('POST', '/api/agent/listings', body);
        listingId = r.id;
        renderPhotos([]);
      }
      toast(t('f.saved'), 'ok');
    } catch (err) {
      showErrors(form, err);
    } finally {
      busy(btn, false);
    }
  });
  form.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!(await confirmDialog(t('ag.confirm_delete')))) return;
    await api('DELETE', `/api/agent/listings/${listingId}`);
    m.close();
  });
}

const loaders = { tasks: renderTasks, calendar: renderCalendar, listings: renderListings };
await boot({ requireRole: ['agent', 'admin'] });
tabs($('#ag-root'), {
  onChange: (id) => { currentTab = id; loaders[id]().catch((err) => toast(err.message, 'error')); },
});
api('GET', '/api/agent/leads?status=new').then(({ counts }) => {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  $('#tasks-count').hidden = !total;
  $('#tasks-count').textContent = total;
}).catch(() => {});
onLangChange(() => loaders[currentTab]());
void $$;
