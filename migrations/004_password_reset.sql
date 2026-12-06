-- Сброс пароля администратором и обязательная смена пароля при первом входе.
-- must_change_password = TRUE: пользователь вошёл с временным паролем от администратора
-- и не получит доступа к сайту, пока не задаст свой (сессия в стадии pending_password).
ALTER TABLE users ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE sessions DROP CONSTRAINT sessions_stage_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_stage_check CHECK (stage IN ('full','pending_phone','pending_password'));
