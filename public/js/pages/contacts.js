import { boot, api, t, esc, $, siteText, showErrors, clearErrors, setFieldError, busy, onLangChange, state, reveal } from '../core.js';

function render() {
  $('#contact-list').innerHTML = [['ct.phone', 'contact_phone', 'tel:'], ['ct.email', 'contact_email', 'mailto:'], ['ct.address', 'contact_address'], ['ct.hours', 'contact_hours']]
    .map(([l, k, href]) => {
      const v = siteText(k);
      const val = href ? `<a href="${href}${esc(v.replace(/\s/g, ''))}">${esc(v)}</a>` : esc(v);
      return `<div><dt class="k">${esc(t(l))}</dt><dd class="v" style="margin:0">${val}</dd></div>`;
    }).join('');
  const u = state.user;
  const form = $('#contact-form');
  form.innerHTML = `
    <div class="field"><label for="c-name">${esc(t('lead.name'))}<span class="req">*</span></label><input class="input" id="c-name" name="name" autocomplete="name" maxlength="100" value="${esc(u?.full_name || '')}"></div>
    <div class="grid-2">
      <div class="field"><label for="c-email">${esc(t('ct.email'))}</label><input class="input" id="c-email" name="email" type="email" autocomplete="email" value="${esc(u?.email || '')}"></div>
      <div class="field"><label for="c-phone">${esc(t('ct.phone'))}</label><input class="input" id="c-phone" name="phone" type="tel" autocomplete="tel" value="${u?.phone ? esc(`${u.phone_code} ${u.phone}`) : ''}"></div>
    </div>
    <p class="hint" style="margin:-8px 0 14px">${esc(t('ct.contact_hint'))}</p>
    <div class="field"><label for="c-msg">${esc(t('ct.message'))}<span class="req">*</span></label><textarea class="textarea" id="c-msg" name="message" maxlength="3000"></textarea></div>
    <button class="btn" type="submit">${esc(t('ct.send'))}</button>`;
  reveal();
}

$('#contact-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  clearErrors(form);
  const d = Object.fromEntries(new FormData(form).entries());
  let bad = false;
  if (!d.name.trim()) { setFieldError(form, 'name', t('f.required')); bad = true; }
  if (!d.email.trim() && !d.phone.trim()) { setFieldError(form, 'email', t('ct.contact_hint')); bad = true; }
  if (!d.message.trim()) { setFieldError(form, 'message', t('f.required')); bad = true; }
  if (bad) return;
  const btn = form.querySelector('[type=submit]');
  busy(btn, true);
  try {
    await api('POST', '/api/contact', d);
    form.innerHTML = `<div class="form-ok" role="status">${esc(t('ct.sent'))}</div>`;
  } catch (err) {
    showErrors(form, err);
    busy(btn, false);
  }
});

await boot();
render();
onLangChange(render);
