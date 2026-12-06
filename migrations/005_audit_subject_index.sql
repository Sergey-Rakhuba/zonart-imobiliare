-- История каждого пользователя в админке: его собственные действия (actor_id, индекс уже есть)
-- и действия других над ним (entity='user', entity_id=<id>) — для второго нужен свой индекс.
CREATE INDEX audit_logs_subject_idx ON audit_logs (entity, entity_id, id DESC);
