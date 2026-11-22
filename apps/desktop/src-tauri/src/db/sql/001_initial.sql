-- v1. Timestamps are integer ms since the Unix epoch, UTC (decisions.md D9).

CREATE TABLE client (
  id                TEXT PRIMARY KEY,           -- extension install id (decisions.md D6)
  browser           TEXT NOT NULL,
  token_hash        TEXT NOT NULL UNIQUE,       -- sha256 of the bearer token; the token itself is never stored
  extension_version TEXT NOT NULL,
  paired_at         INTEGER NOT NULL,
  last_seen_at      INTEGER
);

CREATE TABLE snapshot (
  id                 INTEGER PRIMARY KEY,
  created_at         INTEGER NOT NULL,
  last_seen_at       INTEGER NOT NULL,
  source             TEXT NOT NULL CHECK (source IN ('extension','manual','buffered')),
  browser            TEXT NOT NULL CHECK (browser IN ('chrome','edge','brave','firefox','arc','opera','safari','unknown')),
  client_id          TEXT NOT NULL,
  browser_session_id TEXT NOT NULL,
  trigger            TEXT NOT NULL CHECK (trigger IN ('heartbeat','change','startup','manual')),
  tab_count          INTEGER NOT NULL,
  window_count       INTEGER NOT NULL,
  content_hash       TEXT NOT NULL,
  is_pinned          INTEGER NOT NULL DEFAULT 0,
  is_pre_close       INTEGER NOT NULL DEFAULT 0,
  is_closing         INTEGER NOT NULL DEFAULT 0, -- taken while windows were closing (decisions.md D7)
  note               TEXT
);
CREATE INDEX snapshot_created_at ON snapshot(created_at);
CREATE INDEX snapshot_client_created ON snapshot(client_id, created_at);
CREATE INDEX snapshot_client_session ON snapshot(client_id, browser_session_id);

CREATE TABLE favicon (
  id             INTEGER PRIMARY KEY,
  domain         TEXT NOT NULL UNIQUE,
  mime           TEXT NOT NULL,
  bytes          BLOB NOT NULL CHECK (length(bytes) <= 49152),
  dominant_color TEXT,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE tab (
  id                INTEGER PRIMARY KEY,
  snapshot_id       INTEGER NOT NULL REFERENCES snapshot(id) ON DELETE CASCADE,
  browser_window_id INTEGER NOT NULL,
  window_order      INTEGER NOT NULL,
  tab_index         INTEGER NOT NULL,
  url               TEXT NOT NULL,
  normalized_url    TEXT NOT NULL,
  title             TEXT NOT NULL,
  is_active         INTEGER NOT NULL,
  is_pinned_tab     INTEGER NOT NULL,
  group_id          INTEGER,
  group_title       TEXT,
  group_color       TEXT,
  flags             INTEGER NOT NULL DEFAULT 0, -- bit 0 discarded, bit 1 broken, bit 2 loading
  favicon_id        INTEGER REFERENCES favicon(id) ON DELETE SET NULL
);
CREATE INDEX tab_snapshot_id ON tab(snapshot_id);
CREATE INDEX tab_normalized_url ON tab(normalized_url);

CREATE TABLE app_entry (
  id                INTEGER PRIMARY KEY,
  snapshot_id       INTEGER NOT NULL REFERENCES snapshot(id) ON DELETE CASCADE,
  exe_path          TEXT NOT NULL,
  display_name      TEXT NOT NULL,
  bundle_or_app_id  TEXT,
  was_foreground    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX app_entry_snapshot_id ON app_entry(snapshot_id);

CREATE TABLE restore_event (
  id          INTEGER PRIMARY KEY,
  created_at  INTEGER NOT NULL,
  snapshot_id INTEGER REFERENCES snapshot(id) ON DELETE SET NULL,
  tab_id      INTEGER REFERENCES tab(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('tab','all','missing','app')),
  result      TEXT NOT NULL CHECK (result IN ('opened','failed')),
  error       TEXT
);

-- Settings blob and other small values (decisions.md D10).
CREATE TABLE kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- External-content FTS index over tab title and url, kept in sync by triggers.
CREATE VIRTUAL TABLE tab_fts USING fts5(title, url, content='tab', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER tab_fts_ai AFTER INSERT ON tab BEGIN
  INSERT INTO tab_fts(rowid, title, url) VALUES (new.id, new.title, new.url);
END;
CREATE TRIGGER tab_fts_ad AFTER DELETE ON tab BEGIN
  INSERT INTO tab_fts(tab_fts, rowid, title, url) VALUES ('delete', old.id, old.title, old.url);
END;
CREATE TRIGGER tab_fts_au AFTER UPDATE OF title, url ON tab BEGIN
  INSERT INTO tab_fts(tab_fts, rowid, title, url) VALUES ('delete', old.id, old.title, old.url);
  INSERT INTO tab_fts(rowid, title, url) VALUES (new.id, new.title, new.url);
END;
