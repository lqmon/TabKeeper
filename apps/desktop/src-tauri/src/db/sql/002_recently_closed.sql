-- v2. The browser's own "recently closed" list, latest copy per extension install.
CREATE TABLE recently_closed (
  id         INTEGER PRIMARY KEY,
  client_id  TEXT NOT NULL,
  position   INTEGER NOT NULL,
  url        TEXT NOT NULL,
  title      TEXT NOT NULL,
  closed_at  INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX recently_closed_client ON recently_closed(client_id, position);
