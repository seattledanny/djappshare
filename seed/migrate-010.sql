-- 010 (12/18 night): Edit my profile (Danny). Photo (R2 /img/<key>.jpg), heading, bio, one Facebook OR Instagram link, website.
-- Run once (ALTER TABLE ADD COLUMN can't run twice). DEPLOY-PROFILE.sh checks first.
ALTER TABLE users ADD COLUMN photo TEXT;
ALTER TABLE users ADD COLUMN heading TEXT;
ALTER TABLE users ADD COLUMN bio TEXT;
ALTER TABLE users ADD COLUMN social_url TEXT;
ALTER TABLE users ADD COLUMN site_url TEXT;
ALTER TABLE users ADD COLUMN profile_at INTEGER;
