-- 013 (12/19): users can turn off their auto photo (Google / GitHub / Gravatar) themselves (Danny). 1 = initials instead.
-- Run once (ALTER TABLE ADD COLUMN can't run twice). DEPLOY-ROUND2.sh checks first.
ALTER TABLE users ADD COLUMN no_auto_photo INTEGER NOT NULL DEFAULT 0;
