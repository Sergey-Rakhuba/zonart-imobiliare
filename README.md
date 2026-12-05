# ZONART IMOBILIARE

Сайт агентства недвижимости **ZONART IMOBILIARE** («Proprietăți Premium», Кишинёв) на трёх языках: RO / РУС / EN.
Полное техническое задание: [`docs/specs/2026-12-02-zonart-site-design.md`](docs/specs/2026-12-02-zonart-site-design.md).

## Стек

- **Бэкенд:** Node.js 22+, Express, PostgreSQL 16 (локально — Docker Compose или обычная установка, в облаке — Neon)
- **Фронтенд:** статические HTML/CSS/JS-страницы (ES-модули), без сборки
- **Фото** хранятся в БД (bytea, WebP), так что сайт переносится вместе с базой
- **Вход:** email + пароль и Google (OAuth 2.0, Google Identity Services)

## Что есть на сайте

- Прелоадер (~8 с, пропускается кликом): слова «Мы — работаем — Надежно! — Удобно! — Быстро!» по очереди в центре, затем логотип из тумана; слайдер (6 слайдов, смена каждые 6 с, стрелки, точки, свайп), светлая и тёмная темы, анимации с учётом `prefers-reduced-motion`
- Левое меню с выпадающими типами объектов, каталог с фильтрами и пагинацией на сервере, поиск на карте
- Страница объекта: галерея, характеристики, кнопки «Заказать презентацию», «Консультация», «Купить» — заявка без входа (имя + телефон), не больше 10 в час с одного IP, уходит агенту карточки
- Ипотечный калькулятор, «Услуги», «О нас», «Блог», «Контакты» с формой обращения
- Регистрация: ФИО, email, телефон с кодом страны (по умолчанию Молдова +373), пароль и подтверждение, соцсеть — по желанию. Вход через Google; после первого входа Google просит указать телефон
- Личный кабинет: профиль, избранное, корзина (без оплаты), история просмотров и покупок
- Кабинет агента: задачи (заявки), календарь с переносами и историей переносов, свои карточки со служебными полями (кадастр, контакт владельца, комиссия, заметки) и фото
- Админ-панель: пользователи, роли и блокировка, тексты и слайды на трёх языках, обращения, работа с БД (размер, строки, миграции, проверка журнала, резервная копия, экспорт объектов в JSON)
- Логи (админ и директор): слева список сотрудников, справа таблица «дата / кто / событие / было / стало» с фильтрами и пагинацией

### Безопасность

- Пароли — scrypt с солью; после 5 неудачных попыток вход блокируется на 15 минут
- Сессии в HttpOnly-cookie, в БД хранится только хеш токена, срок 12 часов, сброс при смене роли или блокировке
- CSRF (подписанный double-submit + проверка Origin), helmet с CSP, лимиты запросов, только параметризованный SQL
- Фото проверяются по содержимому (не по расширению), лимит 5 МБ
- Журнал `audit_logs`: запись в той же транзакции, что и изменение; одна строка на каждое изменённое поле; вход, неудачный вход, выход, отказ в доступе (DENIED) и чтение служебных полей; хеши паролей не пишутся. UPDATE/DELETE/TRUNCATE запрещены триггерами, строки связаны цепочкой хешей — подмену в обход триггеров находит проверка в админке

## Запуск

### Вариант 1. Docker Compose (одна команда)

Нужен Docker Desktop (Windows/macOS) или Docker Engine (Linux).

```bash
git clone https://github.com/Sergey-Rakhuba/zonart-imobiliare.git
```

```bash
cd zonart-imobiliare
```

```bash
cp .env.example .env
```

Откройте `.env` и впишите свои `ADMIN_EMAIL` и `ADMIN_PASSWORD` (это первый администратор). Затем:

```bash
docker compose up --build
```

Сайт: http://localhost:8080. База PostgreSQL поднимается в соседнем контейнере, миграции и демо-данные применяются сами (`SEED_DEMO=1` по умолчанию в compose).

Если на главной нет слайдов и в каталоге пусто — демо-данные не загрузились (в `.env` стоит `SEED_DEMO=0`). Загрузить их в работающий сайт (во втором окне терминала, в папке проекта):

```bash
docker compose exec app node scripts/seed.js
```

Данные хранятся в томе `pgdata` и переживают перезапуск. Другой порт: `HOST_PORT=9000 docker compose up`.

### Вариант 2. Без Docker (Node.js + PostgreSQL)

1. Установите Node.js 22+ и PostgreSQL 16.
2. Создайте пользователя и базы (в `psql` под суперпользователем):
   ```sql
   CREATE ROLE zonart LOGIN PASSWORD 'zonart';
   CREATE DATABASE zonart OWNER zonart;
   CREATE DATABASE zonart_test OWNER zonart;
   ```
3. В папке проекта:
   ```bash
   cp .env.example .env
   ```
   ```bash
   npm install
   ```
   ```bash
   npm run seed
   ```
   ```bash
   npm run dev
   ```
4. Откройте http://localhost:8080.

`npm run dev` перезапускает сервер при изменении кода; `npm start` — обычный запуск. Миграции применяются автоматически при старте.

### Демо-доступы (после `npm run seed`)

| Роль | Email | Пароль |
|---|---|---|
| Администратор | из `ADMIN_EMAIL` в `.env` | из `ADMIN_PASSWORD` |
| Агент | `agent@zonart.md` | `Agent2026!` (на сайте в Neon пароль другой) |

Директора и других агентов создаёт администратор в админ-панели (вкладка «Пользователи»). Обычный пользователь регистрируется сам на странице «Войти».

## Команды

| Команда | Что делает |
|---|---|
| `npm run dev` | сервер с автоперезапуском |
| `npm start` | сервер |
| `npm run build` | проверка перед выкладкой: синтаксис всех JS, загрузка модулей сервера, порядок миграций (сборки у сайта нет) |
| `npm run migrate` | применить миграции из `migrations/` (для Neon — по `DATABASE_URL_UNPOOLED`) |
| `npm run seed` | демо-данные: агент, 9 объектов с фото, 6 слайдов, тексты (повторный запуск ничего не дублирует) |
| `npm run deploy:neon` | собрать `dist/neon` и выложить сайт в Neon Function (`neon deploy`) |
| `npm run release` | архив для выгрузки на хостинг: `release/zonart-imobiliare-<версия>.zip` (см. [DEPLOY.md](DEPLOY.md)) |
| `npm run backup` | резервная копия всей БД в `backups/zonart-<дата>.json.gz` (фото внутри, в base64) |
| `npm test` | API-тесты (`node --test`) на отдельной базе `<имя_БД>_test` |
| `npm run test:e2e` | браузерные тесты Playwright: компьютер 1440 px и телефон 390 px |

Перед `npm run test:e2e` один раз установите браузер: `npx playwright install chromium`. Тесты сами поднимают сервер на порту 8091 и **очищают** тестовую базу — рабочую базу они не трогают.

## Логотип

Сейчас логотип нарисован в SVG по присланному образцу (`window.zonartLogo` в `public/js/boot.js`). Чтобы поставить свой файл, положите его как `public/img/logo-owner.svg` (или `.png`, `.webp`, `.jpg`) — сайт подхватит его в шапке и подвале (прелоадер и страница входа остаются с SVG-версией).

## Вход через Google

1. Откройте https://console.cloud.google.com/ и создайте проект (или выберите существующий).
2. **APIs & Services → OAuth consent screen**: тип *External*, название «ZONART IMOBILIARE», ваш email поддержки, сохранить. Пока приложение в режиме *Testing*, добавьте свой Gmail в *Test users*.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**.
4. *Application type*: **Web application**, имя любое.
5. *Authorized JavaScript origins* → **Add URI** → `http://localhost:8080` (для облака добавьте и боевой адрес, например `https://zonart.onrender.com`). *Authorized redirect URIs* не нужны — используется всплывающее окно Google.
6. **Create** → скопируйте *Client ID* и *Client secret*.
7. Впишите в `.env`:
   ```
   GOOGLE_CLIENT_ID=1234567890-xxxx.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=GOCSPX-xxxx
   ```
8. Перезапустите сервер. На странице «Войти» появится кнопка Google. Без этих значений кнопка просто скрыта.

## Выгрузка на хостинг

**Сейчас сайт работает в Neon:** https://br-summer-forest-bdqym015-zonart.compute.c-8.us-east-2.aws.neon.tech (база и сайт — в Neon, обновление — `npm run deploy:neon`, см. DEPLOY.md, вариант 0).

Подробная инструкция — [DEPLOY.md](DEPLOY.md): Render + Neon, свой сервер с Docker и автоматическим HTTPS (`docker-compose.prod.yml` + Caddy) или хостинг с cPanel. Архив для выгрузки собирается командой `npm run release`.

## Структура

```
src/            сервер: app.js, routes/ (auth, public, account, agent, admin, logs), lib/, middleware/
migrations/     SQL-миграции (001 — таблицы, 002 — журнал audit_logs)
public/         страницы, css/style.css, js/ (core.js, i18n.js, pages/*.js)
scripts/        migrate, seed, backup
tests/api/      API-тесты, tests/e2e/ — Playwright
```
