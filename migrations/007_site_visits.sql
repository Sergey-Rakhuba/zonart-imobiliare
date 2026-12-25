-- Статистика посещаемости: одна строка на посетителя в день.
-- Анонимный посетитель — хеш (секрет + день + IP + браузер): сам IP не хранится, отпечаток меняется каждый день.
-- Вошедший пользователь — 'u:<id>'.
CREATE TABLE site_visits (
  day       DATE NOT NULL,
  visitor   TEXT NOT NULL,
  user_id   BIGINT REFERENCES users(id) ON DELETE SET NULL,
  hits      INT NOT NULL DEFAULT 1,
  first_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (day, visitor)
);
CREATE INDEX site_visits_user_idx ON site_visits(user_id) WHERE user_id IS NOT NULL;
