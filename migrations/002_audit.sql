-- Журнал действий с защитой от подмены.
-- * UPDATE / DELETE / TRUNCATE запрещены триггерами.
-- * Каждая строка хранит хэш предыдущей (prev_hash) и свой хэш (hash) — цепочка.
--   Изменить любую строку в обход триггеров, не сломав цепочку, нельзя: проверка это покажет.

CREATE SEQUENCE audit_logs_id_seq;
CREATE TABLE audit_logs (
  id          BIGINT PRIMARY KEY,           -- выдаётся триггером под блокировкой, строго по порядку цепочки
  created_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  actor_id    BIGINT,
  actor_role  TEXT,
  action      TEXT NOT NULL,       -- CREATE, UPDATE, DELETE, LOGIN, LOGIN_FAILED, LOGOUT, DENIED, READ_SENSITIVE ...
  entity      TEXT NOT NULL DEFAULT '',
  entity_id   TEXT NOT NULL DEFAULT '',
  field       TEXT NOT NULL DEFAULT '',
  old_value   TEXT,
  new_value   TEXT,
  ip          TEXT NOT NULL DEFAULT '',
  prev_hash   TEXT NOT NULL DEFAULT '',
  hash        TEXT NOT NULL DEFAULT ''
);
CREATE INDEX audit_logs_actor_idx ON audit_logs(actor_id, id DESC);
CREATE INDEX audit_logs_action_idx ON audit_logs(action, id DESC);

CREATE FUNCTION audit_compute_hash(
  p_prev TEXT, p_id BIGINT, p_created TIMESTAMPTZ, p_actor BIGINT, p_role TEXT,
  p_action TEXT, p_entity TEXT, p_entity_id TEXT, p_field TEXT, p_old TEXT, p_new TEXT, p_ip TEXT
) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(concat_ws(E'\x1f',
    p_prev, p_id::text,
    to_char(p_created AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
    coalesce(p_actor::text, '-'), coalesce(p_role, '-'), p_action, p_entity, p_entity_id, p_field,
    coalesce(p_old, E'\x01NULL'), coalesce(p_new, E'\x01NULL'), p_ip), 'UTF8')), 'hex')
$$;

CREATE FUNCTION audit_logs_before_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_prev TEXT;
BEGIN
  -- Сериализуем вставки в журнал до конца транзакции, чтобы цепочка шла строго по порядку id.
  PERFORM pg_advisory_xact_lock(7710301);
  NEW.id := nextval('audit_logs_id_seq');
  NEW.created_at := clock_timestamp();
  SELECT hash INTO v_prev FROM audit_logs ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := coalesce(v_prev, 'GENESIS');
  NEW.hash := audit_compute_hash(NEW.prev_hash, NEW.id, NEW.created_at, NEW.actor_id, NEW.actor_role,
    NEW.action, NEW.entity, NEW.entity_id, NEW.field, NEW.old_value, NEW.new_value, NEW.ip);
  RETURN NEW;
END $$;

CREATE TRIGGER audit_logs_chain BEFORE INSERT ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_before_insert();

CREATE FUNCTION audit_logs_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % is forbidden', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_immutable();

-- Проверка целостности: возвращает первые нарушения цепочки (пусто = журнал цел).
CREATE FUNCTION audit_verify() RETURNS TABLE(bad_id BIGINT, reason TEXT) LANGUAGE sql STABLE AS $$
  WITH ordered AS (
    SELECT a.*, lag(a.hash) OVER (ORDER BY a.id) AS expected_prev,
           row_number() OVER (ORDER BY a.id) AS rn
    FROM audit_logs a
  )
  SELECT id, CASE
      WHEN rn = 1 AND prev_hash <> 'GENESIS' THEN 'first row must start the chain'
      WHEN rn > 1 AND prev_hash IS DISTINCT FROM expected_prev THEN 'prev_hash mismatch (row removed or reordered)'
      ELSE 'hash mismatch (row modified)' END
  FROM ordered
  WHERE (rn = 1 AND prev_hash <> 'GENESIS')
     OR (rn > 1 AND prev_hash IS DISTINCT FROM expected_prev)
     OR hash <> audit_compute_hash(prev_hash, id, created_at, actor_id, actor_role, action, entity,
                                   entity_id, field, old_value, new_value, ip)
  ORDER BY id
  LIMIT 50
$$;
