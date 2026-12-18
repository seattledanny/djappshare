-- DJ AppShare 12/18: the apps that start as Beta (they used to show "Not out yet"). Rows that aren't there yet are skipped.
-- Run once, right after migrate-006 (DEPLOY-ADDONS.sh does), and after a local seed (scripts/seed.sh does).
-- No history row: this is the starting value, like the default.
UPDATE apps SET status = 'beta' WHERE slug IN ('mf3d-control', 'mf3d-fx-lab', 'sw1tcher', 'openpad', 'tagdeck', 'mixstem');
