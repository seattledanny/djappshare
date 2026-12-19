-- 008 (12/18): Leaderboard + People. Indexes only (the boards count votes, clicks, edits, walkthroughs by time and by person).
-- Safe to repeat (IF NOT EXISTS). Run before or after the Worker deploy; the boards work without them, just slower.
CREATE INDEX IF NOT EXISTS votes_time ON votes(created_at);
CREATE INDEX IF NOT EXISTS videos_by ON videos(added_by, created_at);
CREATE INDEX IF NOT EXISTS apps_claimed ON apps(claimed_by);
CREATE INDEX IF NOT EXISTS revisions_revert ON revisions(app_id, revert_of);
