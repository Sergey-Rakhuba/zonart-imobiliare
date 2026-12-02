// Общий список стран для поля телефона (используют и браузер, и сервер).
// [ISO, код, флаг, название RO, RU, EN, мин. и макс. цифр национального номера]
export const COUNTRIES = [
  ['MD', '+373', '🇲🇩', 'Moldova', 'Молдова', 'Moldova', 8, 8],
  ['RO', '+40', '🇷🇴', 'România', 'Румыния', 'Romania', 9, 9],
  ['UA', '+380', '🇺🇦', 'Ucraina', 'Украина', 'Ukraine', 9, 9],
  ['RU', '+7', '🇷🇺', 'Rusia', 'Россия', 'Russia', 10, 10],
  ['KZ', '+7', '🇰🇿', 'Kazahstan', 'Казахстан', 'Kazakhstan', 10, 10],
  ['BY', '+375', '🇧🇾', 'Belarus', 'Беларусь', 'Belarus', 9, 9],
  ['GE', '+995', '🇬🇪', 'Georgia', 'Грузия', 'Georgia', 9, 9],
  ['AM', '+374', '🇦🇲', 'Armenia', 'Армения', 'Armenia', 8, 8],
  ['AZ', '+994', '🇦🇿', 'Azerbaidjan', 'Азербайджан', 'Azerbaijan', 9, 9],
  ['TR', '+90', '🇹🇷', 'Turcia', 'Турция', 'Türkiye', 10, 10],
  ['BG', '+359', '🇧🇬', 'Bulgaria', 'Болгария', 'Bulgaria', 8, 9],
  ['PL', '+48', '🇵🇱', 'Polonia', 'Польша', 'Poland', 9, 9],
  ['CZ', '+420', '🇨🇿', 'Cehia', 'Чехия', 'Czechia', 9, 9],
  ['HU', '+36', '🇭🇺', 'Ungaria', 'Венгрия', 'Hungary', 8, 9],
  ['DE', '+49', '🇩🇪', 'Germania', 'Германия', 'Germany', 6, 11],
  ['AT', '+43', '🇦🇹', 'Austria', 'Австрия', 'Austria', 6, 13],
  ['CH', '+41', '🇨🇭', 'Elveția', 'Швейцария', 'Switzerland', 9, 9],
  ['FR', '+33', '🇫🇷', 'Franța', 'Франция', 'France', 9, 9],
  ['IT', '+39', '🇮🇹', 'Italia', 'Италия', 'Italy', 6, 11],
  ['ES', '+34', '🇪🇸', 'Spania', 'Испания', 'Spain', 9, 9],
  ['PT', '+351', '🇵🇹', 'Portugalia', 'Португалия', 'Portugal', 9, 9],
  ['GB', '+44', '🇬🇧', 'Regatul Unit', 'Великобритания', 'United Kingdom', 9, 10],
  ['IE', '+353', '🇮🇪', 'Irlanda', 'Ирландия', 'Ireland', 7, 9],
  ['NL', '+31', '🇳🇱', 'Țările de Jos', 'Нидерланды', 'Netherlands', 9, 9],
  ['BE', '+32', '🇧🇪', 'Belgia', 'Бельгия', 'Belgium', 8, 9],
  ['GR', '+30', '🇬🇷', 'Grecia', 'Греция', 'Greece', 10, 10],
  ['CY', '+357', '🇨🇾', 'Cipru', 'Кипр', 'Cyprus', 8, 8],
  ['SE', '+46', '🇸🇪', 'Suedia', 'Швеция', 'Sweden', 7, 9],
  ['NO', '+47', '🇳🇴', 'Norvegia', 'Норвегия', 'Norway', 8, 8],
  ['DK', '+45', '🇩🇰', 'Danemarca', 'Дания', 'Denmark', 8, 8],
  ['FI', '+358', '🇫🇮', 'Finlanda', 'Финляндия', 'Finland', 6, 10],
  ['LT', '+370', '🇱🇹', 'Lituania', 'Литва', 'Lithuania', 8, 8],
  ['LV', '+371', '🇱🇻', 'Letonia', 'Латвия', 'Latvia', 8, 8],
  ['EE', '+372', '🇪🇪', 'Estonia', 'Эстония', 'Estonia', 7, 8],
  ['IL', '+972', '🇮🇱', 'Israel', 'Израиль', 'Israel', 8, 9],
  ['AE', '+971', '🇦🇪', 'Emiratele Arabe Unite', 'ОАЭ', 'United Arab Emirates', 8, 9],
  ['US', '+1', '🇺🇸', 'SUA', 'США', 'United States', 10, 10],
  ['CA', '+1', '🇨🇦', 'Canada', 'Канада', 'Canada', 10, 10],
];

export const DEFAULT_COUNTRY = 'MD';

export function findCountry(iso) {
  return COUNTRIES.find((c) => c[0] === iso) || null;
}

/** Проверяет телефон: страна из списка, национальная часть — нужное число цифр. */
export function normalizePhone(iso, raw) {
  const c = findCountry(iso);
  if (!c) return { ok: false, reason: 'country' };
  let digits = String(raw || '').replace(/[^\d]/g, '');
  // Разрешаем ввод с ведущим 0 (местный формат, например 069123456 в Молдове).
  if (digits.length === c[7] + 1 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length < c[6] || digits.length > c[7]) return { ok: false, reason: 'phone' };
  return { ok: true, code: c[1], iso: c[0], number: digits };
}
