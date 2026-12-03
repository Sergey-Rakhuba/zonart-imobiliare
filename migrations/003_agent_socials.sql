-- Соцсети и мессенджеры агента для публичной карточки: {"facebook": "https://...", "viber": "viber://chat?number=%2B373..."}
-- Значения проверяются и приводятся к ссылке на сервере (src/lib/socials.js).
ALTER TABLE users ADD COLUMN socials JSONB NOT NULL DEFAULT '{}'::jsonb;
