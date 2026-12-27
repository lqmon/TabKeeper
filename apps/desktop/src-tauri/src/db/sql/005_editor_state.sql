-- v5. Enough to bring an editor window back as it was: the project it had open and its split layout
-- (JSON, `protocol::Project`), and the cursor and scroll position in each file.
ALTER TABLE snapshot ADD COLUMN project TEXT;
ALTER TABLE tab ADD COLUMN pos_line INTEGER;
ALTER TABLE tab ADD COLUMN pos_character INTEGER;
ALTER TABLE tab ADD COLUMN pos_top INTEGER;      -- first visible line
