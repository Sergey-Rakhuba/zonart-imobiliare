// Серверные сообщения об ошибках на трёх языках. Язык берётся из заголовка X-Lang / cookie lang / Accept-Language.
const M = {
  required: { ro: 'Câmp obligatoriu', ru: 'Обязательное поле', en: 'This field is required' },
  full_name: { ro: 'Introduceți numele complet (minim 2 cuvinte)', ru: 'Укажите ФИО (минимум 2 слова)', en: 'Enter your full name (at least 2 words)' },
  email: { ro: 'Adresă de email invalidă', ru: 'Некорректный email', en: 'Invalid email address' },
  email_taken: { ro: 'Acest email este deja înregistrat', ru: 'Этот email уже зарегистрирован', en: 'This email is already registered' },
  password_weak: {
    ro: 'Parola: minim 8 caractere, cu litere și cifre',
    ru: 'Пароль: не менее 8 символов, буквы и цифры',
    en: 'Password: at least 8 characters with letters and digits',
  },
  password_mismatch: { ro: 'Parolele nu coincid', ru: 'Пароли не совпадают', en: 'Passwords do not match' },
  country: { ro: 'Alegeți țara din listă', ru: 'Выберите страну из списка', en: 'Choose a country from the list' },
  phone: { ro: 'Număr de telefon invalid pentru țara aleasă', ru: 'Неверный номер для выбранной страны', en: 'Invalid phone number for the selected country' },
  social: { ro: 'Maxim 200 de caractere', ru: 'Не более 200 символов', en: 'At most 200 characters' },
  social_link: {
    ro: 'Linkul sau numele nu a fost recunoscut pentru această rețea',
    ru: 'Ссылка или имя не подходят для этой сети',
    en: 'Link or username not recognised for this network',
  },
  translate_failed: {
    ro: 'Traducerea automată nu este disponibilă acum. Completați textul manual',
    ru: 'Автоперевод сейчас недоступен. Заполните текст вручную',
    en: 'Automatic translation is unavailable right now. Fill in the text manually',
  },
  translate_quota: {
    ro: 'Limita zilnică a traducerii automate gratuite a fost atinsă. Completați textul manual sau încercați mâine',
    ru: 'Дневной лимит бесплатного автоперевода исчерпан. Заполните текст вручную или попробуйте завтра',
    en: 'The daily limit of free automatic translation is used up. Fill in the text manually or try tomorrow',
  },
  bad_credentials: { ro: 'Email sau parolă greșită', ru: 'Неверный email или пароль', en: 'Wrong email or password' },
  locked: {
    ro: 'Prea multe încercări. Contul este blocat temporar pentru 15 minute',
    ru: 'Слишком много попыток. Вход заблокирован на 15 минут',
    en: 'Too many attempts. Sign-in is locked for 15 minutes',
  },
  blocked: { ro: 'Contul este blocat de administrator', ru: 'Аккаунт заблокирован администратором', en: 'The account is blocked by an administrator' },
  unauthorized: { ro: 'Autentificați-vă', ru: 'Войдите в аккаунт', en: 'Please sign in' },
  forbidden: { ro: 'Acces interzis', ru: 'Доступ запрещён', en: 'Access denied' },
  not_found: { ro: 'Nu a fost găsit', ru: 'Не найдено', en: 'Not found' },
  csrf: { ro: 'Sesiunea formularului a expirat, reîncărcați pagina', ru: 'Срок формы истёк, обновите страницу', en: 'Form session expired, reload the page' },
  rate: { ro: 'Prea multe cereri, încercați mai târziu', ru: 'Слишком много запросов, попробуйте позже', en: 'Too many requests, try again later' },
  lead_rate: {
    ro: 'Limita de cereri a fost atinsă (10 pe oră). Încercați mai târziu',
    ru: 'Достигнут лимит заявок (10 в час). Попробуйте позже',
    en: 'Request limit reached (10 per hour). Try again later',
  },
  invalid: { ro: 'Date invalide', ru: 'Некорректные данные', en: 'Invalid data' },
  comment_required: { ro: 'Comentariul este obligatoriu', ru: 'Комментарий обязателен', en: 'A comment is required' },
  reschedule_past: { ro: 'Nu se poate muta pe o dată și oră din trecut', ru: 'Нельзя перенести на прошедшие дату и время', en: 'You can\'t reschedule to a past date and time' },
  closed: { ro: 'Înregistrarea este închisă și nu poate fi modificată', ru: 'Запись закрыта, изменить её нельзя', en: 'The entry is closed and cannot be changed' },
  already_processed: { ro: 'Cererea este deja procesată', ru: 'Заявка уже обработана', en: 'The request has already been processed' },
  photo_type: { ro: 'Doar JPG, PNG sau WebP', ru: 'Только JPG, PNG или WebP', en: 'Only JPG, PNG or WebP' },
  photo_size: { ro: 'Fișierul depășește 5 MB', ru: 'Файл больше 5 МБ', en: 'File exceeds 5 MB' },
  google_disabled: { ro: 'Autentificarea Google nu este configurată', ru: 'Вход через Google не настроен', en: 'Google sign-in is not configured' },
  google_failed: { ro: 'Nu am putut verifica contul Google', ru: 'Не удалось проверить аккаунт Google', en: 'Could not verify the Google account' },
  phone_needed: { ro: 'Completați numărul de telefon pentru a finaliza autentificarea', ru: 'Укажите телефон, чтобы завершить вход', en: 'Add your phone number to finish signing in' },
  message_short: { ro: 'Mesajul este prea scurt', ru: 'Сообщение слишком короткое', en: 'The message is too short' },
  password_same: {
    ro: 'Noua parolă trebuie să difere de cea temporară',
    ru: 'Новый пароль должен отличаться от временного',
    en: 'The new password must differ from the temporary one',
  },
  self_reset: {
    ro: 'Parola proprie se schimbă în cabinetul personal',
    ru: 'Свой пароль меняйте в личном кабинете',
    en: 'Change your own password in your account',
  },
  last_admin: { ro: 'Nu puteți elimina ultimul administrator', ru: 'Нельзя убрать последнего администратора', en: 'You cannot remove the last administrator' },
  tg_not_configured: {
    ro: 'Botul Telegram nu este configurat. Administratorul îl conectează în Administrare → Telegram',
    ru: 'Telegram-бот не настроен. Администратор подключает его в Админке → Telegram',
    en: 'The Telegram bot is not set up. An administrator connects it in Admin → Telegram',
  },
  tg_bad_token: { ro: 'Telegram nu a acceptat tokenul botului', ru: 'Telegram не принял токен бота', en: 'Telegram rejected the bot token' },
  tg_webhook: {
    ro: 'Botul are un webhook activ. Dezactivați-l sau folosiți alt bot',
    ru: 'У бота включён webhook. Отключите его или используйте другого бота',
    en: 'The bot has an active webhook. Turn it off or use another bot',
  },
  tg_blocked: {
    ro: 'Botul nu are acces la acest chat: a fost scos din grup sau blocat',
    ru: 'У бота нет доступа к чату: его удалили из группы или заблокировали',
    en: 'The bot cannot reach this chat: it was removed from the group or blocked',
  },
  tg_failed: { ro: 'Telegram nu a răspuns. Încercați din nou', ru: 'Telegram не ответил. Попробуйте ещё раз', en: 'Telegram did not respond. Try again' },
  not_published: {
    ro: 'Publicați anunțul înainte de a-l promova',
    ru: 'Опубликуйте объявление, прежде чем рекламировать',
    en: 'Publish the listing before promoting it',
  },
  server: { ro: 'Eroare de server', ru: 'Ошибка сервера', en: 'Server error' },
};

export const LANGS = ['ro', 'ru', 'en'];

export function langOf(req) {
  const h = String(req.get?.('x-lang') || req.cookies?.lang || '').toLowerCase();
  if (LANGS.includes(h)) return h;
  const al = String(req.get?.('accept-language') || '').toLowerCase();
  for (const part of al.split(',')) {
    const code = part.trim().slice(0, 2);
    if (LANGS.includes(code)) return code;
  }
  return 'ro';
}

export function t(req, key) {
  const m = M[key];
  if (!m) return key;
  return m[langOf(req)] || m.ro;
}

export class HttpError extends Error {
  constructor(status, code, fields) {
    super(code);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

/** Отправка ошибки: { error: код, message: текст на языке пользователя, fields: {поле: текст} } */
export function sendError(req, res, status, code, fields) {
  const body = { error: code, message: t(req, code) };
  if (fields) body.fields = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, t(req, v)]));
  return res.status(status).json(body);
}
