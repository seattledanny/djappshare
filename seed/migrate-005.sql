-- DJ AppShare 12/18: click counts + Support link per app. Run BEFORE deploying the Worker that uses them.
-- The CREATEs are safe to repeat; the ALTER fails if re-run ("duplicate column"): the deploy script checks first.
CREATE TABLE IF NOT EXISTS clicks (
  app_id INTEGER NOT NULL,
  day INTEGER NOT NULL,            -- days since 1970 (UTC)
  kind TEXT NOT NULL,              -- 'out' (GitHub / site / download) | 'support'
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (app_id, day, kind)
);
CREATE INDEX IF NOT EXISTS clicks_day ON clicks(day, kind);
ALTER TABLE apps ADD COLUMN support_url TEXT;           -- builder's Buy Me a Coffee / Ko-fi / GitHub Sponsors page (link only)
