-- DJ AppShare 12/18: app status, Released (default, no badge) or Beta (a big work in progress, BETA badge).
-- Run BEFORE deploying the Worker that reads it. The ALTER fails if re-run ("duplicate column"): the deploy script checks first.
ALTER TABLE apps ADD COLUMN status TEXT NOT NULL DEFAULT 'released';
