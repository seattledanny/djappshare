-- After seed/migrate-004.sql (TagDeck + MixStem rows): same builder account as Danny's other pages, Beta. Safe to run twice.
-- Only fixes the default owner migrate-004 sets (user 1); a real claim by someone else is left alone.
UPDATE revisions SET user_id = (SELECT claimed_by FROM apps WHERE slug = 'cratescrape')
WHERE summary = 'Started the page' AND app_id IN (SELECT id FROM apps WHERE slug IN ('tagdeck', 'mixstem') AND (claimed_by IS NULL OR claimed_by = 1))
  AND (SELECT claimed_by FROM apps WHERE slug = 'cratescrape') IS NOT NULL;
UPDATE apps SET claimed_by = (SELECT claimed_by FROM apps WHERE slug = 'cratescrape'), shared_by = (SELECT claimed_by FROM apps WHERE slug = 'cratescrape')
WHERE slug IN ('tagdeck', 'mixstem') AND (claimed_by IS NULL OR claimed_by = 1)
  AND (SELECT claimed_by FROM apps WHERE slug = 'cratescrape') IS NOT NULL;
UPDATE apps SET status = 'beta', hidden = CASE WHEN hidden = 2 THEN 0 ELSE hidden END WHERE slug IN ('tagdeck', 'mixstem');
