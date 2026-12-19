-- 011 (12/19): photo rules (Danny). After a moderator clears someone's photo, they can't upload a new one
-- until a moderator allows it again. Run once (ALTER TABLE ADD COLUMN can't run twice). DEPLOY-PHOTORULES.sh checks first.
-- Cleared photos are kept privately in R2 as cleared/<key> (listed in uploads) and the daily cron deletes them after 30 days: no new table.
ALTER TABLE users ADD COLUMN photo_locked INTEGER NOT NULL DEFAULT 0;
