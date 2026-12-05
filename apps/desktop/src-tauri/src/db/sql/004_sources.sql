-- v4. Sources other than browsers: editors (VS Code and forks, through their own extension) and
-- "this computer" (open documents in other apps). Columns are added, never rebuilt, so existing
-- rows read as browser snapshots.
ALTER TABLE snapshot ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'browser'; -- browser | editor | apps
ALTER TABLE snapshot ADD COLUMN source_name TEXT;                            -- e.g. "Visual Studio Code · TabKeeper"
ALTER TABLE snapshot ADD COLUMN source_app TEXT;                             -- e.g. "vscode", "cursor", "local"
ALTER TABLE tab ADD COLUMN app_id TEXT;      -- documents: the app that had it open (bundle id / exe / desktop id)
ALTER TABLE client ADD COLUMN kind TEXT NOT NULL DEFAULT 'browser';
ALTER TABLE client ADD COLUMN name TEXT;
CREATE INDEX snapshot_source_kind ON snapshot(source_kind);
