-- DJ AppShare (www.djappshare.org) D1 schema
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE,
  github_id INTEGER UNIQUE,
  github_login TEXT,
  name TEXT,
  avatar_url TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0,
  photo TEXT,                         -- profile photo /img/<key>.jpg (square, metadata stripped; migrate-010)
  heading TEXT,                       -- profile: one line, max 60
  bio TEXT,                           -- profile: plain text, max 280
  social_url TEXT,                    -- profile: one facebook.com OR instagram.com link
  site_url TEXT,                      -- profile: website, https only
  profile_at INTEGER,
  photo_locked INTEGER NOT NULL DEFAULT 0, -- 1 = a moderator cleared their photo: no new uploads until a moderator allows it (migrate-011)
  no_auto_photo INTEGER NOT NULL DEFAULT 0, -- 1 = the user turned off their Google/GitHub/Gravatar photo: initials unless they upload one (migrate-013)
  hide_people INTEGER NOT NULL DEFAULT 0, -- 1 = 'Hide me from People': not listed, no person page, 'someone' on the boards (migrate-009)
  role TEXT NOT NULL DEFAULT 'user',   -- 'admin' | 'moderator' | 'user' | 'seed' (the DJ AppShare account that started imported pages; can't sign in)
  banned_at INTEGER,
  banned_reason TEXT,
  banned_by INTEGER,
  username TEXT,                      -- unique handle for /people/<username>; case kept, unique ignoring case (migrate-012)
  google_sub TEXT,                    -- Google account id (Google sign-in, migrate-012)
  google_pic TEXT,                    -- Google profile photo URL (googleusercontent.com)
  gravatar TEXT,                      -- our copy of their Gravatar: /img/gv<hash>.<ext>, or NULL (none found)
  gravatar_at INTEGER,                -- last Gravatar check (re-checked every 30 days)
  merged_into INTEGER,                -- this account was merged into that one (its links 301 there; it can't sign in)
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS users_role ON users(role);
CREATE UNIQUE INDEX IF NOT EXISTS users_username ON users(username COLLATE NOCASE);
CREATE UNIQUE INDEX IF NOT EXISTS users_google ON users(google_sub);
-- old usernames keep pointing (301) at their owner after a rename; nobody else can take them
CREATE TABLE IF NOT EXISTS old_usernames (
  username TEXT PRIMARY KEY COLLATE NOCASE,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  ip TEXT,
  next TEXT,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS login_tokens_email ON login_tokens(email, created_at);
CREATE INDEX IF NOT EXISTS login_tokens_ip ON login_tokens(ip, created_at);

CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  next TEXT,
  verifier TEXT,                      -- Google only: PKCE code verifier (migrate-012)
  nonce TEXT,                         -- Google only: must come back inside the id_token
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS apps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL,
  about TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,              -- 'github' | 'website'
  repo TEXT,                         -- owner/name
  website_url TEXT,
  download_url TEXT,
  stars INTEGER,
  release_tag TEXT,
  release_date TEXT,
  license TEXT,
  repo_updated TEXT,
  category TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  pricing TEXT NOT NULL DEFAULT '[]', -- ["Free","Paid","Open source"]
  platforms TEXT NOT NULL DEFAULT '[]',
  shots TEXT NOT NULL DEFAULT '[]',
  builder_name TEXT,
  builder_login TEXT,                 -- GitHub owner login (claim key)
  builder_avatar TEXT,
  builder_line TEXT,
  builder_links TEXT NOT NULL DEFAULT '[]', -- [{kind,url}]
  builder_github_id INTEGER,          -- repo owner's numeric GitHub id (claim key)
  claimed_by INTEGER,
  shared_by INTEGER NOT NULL,
  votes INTEGER NOT NULL DEFAULT 0,
  comment_count INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,  -- 1 = auto-hidden by reports, 2 = removed
  link_status TEXT,                   -- 'ok' | 'dead'
  link_fails INTEGER NOT NULL DEFAULT 0,
  link_checked_at INTEGER,
  locked INTEGER NOT NULL DEFAULT 0,  -- 1 = locked from edits by a moderator
  locked_by INTEGER,
  locked_at INTEGER,
  support_url TEXT,                   -- builder's tip jar link (Buy Me a Coffee / Ko-fi / GitHub Sponsors)
  status TEXT NOT NULL DEFAULT 'released', -- 'released' | 'beta' (big work in progress: BETA badge)
  downloads INTEGER,                  -- GitHub: sum of download_count over all release files (daily cron)
  forks INTEGER,
  stats_at INTEGER,                   -- last GitHub stats refresh
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS apps_shared_by ON apps(shared_by, created_at);
CREATE INDEX IF NOT EXISTS apps_claimed ON apps(claimed_by);

CREATE TABLE IF NOT EXISTS votes (
  app_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (app_id, user_id)
);
CREATE INDEX IF NOT EXISTS votes_time ON votes(created_at);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id INTEGER NOT NULL,
  parent_id INTEGER,
  user_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_app ON comments(app_id, created_at);
CREATE INDEX IF NOT EXISTS comments_user ON comments(user_id, created_at);

CREATE TABLE IF NOT EXISTS videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id INTEGER NOT NULL,
  url TEXT NOT NULL,
  provider TEXT NOT NULL,
  title TEXT,
  thumb TEXT,
  duration INTEGER,
  added_by INTEGER NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS videos_app ON videos(app_id);
CREATE INDEX IF NOT EXISTS videos_by ON videos(added_by, created_at);

CREATE TABLE IF NOT EXISTS reports (
  target_type TEXT NOT NULL,   -- 'app' | 'comment' | 'video'
  target_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (target_type, target_id, user_id)
);

CREATE TABLE IF NOT EXISTS uploads (
  key TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  content_type TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS uploads_user ON uploads(user_id, created_at);

CREATE TABLE IF NOT EXISTS rate (
  key TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_key ON rate(key, ts);

-- Wiki: every edit is a revision holding the full editable state after the edit.
CREATE TABLE IF NOT EXISTS revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  summary TEXT NOT NULL,
  fields TEXT NOT NULL DEFAULT '[]',   -- keys changed
  data TEXT NOT NULL,                  -- JSON snapshot after this edit
  revert_of INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS revisions_app ON revisions(app_id, id);
CREATE INDEX IF NOT EXISTS revisions_user ON revisions(user_id, created_at);
CREATE INDEX IF NOT EXISTS revisions_time ON revisions(created_at);
CREATE INDEX IF NOT EXISTS revisions_revert ON revisions(app_id, revert_of);

-- Moderation: every moderator/admin action.
CREATE TABLE IF NOT EXISTS mod_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mod_log_time ON mod_log(created_at);

-- clicks out (12/18): one row per app per day per kind ('out' | 'support')
CREATE TABLE IF NOT EXISTS clicks (
  app_id INTEGER NOT NULL,
  day INTEGER NOT NULL,
  kind TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (app_id, day, kind)
);
CREATE INDEX IF NOT EXISTS clicks_day ON clicks(day, kind);
