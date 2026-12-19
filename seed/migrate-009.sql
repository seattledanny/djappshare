-- 009 (12/18 night): "Hide me from People" (Danny). 1 = not on People, no person page, shows as "someone" on the boards.
-- Run once (ALTER TABLE ADD COLUMN can't run twice). DEPLOY-HIDEME.sh checks first.
ALTER TABLE users ADD COLUMN hide_people INTEGER NOT NULL DEFAULT 0;
