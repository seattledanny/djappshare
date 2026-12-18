-- DJ AppShare 12/18: roles (admin / moderator / user), bans, page locks, moderator action log.
-- Safe to run once on a DB that has migrate-002. ALTERs fail if re-run ("duplicate column"): GO-LIVE.sh checks first.
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';      -- 'admin' | 'moderator' | 'user'
ALTER TABLE users ADD COLUMN banned_at INTEGER;                       -- set = banned (read-only on the site)
ALTER TABLE users ADD COLUMN banned_reason TEXT;
ALTER TABLE users ADD COLUMN banned_by INTEGER;
ALTER TABLE apps ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;        -- 1 = locked from edits by a moderator
ALTER TABLE apps ADD COLUMN locked_by INTEGER;
ALTER TABLE apps ADD COLUMN locked_at INTEGER;
CREATE TABLE IF NOT EXISTS mod_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER NOT NULL,
  action TEXT NOT NULL,            -- hide, unhide, remove, delete_comment, lock, unlock, revert, ban, unban, make_mod, remove_mod, dismiss, link_ok
  target_type TEXT NOT NULL,       -- app | comment | video | user
  target_id INTEGER NOT NULL,
  detail TEXT NOT NULL DEFAULT '', -- short human note (app name, reason)
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mod_log_time ON mod_log(created_at);
CREATE INDEX IF NOT EXISTS revisions_time ON revisions(created_at);
CREATE INDEX IF NOT EXISTS users_role ON users(role);
-- the old is_admin flag becomes the admin role
UPDATE users SET role = 'admin' WHERE is_admin = 1;
