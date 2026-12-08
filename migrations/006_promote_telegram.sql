-- Реклама объявлений: Telegram-бот (токен и общая группа — настройки администратора),
-- чаты, где бот видел сообщения, и личный Telegram агента, подключённый через /start-код.

CREATE TABLE app_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE telegram_chats (
  chat_id    TEXT PRIMARY KEY,
  type       TEXT NOT NULL,              -- private | group | supergroup | channel
  title      TEXT NOT NULL DEFAULT '',
  username   TEXT NOT NULL DEFAULT '',
  active     BOOLEAN NOT NULL DEFAULT TRUE,  -- FALSE, если бота удалили из чата
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE users
  ADD COLUMN telegram_chat_id TEXT,
  ADD COLUMN telegram_username TEXT,
  ADD COLUMN telegram_link_code TEXT,
  ADD COLUMN telegram_link_expires TIMESTAMPTZ;
CREATE UNIQUE INDEX users_telegram_link_code_uq ON users (telegram_link_code) WHERE telegram_link_code IS NOT NULL;
