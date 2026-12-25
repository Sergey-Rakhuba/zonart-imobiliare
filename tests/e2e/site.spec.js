import { test, expect } from '@playwright/test';

const AGENT = { email: 'agent@zonart.md', password: 'Agent2026!' };
const ADMIN = { email: 'admin@test.md', password: 'Admin12345' };

// Язык интерфейса в тестах — русский; прелоадер показываем только в отдельном тесте.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    try {
      if (!localStorage.getItem('zonart.lang')) localStorage.setItem('zonart.lang', 'ru');
      if (!sessionStorage.getItem('keep-preloader')) sessionStorage.setItem('zonart.preloaded', '1');
    } catch { /* about:blank */ }
  });
});

async function noHorizontalScroll(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'горизонтальная прокрутка').toBeLessThanOrEqual(1);
}

async function login(page, { email, password }) {
  await page.goto('/login.html');
  await page.locator('#li-email').fill(email);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Войти', exact: true }).last().click();
}

test('прелоадер: слова по очереди, затем логотип из тумана, 7–9 с', async ({ page, context }) => {
  await context.addInitScript(() => { sessionStorage.setItem('keep-preloader', '1'); sessionStorage.removeItem('zonart.preloaded'); });
  const t0 = Date.now();
  await page.goto('/');
  const pre = page.locator('#preloader');
  await expect(pre).toBeVisible();
  await expect(pre.locator('.pre-word')).toHaveText(['Мы', 'работаем', 'Надежно!', 'Удобно!', 'Быстро!']);
  // каждое слово по очереди становится видимым в центре
  const opacity = (loc) => loc.evaluate((el) => Number(getComputedStyle(el).opacity));
  for (const w of ['Мы', 'работаем', 'Надежно!', 'Удобно!', 'Быстро!']) {
    await expect.poll(() => opacity(pre.locator('.pre-word', { hasText: w })), { timeout: 7000, intervals: [50] }).toBeGreaterThan(0.9);
  }
  // логотип появляется после слов
  await expect.poll(() => opacity(pre.locator('.pre-logo')), { timeout: 4000, intervals: [50] }).toBeGreaterThan(0.95);
  await expect(pre.locator('.logo--full')).toBeVisible();
  await expect(pre).toHaveCount(0, { timeout: 12000 });
  const total = Date.now() - t0;
  expect(total).toBeGreaterThanOrEqual(7000);
  expect(total).toBeLessThan(10000);
});

test('прелоадер можно пропустить кликом', async ({ page, context }) => {
  await context.addInitScript(() => { sessionStorage.setItem('keep-preloader', '1'); sessionStorage.removeItem('zonart.preloaded'); });
  await page.goto('/');
  await expect(page.locator('#preloader')).toBeVisible();
  const t0 = Date.now();
  await page.mouse.click(10, 10);
  await expect(page.locator('#preloader')).toHaveCount(0, { timeout: 2000 });
  expect(Date.now() - t0).toBeLessThan(2000);
});

test('прелоадер при «уменьшить движение»: статичная надпись и короткий показ', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await context.addInitScript(() => { sessionStorage.setItem('keep-preloader', '1'); sessionStorage.removeItem('zonart.preloaded'); });
  const t0 = Date.now();
  await page.goto('/');
  await expect(page.locator('#preloader.is-static .pre-static')).toHaveText('Мы работаем — Надежно! Удобно! Быстро!');
  await expect(page.locator('#preloader .pre-words')).toBeHidden();
  await expect(page.locator('#preloader')).toHaveCount(0, { timeout: 5000 });
  expect(Date.now() - t0).toBeLessThan(4000);
});

test('главная: слайдер из 6 слайдов, стрелки, точки, карточки', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.slide')).toHaveCount(6);
  await expect(page.locator('.slide.is-active h2')).toContainText('Триумфальная арка');
  await page.locator('#hero-next').click();
  await expect(page.locator('#hero-count')).toHaveText('02 / 06');
  await page.locator('.hero-dot').nth(4).click();
  await expect(page.locator('#hero-count')).toHaveText('05 / 06');
  await page.locator('#hero-prev').click();
  await expect(page.locator('#hero-count')).toHaveText('04 / 06');
  await page.locator('#featured').scrollIntoViewIfNeeded();
  await expect(page.locator('#featured .card')).toHaveCount(6);
  await noHorizontalScroll(page);
});

test('языки RO / РУС / EN и выбор запоминается', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-lang="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('.slide.is-active h2')).toContainText('Triumphal Arch');
  await page.locator('[data-lang="ro"]').click();
  await expect(page.locator('.hdr-login')).toContainText(/Intră|/);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
  await expect(page.locator('.slide.is-active h2')).toContainText('Arcul de Triumf');
});

test('светлая и тёмная темы переключаются и запоминаются', async ({ page }) => {
  await page.goto('/');
  const before = await page.locator('html').getAttribute('data-theme');
  await page.locator('.theme-toggle').click();
  const after = await page.locator('html').getAttribute('data-theme');
  expect(after).not.toBe(before);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', after);
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe(after === 'dark' ? 'rgb(23, 24, 27)' : 'rgb(236, 237, 239)');
});

test('левое меню: тип из «Продажа» выставляет фильтры каталога', async ({ page, isMobile }) => {
  await page.goto('/');
  if (isMobile) {
    await page.locator('.burger').click();
    await expect(page.locator('#site-nav')).toBeInViewport();
    await page.locator('.nav-item[data-deal="sale"] > .nav-link').click();
  } else {
    await page.locator('.nav-item[data-deal="sale"] > .nav-link').hover();
  }
  const houses = page.locator('#fly-sale a', { hasText: 'Дома' });
  await expect(houses).toBeVisible();
  await houses.click();
  await expect(page).toHaveURL(/catalog\.html\?deal=sale&type=house/);
  await expect(page.locator('#f-type')).toHaveValue('house');
  await expect(page.locator('#f-deal')).toHaveValue('sale');
  await expect(page.locator('#results .card')).toHaveCount(1);
  await expect(page.locator('#results .card').first()).toContainText('Дом');
});

test('каталог: серверные фильтры и пагинация', async ({ page, isMobile }) => {
  await page.goto('/catalog.html');
  await expect(page.locator('#found')).toHaveText('Найдено: 9');
  await expect(page.locator('#results .card')).toHaveCount(9);
  if (isMobile) await page.locator('#filters-toggle').click();
  await page.locator('#f-deal').selectOption('rent');
  await page.getByRole('button', { name: 'Показать' }).click();
  await expect(page.locator('#found')).toHaveText('Найдено: 3');
  await expect(page).toHaveURL(/deal=rent/);
  await page.goto('/catalog.html?price_max=1');
  await expect(page.locator('.empty')).toBeVisible();
  await noHorizontalScroll(page);
});

test('страница объекта: галерея и заявка «Заказать презентацию»', async ({ page }) => {
  await page.goto('/catalog.html?deal=sale&type=apartment');
  await page.locator('#results .card').first().click();
  await expect(page).toHaveURL(/listing\.html\?id=\d+/);
  await expect(page.locator('.listing-price')).toBeVisible();
  await expect(page.locator('#gallery img')).toHaveCount(3);
  await page.locator('.g-next').click();
  await expect(page.locator('#g-count')).toHaveText('2 из 3');
  for (const name of ['Заказать презентацию', 'Консультация', 'Купить']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Заказать презентацию' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Отправить заявку' }).click();
  await expect(dialog.locator('.field-error').first()).toHaveText('Обязательное поле');
  await expect(dialog.locator('select[name="phone_country"]')).toHaveValue('MD');
  await dialog.locator('input[name="name"]').fill('Тест Покупатель');
  await dialog.locator('input[name="phone"]').fill('069 777 888');
  await dialog.getByRole('button', { name: 'Отправить заявку' }).click();
  await expect(dialog.locator('.form-ok')).toContainText('Заявка отправлена');
  await noHorizontalScroll(page);
});

test('«Войти» в шапке → регистрация с проверкой полей → личный кабинет', async ({ page }) => {
  await page.goto('/');
  await page.locator('.hdr-login').click();
  await expect(page).toHaveURL(/login\.html/);
  await page.getByRole('tab', { name: 'Регистрация' }).click();
  const form = page.locator('#register-form');
  await expect(form).toBeVisible();
  await expect(form.locator('select[name="phone_country"]')).toHaveValue('MD');
  await expect(form.locator('select[name="phone_country"] option:checked')).toContainText('+373');
  await expect(page.locator('#g-btn')).toHaveCount(0); // без ключей Google кнопки нет
  await form.getByRole('button', { name: 'Создать аккаунт' }).click();
  await expect(form.locator('.field.has-error')).toHaveCount(5);
  await form.locator('input[name="full_name"]').fill('Ion Popescu');
  await form.locator('input[name="email"]').fill(`e2e${Date.now()}@example.com`);
  await form.locator('input[name="phone"]').fill('69123456');
  await form.locator('input[name="password_reg"]').fill('Parola123');
  await form.locator('input[name="password_confirm"]').fill('Parola999');
  await form.getByRole('button', { name: 'Создать аккаунт' }).click();
  await expect(form.locator('.field.has-error .field-error')).toHaveText('Пароли не совпадают');
  await form.locator('input[name="password_confirm"]').fill('Parola123');
  await form.locator('input[name="social"]').fill('@ion');
  await form.getByRole('button', { name: 'Создать аккаунт' }).click();
  await expect(page).toHaveURL(/account\.html/);
  await expect(page.getByRole('heading', { name: 'Личный кабинет' })).toBeVisible();
  await expect(page.locator('#pf-name')).toHaveValue('Ion Popescu');
});

test('кабинет агента: заявка → календарь → перенос № 1 → «Состоялся»', async ({ page, isMobile }) => {
  test.skip(isMobile, 'полный сценарий агента проверяется на десктопе; на телефоне — вёрстка ниже');
  // свежая заявка
  await page.goto('/catalog.html');
  await page.locator('#results .card').first().click();
  await page.getByRole('button', { name: 'Консультация' }).click();
  await page.getByRole('dialog').locator('input[name="name"]').fill('E2E Клиент');
  await page.getByRole('dialog').locator('input[name="phone"]').fill('079111222');
  await page.getByRole('dialog').getByRole('button', { name: 'Отправить заявку' }).click();
  await expect(page.getByRole('dialog').locator('.form-ok')).toBeVisible();

  await login(page, AGENT);
  await expect(page).toHaveURL(/agent\.html/);
  const task = page.locator('.todo', { hasText: 'E2E Клиент' });
  await expect(task).toBeVisible();
  await task.click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: 'Записать в календарь' }).click();
  await expect(dlg.locator('.field-error')).toHaveText('Обязательное поле'); // комментарий обязателен
  await dlg.locator('textarea[name="comment"]').fill('Клиент просит показ вечером');
  const d = new Date(); d.setDate(d.getDate() + 1);
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  await dlg.locator('input[name="date"]').fill(ymd);
  await dlg.locator('input[name="time"]').fill('18:30');
  await dlg.getByRole('button', { name: 'Записать в календарь' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(page.locator('.todo', { hasText: 'E2E Клиент' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Календарь' }).click();
  if (d.getMonth() !== new Date().getMonth()) await page.locator('[data-nav="1"]').click();
  const ev = page.locator('.cal-ev', { hasText: 'E2E Клиент' });
  await expect(ev).toBeVisible();
  await ev.click();
  await page.getByRole('dialog').getByRole('tab', { name: 'Перенести' }).click();
  await page.getByRole('dialog').locator('textarea[name="reason"]').fill('Клиент задерживается');
  // на вчера перенести нельзя: в календаре нет прошлых дат, а введённую вручную форма отклоняет
  const mv = page.getByRole('dialog').locator('#ev-move');
  const today = new Date();
  const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  await expect(mv.locator('input[name="date"]')).toHaveAttribute('min', iso(today));
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  await mv.locator('input[name="date"]').fill(iso(yesterday));
  await mv.getByRole('button', { name: /Перенести \(перенос №1\)/ }).click();
  await expect(mv.locator('.field.has-error .field-error')).toHaveText('Нельзя перенести на прошедшие дату и время');
  await expect(page.getByRole('dialog')).toBeVisible();
  await mv.locator('input[name="date"]').fill(ymd);
  await page.getByRole('dialog').locator('input[name="time"]').fill('19:30');
  await page.getByRole('dialog').getByRole('button', { name: /Перенести \(перенос №1\)/ }).click();
  await expect(page.locator('.cal-ev', { hasText: 'перенос №1' })).toBeVisible();
  await page.locator('.cal-ev', { hasText: 'E2E Клиент' }).click();
  const d2 = page.getByRole('dialog');
  await expect(d2.locator('.history li')).toHaveCount(1);
  await d2.locator('textarea[name="comment"]').fill('Показ прошёл, клиент думает');
  await d2.getByRole('button', { name: 'Состоялся', exact: true }).click();
  await page.locator('.cal-ev', { hasText: 'E2E Клиент' }).click();
  await expect(page.getByRole('dialog').locator('.form-ok')).toContainText('Запись закрыта');
});

test('администратор: проверка журнала, страница логов', async ({ page, isMobile }) => {
  await login(page, ADMIN);
  await expect(page).toHaveURL(/admin\.html/);
  await page.getByRole('tab', { name: 'База данных' }).click();
  await page.getByRole('button', { name: 'Проверить журнал' }).click();
  await expect(page.locator('#verify-out .form-ok')).toContainText('Журнал цел');
  await page.goto('/logs.html');
  await expect(page.locator('#actors button').first()).toContainText('Все записи');
  await expect(page.locator('#log-rows tr').first()).toBeVisible();
  await page.locator('#l-action').selectOption('LOGIN');
  await page.getByRole('button', { name: 'Показать' }).click();
  await expect(page.locator('#log-rows .act').first()).toHaveText('LOGIN');
  if (isMobile) await noHorizontalScroll(page);
});

test('«Агенты» в меню → карточки агентов → коллекция агента → объект → «Все объекты агента»', async ({ page, isMobile }) => {
  await page.goto('/');
  if (isMobile) await page.locator('.burger').click();
  await page.locator('#site-nav').getByRole('link', { name: 'Агенты' }).click();
  await expect(page).toHaveURL(/agents\.html/);
  await expect(page.getByRole('heading', { name: 'Наши агенты' })).toBeVisible();
  const cards = page.locator('.agent-card');
  await expect(cards).toHaveCount(3);
  // все карточки проявляются при прокрутке
  for (let i = 0; i < 3; i++) { await cards.nth(i).scrollIntoViewIfNeeded(); await expect(cards.nth(i)).toHaveClass(/is-in/); }
  const card = cards.filter({ hasText: 'Andrei Cojocaru' });
  await expect(card.locator('.agent-stats dd').first()).toHaveText('3');
  await card.getByRole('link', { name: /Смотреть объекты/ }).click();
  await expect(page).toHaveURL(/catalog\.html\?agent=\d+/);
  await expect(page.locator('#cat-title')).toHaveText('Объекты агента: Andrei Cojocaru');
  await expect(page.locator('#agent-banner')).toContainText('Andrei Cojocaru');
  await expect(page.locator('#found')).toHaveText('Найдено: 3');
  // фильтр по сделке не сбрасывает агента
  if (isMobile) await page.locator('#filters-toggle').click();
  await page.locator('#f-deal').selectOption('rent');
  await page.getByRole('button', { name: 'Показать' }).click();
  await expect(page).toHaveURL(/agent=\d+.*deal=rent|deal=rent.*agent=\d+/);
  await expect(page.locator('#found')).toHaveText('Найдено: 1');
  await page.locator('#results .card').first().click();
  await expect(page).toHaveURL(/listing\.html\?id=\d+/);
  await expect(page.locator('.agent-box')).toContainText('Andrei Cojocaru');
  await page.getByRole('link', { name: 'Все объекты агента' }).click();
  await expect(page.locator('#found')).toHaveText('Найдено: 3');
  // «Все объекты агентства» снимает фильтр по агенту
  await page.locator('#agent-banner').getByRole('link', { name: 'Все объекты агентства' }).click();
  await expect(page.locator('#agent-banner')).toBeHidden();
  await expect(page.locator('#found')).toHaveText('Найдено: 9');
  await noHorizontalScroll(page);
});

test('карточка объекта: название на одном языке → автоперевод на другие; ручной текст не перезаписывается', async ({ page, isMobile }) => {
  test.skip(isMobile, 'форма агента проверяется на десктопе');
  // Сервис перевода подменён: проверяем поведение формы, а не MyMemory
  const calls = [];
  await page.route('**/api/agent/translate', async (route) => {
    const b = route.request().postDataJSON();
    calls.push(b);
    const [field, text] = Object.entries(b.fields)[0];
    const translations = Object.fromEntries(b.to.map((l) => [l, { [field]: `${l.toUpperCase()}: ${text}` }]));
    await route.fulfill({ json: { translations } });
  });
  await login(page, AGENT);
  await expect(page).toHaveURL(/agent\.html/);
  await page.getByRole('tab', { name: 'Мои карточки' }).click();
  await page.getByRole('button', { name: 'Новая карточка' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.locator('.tr-lead')).toBeVisible();

  await dlg.locator('#le-title_ro').fill('Apartament cu 2 camere');
  await dlg.locator('#le-title_ro').press('Tab');
  await expect(dlg.locator('#le-title_ru')).toHaveValue('RU: Apartament cu 2 camere');
  await expect(dlg.locator('#le-title_en')).toHaveValue('EN: Apartament cu 2 camere');
  await expect(dlg.locator('#le-title_ru').locator('xpath=..').locator('.tr-note')).toContainText('Автоперевод с RO');

  // агент поправил английский вручную → при новом изменении RO английский не трогается
  await dlg.locator('#le-title_en').fill('Two-room apartment');
  await dlg.locator('#le-title_ro').fill('Apartament cu 3 camere');
  await dlg.locator('#le-title_ro').press('Tab');
  await expect(dlg.locator('#le-title_ru')).toHaveValue('RU: Apartament cu 3 camere');
  await expect(dlg.locator('#le-title_en')).toHaveValue('Two-room apartment');
  expect(calls.at(-1).to).toEqual(['ru']);

  // кнопка «Перевести» у поля — перевод во все языки, включая исправленный вручную
  await dlg.locator('#le-description_ru').fill('Светлая квартира у парка');
  await dlg.locator('.field', { has: page.locator('#le-description_ru') }).getByRole('button', { name: /Перевести/ }).click();
  await expect(dlg.locator('#le-description_ro')).toHaveValue('RO: Светлая квартира у парка');
  await expect(dlg.locator('#le-description_en')).toHaveValue('EN: Светлая квартира у парка');
});

test('агент добавляет соцсети в профиле → иконки в его карточке на странице «Агенты»', async ({ page, isMobile }) => {
  await login(page, AGENT);
  await expect(page).toHaveURL(/agent\.html/);
  await page.goto('/account.html');
  const form = page.locator('#profile-form');
  await form.locator('input[name="socials.instagram"]').fill('@zonart.e2e');
  await form.locator('input[name="socials.whatsapp"]').fill('+373 69 000 222');
  await form.locator('input[name="socials.facebook"]').fill('https://evil.example/x');
  await form.getByRole('button', { name: 'Сохранить' }).click();
  await expect(form.locator('.field.has-error input[name="socials.facebook"]')).toBeVisible();
  await form.locator('input[name="socials.facebook"]').fill('');
  await form.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.locator('.toast').last()).toContainText('Сохранено');

  await page.goto('/agents.html');
  const card = page.locator('.agent-card', { hasText: 'Elena Rusu' });
  await expect(card.getByRole('link', { name: 'Instagram: Elena Rusu' })).toHaveAttribute('href', 'https://www.instagram.com/zonart.e2e');
  await expect(card.getByRole('link', { name: 'WhatsApp: Elena Rusu' })).toHaveAttribute('href', 'https://wa.me/37369000222');
  await expect(card.getByRole('link', { name: /Facebook/ })).toHaveCount(0);
  if (isMobile) await noHorizontalScroll(page);
});

test('админ подключает Telegram-бота → агент рекламирует объявление в общую группу и в 1 клик', async ({ page, context, isMobile }) => {
  // Telegram в тестах — заглушка (tests/e2e/tg-stub.js); токен — её
  await login(page, ADMIN);
  await expect(page).toHaveURL(/admin\.html/);
  await page.getByRole('tab', { name: 'Telegram' }).click();
  const tg = page.locator('#p-telegram');
  await expect(tg.locator('#tg-token-form')).toBeAttached();
  if (await tg.locator('#tg-token').isVisible()) {
    await tg.locator('#tg-token').fill('123456789:AAHfakeTokenForTestsOnly_abcdefghijklmn');
    await tg.getByRole('button', { name: 'Подключить бота' }).click();
  }
  await expect(tg).toContainText('@zonart_promo_bot');
  const row = tg.locator('.tg-chats li', { hasText: 'ZONART Агенти' });
  if (!(await row.evaluate((li) => li.classList.contains('is-chosen')))) await row.getByRole('button', { name: 'Выбрать' }).click();
  await expect(tg.locator('.tg-chats li.is-chosen')).toContainText('ZONART Агенти');
  await expect(tg.locator('.tg-warn')).toContainText('локальном адресе');
  if (isMobile) await noHorizontalScroll(page);

  await context.clearCookies();
  await login(page, AGENT);
  await expect(page).toHaveURL(/agent\.html/);
  await page.getByRole('tab', { name: 'Мои карточки' }).click();
  await page.getByRole('button', { name: 'Рекламировать' }).first().click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByRole('heading', { name: 'Реклама объявления' })).toBeVisible();
  await expect(dlg.locator('canvas.promo-card')).toBeVisible();
  const group = dlg.locator('.promo-item', { hasText: 'Общая группа Telegram' });
  await expect(group).toContainText('ZONART Агенти');
  await expect(group.locator('input')).toBeChecked();
  await expect(dlg.locator('.promo-item', { hasText: 'Мой Telegram' }).locator('input')).toBeDisabled();
  // Выбрать все / Снять все
  await dlg.getByRole('button', { name: 'Снять все' }).click();
  await expect(dlg.locator('[data-send]')).toBeDisabled();
  await dlg.getByRole('button', { name: 'Выбрать все' }).click();
  // Текст поста для Telegram: цена, контакт агента
  await group.getByRole('button', { name: 'Текст поста' }).click();
  await expect(group.locator('.promo-text')).toContainText('💰');
  await expect(group.locator('.promo-text')).toContainText('Elena Rusu');
  if (isMobile) await noHorizontalScroll(page);
  await dlg.locator('[data-send]').click();
  await expect(dlg.getByRole('heading', { name: 'Результат' })).toBeVisible();
  await expect(dlg.locator('.promo-status .is-ok')).toContainText('Отправлено');
  const sent = await (await page.request.get(`http://127.0.0.1:${Number(process.env.E2E_PORT || 8091) + 1}/__sent`)).json();
  const last = sent.filter((x) => x.method === 'sendPhoto').at(-1);
  expect(last.chat_id).toBe('-1001234');
  expect(last.text).toContain('Elena Rusu');
  const wa = dlg.locator('.promo-share-btn[data-net="whatsapp"]');
  if (await wa.count()) await expect(wa).toHaveAttribute('href', /^https:\/\/wa\.me\/\?text=/);
  await dlg.getByRole('button', { name: 'Готово' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('админ создаёт сотрудника и сбрасывает пароль → при входе сотрудник задаёт свой пароль', async ({ page, isMobile }) => {
  test.skip(isMobile, 'таблица пользователей проверяется на компьютере');
  const email = `reset${Date.now()}@example.com`;
  await login(page, ADMIN);
  await expect(page).toHaveURL(/admin\.html/);
  await page.getByRole('button', { name: 'Создать сотрудника' }).click();
  const dlg = page.locator('.modal');
  await dlg.locator('input[name="full_name"]').fill('Sergiu Resetat');
  await dlg.locator('input[name="email"]').fill(email);
  await dlg.locator('select[name="role"]').selectOption('user'); // не агент — чтобы другие тесты видели тех же 3 агентов
  await dlg.getByRole('button', { name: 'Сохранить' }).click();
  // пароль не задан — показан сгенерированный
  await expect(page.getByRole('heading', { name: 'Учётная запись создана' })).toBeVisible();
  const firstTemp = (await page.locator('.temp-pw-value').textContent()).trim();
  expect(firstTemp).toMatch(/^[A-Za-z2-9]{12}$/);
  await page.locator('[data-done]').click();

  // сброс пароля из таблицы: подтверждение → новый временный пароль, отметка «ждёт нового пароля»
  const row = page.locator('tr', { hasText: email });
  await expect(row).toContainText('ждёт нового пароля');
  await row.getByRole('button', { name: 'Сбросить пароль' }).click();
  await expect(page.getByRole('heading', { name: 'Сбросить пароль для Sergiu Resetat?' })).toBeVisible();
  await page.locator('.modal [data-yes]').click();
  await expect(page.getByRole('heading', { name: 'Пароль сброшен' })).toBeVisible();
  const temp = (await page.locator('.temp-pw-value').textContent()).trim();
  expect(temp).not.toBe(firstTemp);
  await page.context().clearCookies();

  // старый временный пароль не действует, новый ведёт на экран «Задайте свой пароль»
  await login(page, { email, password: firstTemp });
  await expect(page.locator('#login-form .field-error, #login-form .form-error').filter({ hasText: /./ }).first()).toBeVisible();
  await login(page, { email, password: temp });
  await expect(page.getByRole('heading', { name: 'Задайте свой пароль' })).toBeVisible();
  await page.goto('/account.html');
  await expect(page).toHaveURL(/login\.html/);
  await expect(page.getByRole('heading', { name: 'Задайте свой пароль' })).toBeVisible();
  const form = page.locator('#setpw-form');
  await form.locator('#password').fill(temp);
  await form.locator('#password_confirm').fill(temp);
  await form.getByRole('button', { name: 'Сохранить пароль и войти' }).click();
  await expect(form.locator('.field-error').first()).toContainText('отличаться');
  await form.locator('#password').fill('Sergiu2026');
  await form.locator('#password_confirm').fill('Sergiu2026');
  await form.getByRole('button', { name: 'Сохранить пароль и войти' }).click();
  await expect(page).toHaveURL(/account\.html/);
  await page.context().clearCookies();
  await login(page, { email, password: 'Sergiu2026' });
  await expect(page).toHaveURL(/account\.html/);
});

test('журнал событий в админке: история каждого пользователя пишется сервером', async ({ page, isMobile }) => {
  // агент открывает объект — сервер записывает просмотр в его историю
  await login(page, AGENT);
  await expect(page).toHaveURL(/agent\.html/);
  await page.goto('/catalog.html');
  await Promise.all([
    page.waitForResponse((r) => /\/api\/listings\/\d+$/.test(new URL(r.url()).pathname) && r.ok()),
    page.locator('a.card').first().click(),
  ]);
  await expect(page).toHaveURL(/listing\.html\?id=\d+/);
  const listingId = new URL(page.url()).searchParams.get('id');
  await page.context().clearCookies();

  await login(page, ADMIN);
  await expect(page).toHaveURL(/admin\.html/);
  await page.getByRole('tab', { name: 'Журнал событий' }).click();
  await expect(page.getByRole('heading', { name: 'Все события' })).toBeVisible();
  // вверху — строка посещаемости за сегодня
  const stats = page.locator('#visit-stats');
  await expect(stats.getByRole('heading', { name: 'Статистика посещаемости за сегодня' })).toBeVisible();
  for (const label of ['Анонимные пользователи', 'Зарегистрированные пользователи', 'Новых пользователей за сегодня']) {
    await expect(stats.locator('dt', { hasText: label })).toBeVisible();
  }
  await expect(stats.locator('dd').nth(1)).toHaveText(/^[1-9]\d* · всего \d+$/); // агент и админ сегодня заходили
  if (process.env.SHOT_DIR) await stats.screenshot({ path: `${process.env.SHOT_DIR}/stats-${isMobile ? 'mobile' : 'desktop'}.png` });
  await page.getByPlaceholder('Имя или email').fill('agent@zonart');
  await page.locator('#ev-users').getByRole('button', { name: /Elena Rusu/ }).click();
  await expect(page.getByRole('heading', { name: 'Elena Rusu' })).toBeVisible();
  const view = page.locator('#ev-rows tr', { hasText: 'Просмотр объекта' }).first();
  await expect(view).toContainText(`#${listingId}`);
  await expect(page.locator('#ev-rows')).toContainText('Вход');

  // фильтр по действию и «действия над учётной записью»
  await page.locator('#ev-action').selectOption('VIEW');
  await page.locator('#ev-filter').getByRole('button', { name: 'Показать' }).click();
  await expect(page.locator('#ev-rows tr')).toHaveCount(await page.locator('#ev-rows tr', { hasText: 'Просмотр объекта' }).count());
  await page.getByRole('button', { name: 'Действия над учётной записью' }).click();
  await expect(page.locator('#ev-rows')).not.toContainText('Просмотр объекта');

  // из таблицы пользователей — сразу в историю нужного человека
  await page.getByRole('tab', { name: 'Пользователи' }).click();
  await page.locator('tr', { hasText: 'mihaela@zonart.md' }).getByRole('button', { name: 'События' }).click();
  await expect(page.getByRole('heading', { name: 'Mihaela Rotari' })).toBeVisible();
  if (isMobile) await noHorizontalScroll(page);
});

test('закрытые страницы без входа ведут на вход', async ({ page }) => {
  await page.goto('/agent.html');
  await expect(page).toHaveURL(/login\.html\?next=%2Fagent\.html/);
});

test('телефон 390 px: бургер-меню, нет горизонтальной прокрутки на страницах', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'только для ширины телефона');
  for (const url of ['/', '/catalog.html', '/listing.html?id=1', '/login.html', '/page.html?p=mortgage', '/contacts.html', '/map.html', '/agents.html', '/catalog.html?agent=2']) {
    await page.goto(url);
    await page.waitForLoadState('networkidle').catch(() => {});
    await noHorizontalScroll(page);
  }
  await page.goto('/');
  await expect(page.locator('#site-nav')).not.toBeInViewport();
  await page.locator('.burger').click();
  await expect(page.locator('#site-nav')).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(page.locator('#site-nav')).not.toBeInViewport();
});
