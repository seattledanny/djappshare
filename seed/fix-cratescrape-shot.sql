-- 12/18 Sloane nit 1: CrateScrape main screenshot had a browser scrollbar. New shot (no scrollbar) at a NEW R2 key
-- (/img/ is cached immutable, so the old key can't be overwritten). Upload first:
--   wrangler r2 object put app-sharing-shots/5557f2805accb69656cce8ff32e3d8d5.png --file seed/cratescrape-site.png --content-type image/png --remote
-- Only swaps the old key if it's still there, so a later wiki edit is never undone. Safe to run twice.
UPDATE apps SET shots = replace(shots, '/img/6b93700cb34cecfd3fdbf53eb7ddfd20.png', '/img/5557f2805accb69656cce8ff32e3d8d5.png')
 WHERE slug = 'cratescrape' AND instr(shots, '/img/6b93700cb34cecfd3fdbf53eb7ddfd20.png') > 0;
