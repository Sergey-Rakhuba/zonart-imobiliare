# Выгрузка ZONART IMOBILIARE на хостинг

## Что нужно от хостинга

- **Node.js 22** или новее. Сайт — это программа на Node.js, а не набор HTML-файлов, поэтому **обычный хостинг только с PHP не подойдёт** (даже если там есть MySQL).
- **PostgreSQL** 14+ (рекомендуется 16). Если у хостинга его нет — бесплатная облачная база [Neon](https://neon.tech).
- **HTTPS** (бесплатный сертификат есть у всех вариантов ниже).

Архив для выгрузки собирается командой `npm run release` → `release/zonart-imobiliare-<версия>.zip`. В нём только файлы сайта: без тестов, `node_modules`, `.env` и резервных копий. Зависимости хостинг ставит сам командой `npm ci --omit=dev`.

Ниже варианты — выберите один. **Сейчас сайт работает по варианту 0 (Neon); готовится переезд на свой сервер netcup — вариант B, пошагово в [SERVER.md](SERVER.md).**

---

## Вариант 0. Всё в Neon: база и сайт (работает сейчас)

Адрес сайта: **https://br-summer-forest-bdqym015-zonart.compute.c-8.us-east-2.aws.neon.tech**

- База — Neon Postgres, проект `curly-feather-56712426`, ветка `production` (AWS us-east-2).
- Сайт — Neon Function `zonart` в том же регионе (описана в `neon.ts`). Внутри — то же Express-приложение:
  `src/neon-function.js` поднимает его и передаёт ему запросы. Миграции применяются сами при старте.
- Фото обрабатывает `sharp` в сборке WebAssembly: родная сборка не помещается в лимит Neon (архив до 10 МБ).

**Обновить сайт** после изменений в коде (в папке проекта, нужен Node.js 22+):
```bash
npx neon@latest login
```
```bash
npm install && npm run deploy:neon
```
`deploy:neon` собирает `dist/neon` и выполняет `neon deploy --env .env`. Секрет `SESSION_SECRET` уже сохранён в Neon;
новый можно задать строкой `ZONART_SESSION_SECRET=...` в `.env`. Вход через Google — `GOOGLE_CLIENT_ID` и `GOOGLE_CLIENT_SECRET`
в `.env`, затем `npm run deploy:neon` (и адрес сайта в *Authorized JavaScript origins* в Google Cloud Console).

**Логи:** `npx neon@latest logs query --branch production --source function --since 1h`

**Свой домен:** https://neon.com/docs/compute/functions/custom-domains — после подключения задайте `APP_URL=https://ваш-домен`
через `npx neon@latest functions deploy zonart --src dist/neon --no-bundle --env APP_URL=https://ваш-домен`.

**Ограничения:** функция засыпает без посетителей (первый заход после паузы — на пару секунд дольше);
лимит заявок с одного IP считается приблизительно — Neon не гарантирует настоящий IP посетителя.

---

## Вариант A. Render + Neon (проще всего, есть бесплатный тариф)

### 1. База данных в Neon
База уже создана: проект Neon `curly-feather-56712426`, ветка `production` (регион AWS us-east-2, Огайо, PostgreSQL 18). Строки подключения:
- в Neon Console → проект → **Connect**: строка **с** галочкой *Connection pooling* (адрес с `-pooler`) — для `DATABASE_URL`, **без** неё — для `DATABASE_URL_UNPOOLED`;
- или в Терминале, в папке проекта, `npx neon@latest deploy` — запишет обе в `.env`.

Таблицы, первый администратор и демо-данные создаются сами при первом запуске сайта.

### 2. Сайт в Render
1. Зарегистрируйтесь на https://render.com через GitHub и разрешите доступ к репозиторию `zonart-imobiliare`.
2. **New → Blueprint** → выберите репозиторий. Render прочитает `render.yaml` (регион Ohio — рядом с базой) и попросит заполнить:
   - `DATABASE_URL` — строка Neon с `-pooler`;
   - `DATABASE_URL_UNPOOLED` — строка Neon без `-pooler` (для миграций);
   - `APP_URL` — адрес сайта, например `https://zonart-imobiliare.onrender.com` (точный адрес Render покажет после создания; его можно вписать позже в **Environment**);
   - `ADMIN_EMAIL`, `ADMIN_PASSWORD` — вход первого администратора (пароль: 8+ символов, буквы и цифры);
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — можно оставить пустыми.
3. **Apply**. Через 3–5 минут сайт откроется по адресу `https://<имя>.onrender.com`.
4. В **Logs** найдите строку `[seed] создан демо-агент … — пароль: …` — это пароль демо-агентов (он случайный).
5. Когда наполните сайт своими объектами, в **Environment** поставьте `SEED_DEMO=0`.

**Свой домен:** Settings → Custom Domains → добавить `zonart.md` и прописать у регистратора домена записи, которые покажет Render. После этого поменяйте `APP_URL` на `https://zonart.md`.

**Важно про бесплатный тариф Render:** после 15 минут без посетителей сайт «засыпает», и первый заход после этого открывается 30–60 секунд. Для рабочего сайта нужен платный тариф Starter (около $7 в месяц). Обновления: каждый `git push` в `main` Render выкладывает сам.

---

## Вариант B. Свой сервер (VPS) с Docker — полный контроль, HTTPS автоматически

**Пошаговая инструкция для сервера netcup — [SERVER.md](SERVER.md)** (на украинском). Всё делается с Mac через
`ZONART.command` → 11 «Сервер»: SSH-ключ, установка, перенос базы из Neon, обновление, резервные копии.
На сервере работает `deploy/server/server.sh` (Ubuntu 24.04):

| Команда | Что делает |
|---|---|
| `prepare` | Docker, фаервол ufw (22/80/443), fail2ban, автообновления безопасности, swap 4 ГБ, вход только по ключу |
| `install <домен> <email>` | `.env` со случайными паролями, настройка памяти PostgreSQL под RAM, запуск, HTTPS, копия базы каждую ночь в 03:30 |
| `update` | пересборка и перезапуск после загрузки нового кода |
| `import-neon` | перенос базы из Neon (строка подключения — в stdin), со сверкой количества записей и проверкой журнала |
| `backup` / `restore <файл>` | копия `pg_dump` в `/srv/zonart/backups` (хранятся 7 последних) / восстановление |
| `status` / `logs` | состояние, размер базы, место на диске (предупреждение при заполнении > 80 %) / журнал |

Вручную на любом VPS: A-записи `@` и `www` → IP сервера, Docker, затем в папке сайта
`cp .env.production.example .env`, заполнить `DOMAIN`, `SESSION_SECRET`, `POSTGRES_PASSWORD`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` и
`docker compose -f docker-compose.prod.yml up -d --build`. База будет в `./data/postgres` (или в `DATA_DIR` из `.env`).

---

## Вариант C. Хостинг с cPanel и «Setup Node.js App»

Подходит, только если в cPanel есть раздел **Setup Node.js App** с версией **Node.js 22** и есть **PostgreSQL** (или используйте Neon из варианта A). Если такого раздела нет — хостинг не подходит, уточните у поддержки.

1. **PostgreSQL:** в cPanel → PostgreSQL Databases создайте базу и пользователя, дайте пользователю все права. Строка подключения: `postgres://ПОЛЬЗОВАТЕЛЬ:ПАРОЛЬ@localhost:5432/БАЗА`. (Или строка из Neon.)
2. **Файлы:** File Manager → в домашней папке загрузите `zonart-imobiliare-1.1.0.zip` → Extract.
3. **Setup Node.js App → Create Application:**
   - Node.js version: **22**;
   - Application mode: **Production**;
   - Application root: `zonart-imobiliare-1.1.0`;
   - Application URL: ваш домен;
   - Application startup file: `src/server.js`.
4. В том же окне добавьте **Environment variables**: `NODE_ENV=production`, `APP_URL=https://ваш-домен`, `SESSION_SECRET`, `DATABASE_URL` (для Neon ещё `DATABASE_URL_UNPOOLED`; строки Neon уже содержат `?sslmode=require`), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `TRUST_PROXY=1`, при желании `SEED_DEMO=1`.
5. Нажмите **Run NPM Install**, затем **Start App** (или Restart).
6. Включите HTTPS: cPanel → SSL/TLS Status → **Run AutoSSL**.

---

## После запуска — проверка

1. Откройте `https://ваш-домен/healthz` — должно быть `{"ok":true}` (сервер и база работают).
2. Откройте сайт, войдите как администратор (`ADMIN_EMAIL` / `ADMIN_PASSWORD`).
3. Админка → **Тексты**: телефон, адрес, email агентства. **Слайды**: свои фото.
4. Если включали демо-данные: замените демо-объекты своими, а демо-агентов (Elena Rusu, Andrei Cojocaru, Mihaela Rotari) заблокируйте в **Пользователи**, затем `SEED_DEMO=0`.
5. Вход через Google: в Google Cloud Console → Credentials → ваш OAuth client → **Authorized JavaScript origins** добавьте `https://ваш-домен`, впишите `GOOGLE_CLIENT_ID` и `GOOGLE_CLIENT_SECRET` в переменные хостинга и перезапустите сайт.
6. Админка → **База данных → Проверить журнал** — должно быть «Журнал цел».

## Резервные копии

- Админка → **База данных → Скачать резервную копию** — вся база (с фото) одним файлом `.json.gz`.
- Neon и Render хранят свои снимки базы.
- Свой сервер: копия каждую ночь в `/srv/zonart/backups`; раз в неделю скачивайте копию на Mac — `ZONART.command` → 11 → 7.
