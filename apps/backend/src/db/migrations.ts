/**
 * Schema migrations, applied in order, each once, inside a transaction.
 * Rule from the design: migrations only ADD tables/columns, so an older app version can still read a newer DB
 * while it waits to be updated. Never edit a migration that has shipped; add a new one.
 *
 * Sync classes (see TECH-SPEC): R = editable record merged per field, A = append-only, J = job state, L = local only.
 */
export interface Migration {
  id: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: "core",
    sql: `
-- L: per-machine values (device id, last HLC, sync salt). Never synced.
CREATE TABLE local_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Outbox: one row per change, written in the same transaction as the change.
CREATE TABLE sync_outbox (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id       TEXT NOT NULL UNIQUE,
  device_id      TEXT NOT NULL,
  hlc            TEXT NOT NULL,
  entity         TEXT NOT NULL,
  entity_id      TEXT NOT NULL,
  op             TEXT NOT NULL CHECK (op IN ('insert','update','delete')),
  fields         TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  created_at     TEXT NOT NULL,
  sent_at        TEXT
);
CREATE INDEX sync_outbox_unsent ON sync_outbox(seq) WHERE sent_at IS NULL;

-- Import progress per peer (filled from phase 3).
CREATE TABLE sync_cursors (
  peer_device_id TEXT PRIMARY KEY,
  peer_seq       INTEGER NOT NULL DEFAULT 0,
  acked_seq      INTEGER NOT NULL DEFAULT 0,
  updated_at     TEXT NOT NULL
);

-- Last HLC per field of R-class records, used for per-field merge.
CREATE TABLE sync_field_clock (
  entity    TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  field     TEXT NOT NULL,
  hlc       TEXT NOT NULL,
  PRIMARY KEY (entity, entity_id, field)
);

-- R: websites.
CREATE TABLE websites (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  url               TEXT NOT NULL,
  notes             TEXT NOT NULL DEFAULT '',
  priority          INTEGER NOT NULL DEFAULT 2,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  hlc               TEXT NOT NULL,
  deleted_at        TEXT,
  version           INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX websites_url_live ON websites(url) WHERE deleted_at IS NULL;

-- L: encrypted secrets (WordPress application passwords, OAuth tokens). Ciphertext only.
CREATE TABLE secrets (
  id           TEXT PRIMARY KEY,
  owner_entity TEXT NOT NULL,
  owner_id     TEXT NOT NULL,
  name         TEXT NOT NULL,
  ciphertext   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (owner_entity, owner_id, name)
);
`,
  },
  {
    id: 2,
    name: "web_auth",
    sql: `
-- Web app login (C8). Not synced; local to the server.
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
-- Only the SHA-256 of the session token is stored.
CREATE TABLE sessions (
  token_hash   TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  ip           TEXT NOT NULL DEFAULT '',
  user_agent   TEXT NOT NULL DEFAULT ''
);
CREATE INDEX sessions_user ON sessions(user_id);
`,
  },
  {
    id: 3,
    name: "wordpress",
    sql: `
-- WordPress connection per website (password lives in secrets, via Vault).
CREATE TABLE wp_connections (
  website_id   TEXT PRIMARY KEY REFERENCES websites(id),
  username     TEXT NOT NULL,
  site_name    TEXT NOT NULL DEFAULT '',
  seo_plugin   TEXT NOT NULL DEFAULT '',
  connected_at TEXT NOT NULL,
  last_error   TEXT
);
-- Health checks (uptime, speed, SSL). Append-only, pruned to 90 days.
CREATE TABLE site_checks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  website_id    TEXT NOT NULL REFERENCES websites(id),
  checked_at    TEXT NOT NULL,
  http_status   INTEGER,
  response_ms   INTEGER,
  ssl_days_left INTEGER,
  error         TEXT
);
CREATE INDEX site_checks_site_time ON site_checks(website_id, checked_at);
-- Cache of WordPress posts with the SEO audit result. Rebuilt from WordPress, safe to drop.
CREATE TABLE wp_posts (
  website_id    TEXT NOT NULL REFERENCES websites(id),
  wp_id         INTEGER NOT NULL,
  type          TEXT NOT NULL DEFAULT 'post',
  status        TEXT NOT NULL,
  title         TEXT NOT NULL,
  link          TEXT NOT NULL,
  slug          TEXT NOT NULL,
  modified_at   TEXT NOT NULL,
  word_count    INTEGER NOT NULL,
  seo_title     TEXT,
  seo_desc      TEXT,
  score         INTEGER NOT NULL,
  issues        TEXT NOT NULL,
  fetched_at    TEXT NOT NULL,
  PRIMARY KEY (website_id, wp_id, type)
);
`,
  },
  {
    id: 4,
    name: "search_console_keywords",
    sql: `
-- Which Search Console property belongs to a website (sc-domain:x or https://x/).
CREATE TABLE gsc_sites (
  website_id TEXT PRIMARY KEY REFERENCES websites(id),
  property   TEXT NOT NULL,
  synced_at  TEXT
);
-- Daily site totals.
CREATE TABLE gsc_daily (
  website_id  TEXT NOT NULL,
  date        TEXT NOT NULL,
  clicks      INTEGER NOT NULL,
  impressions INTEGER NOT NULL,
  ctr         REAL NOT NULL,
  position    REAL NOT NULL,
  PRIMARY KEY (website_id, date)
);
-- Top queries over the last 28 days (replaced on every sync).
CREATE TABLE gsc_top_queries (
  website_id  TEXT NOT NULL,
  query       TEXT NOT NULL,
  clicks      INTEGER NOT NULL,
  impressions INTEGER NOT NULL,
  ctr         REAL NOT NULL,
  position    REAL NOT NULL,
  PRIMARY KEY (website_id, query)
);
-- Tracked keywords and their daily position from Search Console.
CREATE TABLE keywords (
  id         TEXT PRIMARY KEY,
  website_id TEXT NOT NULL REFERENCES websites(id),
  keyword    TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (website_id, keyword)
);
CREATE TABLE keyword_daily (
  keyword_id  TEXT NOT NULL REFERENCES keywords(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,
  clicks      INTEGER NOT NULL,
  impressions INTEGER NOT NULL,
  position    REAL NOT NULL,
  PRIMARY KEY (keyword_id, date)
);
`,
  },
  {
    id: 5,
    name: "articles",
    sql: `
-- Articles written by Claude (W16) and their WordPress post once published (W17).
CREATE TABLE articles (
  id           TEXT PRIMARY KEY,
  website_id   TEXT NOT NULL REFERENCES websites(id),
  keyword      TEXT NOT NULL,
  notes        TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL, -- writing | ready | failed | published
  title        TEXT NOT NULL DEFAULT '',
  slug         TEXT NOT NULL DEFAULT '',
  meta_desc    TEXT NOT NULL DEFAULT '',
  html         TEXT NOT NULL DEFAULT '',
  score        INTEGER,
  issues       TEXT NOT NULL DEFAULT '[]',
  error        TEXT,
  wp_id        INTEGER,
  wp_status    TEXT,
  wp_link      TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  published_at TEXT
);
CREATE INDEX articles_site ON articles(website_id, created_at);
`,
  },
  {
    id: 6,
    name: "article_images",
    sql: `
-- Images chosen from the site's Media library (W19): [{wpId, url, thumb, alt}], first = featured image.
ALTER TABLE articles ADD COLUMN images TEXT NOT NULL DEFAULT '[]';
`,
  },
  {
    id: 7,
    name: "facebook_pages",
    sql: `
-- Facebook Pages (W20); tokens are in the Vault (owner fb_pages/<page_id>).
CREATE TABLE fb_pages (
  page_id      TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  picture      TEXT,
  website_id   TEXT REFERENCES websites(id),
  auto_post    INTEGER NOT NULL DEFAULT 1,
  can_post     INTEGER NOT NULL DEFAULT 1,
  connected_at TEXT NOT NULL
);
CREATE TABLE fb_posts (
  article_id TEXT NOT NULL,
  page_id    TEXT NOT NULL,
  post_id    TEXT,
  error      TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX fb_posts_article ON fb_posts(article_id);
-- Short Facebook post Claude writes with the article.
ALTER TABLE articles ADD COLUMN fb_text TEXT NOT NULL DEFAULT '';
`,
  },
  {
    id: 8,
    name: "local_agents",
    sql: `
-- Image agent on the boss's computers (W23, D16). Token stored as SHA-256 only.
CREATE TABLE agents (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  folder      TEXT NOT NULL DEFAULT '',
  computer    TEXT NOT NULL DEFAULT '',
  last_seen   TEXT,
  created_at  TEXT NOT NULL,
  revoked     INTEGER NOT NULL DEFAULT 0
);
-- One row per image file in the agent's folder; thumbnail file at <thumbDir>/<id>.jpg.
CREATE TABLE local_images (
  id         TEXT PRIMARY KEY,
  agent_id   TEXT NOT NULL REFERENCES agents(id),
  path       TEXT NOT NULL,
  search     TEXT NOT NULL,
  size       INTEGER NOT NULL,
  mtime      TEXT NOT NULL,
  has_thumb  INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE (agent_id, path)
);
`,
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.id;
