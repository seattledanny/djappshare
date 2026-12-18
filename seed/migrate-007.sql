-- 007 (12/18): GitHub stats on apps. Downloads = sum of download_count over ALL release files.
-- Run once (ALTER TABLE ADD COLUMN can't run twice). DEPLOY-ADDONS.sh checks first.
ALTER TABLE apps ADD COLUMN downloads INTEGER;
ALTER TABLE apps ADD COLUMN forks INTEGER;
ALTER TABLE apps ADD COLUMN stats_at INTEGER;
