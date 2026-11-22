-- v3. Recoveries: one per (extension install, new browser session) that came back with tabs
-- missing or broken. The comparison itself is recomputed live so it reflects reopened tabs.
CREATE TABLE recovery (
  id          INTEGER PRIMARY KEY,
  created_at  INTEGER NOT NULL,
  client_id   TEXT NOT NULL,
  browser     TEXT NOT NULL,
  session_id  TEXT NOT NULL,        -- the new browser session
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','dismissed','resolved')),
  UNIQUE (client_id, session_id)
);
CREATE INDEX recovery_status ON recovery(status, created_at);

-- "I already have this": a missing URL the user said is fine, remembered per baseline snapshot.
CREATE TABLE dismissed_missing (
  snapshot_id    INTEGER NOT NULL REFERENCES snapshot(id) ON DELETE CASCADE,
  normalized_url TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, normalized_url)
);
