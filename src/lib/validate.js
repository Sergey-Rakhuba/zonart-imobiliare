import { normalizePhone } from '../../public/js/countries.js';

export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;

export function cleanStr(v, max = 500) {
  if (v === undefined || v === null) return '';
  return String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

export function validatePassword(pw) {
  return typeof pw === 'string' && pw.length >= 8 && pw.length <= 128 && /[A-Za-zА-Яа-яĂÂÎȘȚăâîșț]/.test(pw) && /\d/.test(pw);
}

/** Проверка регистрации. Возвращает { data } или { fields } с кодами ошибок. */
export function validateRegistration(body = {}) {
  const fields = {};
  const fullName = cleanStr(body.full_name, 120).replace(/\s+/g, ' ');
  const email = cleanStr(body.email, 254).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const confirm = typeof body.password_confirm === 'string' ? body.password_confirm : '';
  const social = cleanStr(body.social, 1000);

  if (!fullName) fields.full_name = 'required';
  else if (fullName.split(' ').filter((w) => w.length >= 2).length < 2) fields.full_name = 'full_name';

  if (!email) fields.email = 'required';
  else if (!EMAIL_RE.test(email)) fields.email = 'email';

  if (!password) fields.password = 'required';
  else if (!validatePassword(password)) fields.password = 'password_weak';

  if (!confirm) fields.password_confirm = 'required';
  else if (password && confirm !== password) fields.password_confirm = 'password_mismatch';

  const phone = validatePhoneFields(body, fields);

  if (social.length > 200) fields.social = 'social';

  if (Object.keys(fields).length) return { fields };
  return { data: { fullName, email, password, phoneCode: phone.code, phone: phone.number, social } };
}

export function validatePhoneFields(body, fields) {
  if (!body.phone_country) { fields.phone_country = 'country'; return null; }
  if (!cleanStr(body.phone, 30)) { fields.phone = 'required'; return null; }
  const p = normalizePhone(String(body.phone_country), body.phone);
  if (!p.ok) { fields[p.reason === 'country' ? 'phone_country' : 'phone'] = p.reason; return null; }
  return p;
}

export function toInt(v, { min = -Infinity, max = Infinity } = {}) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) return undefined;
  return n;
}

export function toNum(v, { min = -Infinity, max = Infinity } = {}) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return undefined;
  return n;
}
