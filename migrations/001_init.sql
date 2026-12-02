-- ZONART IMOBILIARE: основная схема

CREATE TABLE users (
  id            BIGSERIAL PRIMARY KEY,
  email         TEXT NOT NULL,
  full_name     TEXT NOT NULL,
  password_hash TEXT,                         -- NULL у тех, кто зарегистрирован только через Google
  phone_code    TEXT,                         -- например +373
  phone         TEXT,                         -- национальная часть номера, только цифры
  social        TEXT,
  google_sub    TEXT UNIQUE,
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','agent','admin','director')),
  is_blocked    BOOLEAN NOT NULL DEFAULT FALSE,
  failed_logins INT NOT NULL DEFAULT 0,
  locked_until  TIMESTAMPTZ,
  lang          TEXT NOT NULL DEFAULT 'ro',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));

CREATE TABLE sessions (
  id          BIGSERIAL PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,           -- sha256 от токена; сам токен хранится только в cookie
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stage       TEXT NOT NULL DEFAULT 'full' CHECK (stage IN ('full','pending_phone')),
  ip          TEXT,
  user_agent  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE listings (
  id               BIGSERIAL PRIMARY KEY,
  agent_id         BIGINT NOT NULL REFERENCES users(id),
  deal             TEXT NOT NULL CHECK (deal IN ('sale','rent')),
  type             TEXT NOT NULL CHECK (type IN ('apartment','house','commercial','land')),
  is_new_build     BOOLEAN NOT NULL DEFAULT FALSE,
  title_ro         TEXT NOT NULL,
  title_ru         TEXT NOT NULL,
  title_en         TEXT NOT NULL,
  description_ro   TEXT NOT NULL DEFAULT '',
  description_ru   TEXT NOT NULL DEFAULT '',
  description_en   TEXT NOT NULL DEFAULT '',
  district         TEXT NOT NULL,
  address          TEXT NOT NULL DEFAULT '',
  rooms            INT,
  area             NUMERIC(10,2),
  floor            INT,
  floors_total     INT,
  price            NUMERIC(14,2) NOT NULL CHECK (price >= 0),
  currency         TEXT NOT NULL DEFAULT 'EUR',
  lat              DOUBLE PRECISION,
  lng              DOUBLE PRECISION,
  status           TEXT NOT NULL DEFAULT 'hidden' CHECK (status IN ('published','hidden')),
  -- служебные поля: публичный API их не отдаёт
  cadastral_number TEXT NOT NULL DEFAULT '',
  owner_contact    TEXT NOT NULL DEFAULT '',
  commission       TEXT NOT NULL DEFAULT '',
  notes            TEXT NOT NULL DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX listings_filter_idx ON listings(status, deal, type, district);
CREATE INDEX listings_agent_idx ON listings(agent_id);

CREATE TABLE listing_photos (
  id          BIGSERIAL PRIMARY KEY,
  listing_id  BIGINT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  mime        TEXT NOT NULL,
  data        BYTEA NOT NULL,                 -- сжатое изображение (WebP)
  thumb       BYTEA NOT NULL,                 -- миниатюра для карточек
  width       INT,
  height      INT,
  sort        INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX listing_photos_listing_idx ON listing_photos(listing_id, sort);

CREATE TABLE leads (
  id          BIGSERIAL PRIMARY KEY,
  listing_id  BIGINT REFERENCES listings(id) ON DELETE SET NULL,
  agent_id    BIGINT REFERENCES users(id),
  user_id     BIGINT REFERENCES users(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('presentation','consultation','buy')),
  name        TEXT NOT NULL,
  phone       TEXT NOT NULL,
  message     TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','scheduled','rejected')),
  comment     TEXT NOT NULL DEFAULT '',
  ip          TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX leads_agent_idx ON leads(agent_id, status, kind);

CREATE TABLE calendar_events (
  id                BIGSERIAL PRIMARY KEY,
  agent_id          BIGINT NOT NULL REFERENCES users(id),
  lead_id           BIGINT REFERENCES leads(id) ON DELETE SET NULL,
  listing_id        BIGINT REFERENCES listings(id) ON DELETE SET NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('presentation','consultation','buy','showing','meeting','other')),
  title             TEXT NOT NULL,
  starts_at         TIMESTAMPTZ NOT NULL,
  duration_min      INT NOT NULL CHECK (duration_min BETWEEN 5 AND 1440),
  status            TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done','failed')),
  comment           TEXT NOT NULL DEFAULT '',
  result_comment    TEXT NOT NULL DEFAULT '',
  reschedule_count  INT NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX calendar_events_agent_idx ON calendar_events(agent_id, starts_at);

CREATE TABLE event_reschedules (
  id          BIGSERIAL PRIMARY KEY,
  event_id    BIGINT NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
  n           INT NOT NULL,
  old_start   TIMESTAMPTZ NOT NULL,
  new_start   TIMESTAMPTZ NOT NULL,
  reason      TEXT NOT NULL,
  created_by  BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE favorites (
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id  BIGINT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, listing_id)
);

CREATE TABLE cart_items (
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id  BIGINT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, listing_id)
);

CREATE TABLE listing_views (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id  BIGINT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  viewed_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX listing_views_user_idx ON listing_views(user_id, viewed_at DESC);

CREATE TABLE purchases (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id  BIGINT REFERENCES listings(id) ON DELETE SET NULL,
  lead_id     BIGINT REFERENCES leads(id) ON DELETE SET NULL,
  price       NUMERIC(14,2),
  currency    TEXT,
  title       TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'requested',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE contact_messages (
  id          BIGSERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  email       TEXT NOT NULL DEFAULT '',
  phone       TEXT NOT NULL DEFAULT '',
  message     TEXT NOT NULL,
  handled     BOOLEAN NOT NULL DEFAULT FALSE,
  ip          TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE site_texts (
  key         TEXT PRIMARY KEY,
  ro          TEXT NOT NULL DEFAULT '',
  ru          TEXT NOT NULL DEFAULT '',
  en          TEXT NOT NULL DEFAULT '',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE slides (
  id           BIGSERIAL PRIMARY KEY,
  sort         INT NOT NULL DEFAULT 0,
  scene        TEXT NOT NULL DEFAULT 'city',  -- какой рисунок-заглушка показывать, пока нет фото
  title_ro     TEXT NOT NULL DEFAULT '',
  title_ru     TEXT NOT NULL DEFAULT '',
  title_en     TEXT NOT NULL DEFAULT '',
  subtitle_ro  TEXT NOT NULL DEFAULT '',
  subtitle_ru  TEXT NOT NULL DEFAULT '',
  subtitle_en  TEXT NOT NULL DEFAULT '',
  cta_ro       TEXT NOT NULL DEFAULT '',
  cta_ru       TEXT NOT NULL DEFAULT '',
  cta_en       TEXT NOT NULL DEFAULT '',
  link         TEXT NOT NULL DEFAULT '/catalog.html',
  image        BYTEA,
  image_mime   TEXT,
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
