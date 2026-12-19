-- 012 (12/19): profile round 2 (Danny). Usernames, Google sign-in, auto photos (Google / GitHub / Gravatar), merged accounts.
-- Run once (ALTER TABLE ADD COLUMN can't run twice). DEPLOY-ROUND2.sh checks first.
-- Usernames for existing accounts are filled in afterwards by scripts/backfill-usernames.mjs (same rules as the Worker).
ALTER TABLE users ADD COLUMN username TEXT;
ALTER TABLE users ADD COLUMN google_sub TEXT;
ALTER TABLE users ADD COLUMN google_pic TEXT;
ALTER TABLE users ADD COLUMN gravatar TEXT;
ALTER TABLE users ADD COLUMN gravatar_at INTEGER;
ALTER TABLE users ADD COLUMN merged_into INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS users_username ON users(username COLLATE NOCASE);
CREATE UNIQUE INDEX IF NOT EXISTS users_google ON users(google_sub);
CREATE TABLE IF NOT EXISTS old_usernames (
  username TEXT PRIMARY KEY COLLATE NOCASE,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
ALTER TABLE oauth_states ADD COLUMN verifier TEXT;
ALTER TABLE oauth_states ADD COLUMN nonce TEXT;
