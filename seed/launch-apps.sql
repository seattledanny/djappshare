-- DJ AppShare launch list (Danny 12/18). Final six: CrateScrape, dictat8 (Released); OpenPad, Sw1tcher, TagDeck, MixStem (Beta).
-- TagDeck + MixStem rows come from seed/migrate-004.sql (DEPLOY-ADDONS.sh runs it only once both repos are public).
-- MF3D Control becomes OpenPad (votes, comments, walkthroughs, clicks and page history kept); /app/mf3d-control 301s to /app/openpad.
-- MF3D FX Lab and Music Guide come off the site (hidden = 2, "removed": nothing deleted, an admin can bring them back).
-- Needs the status column (migrate-006). Safe to run any number of times; works on any mix of these rows existing or not.

-- 1. MF3D Control -> OpenPad, when there's no OpenPad row yet: the same row (same id) gets the new name and details.
UPDATE apps SET slug = 'openpad', name = 'OpenPad', tagline = 'Free, open-source sample and loop launcher for any MIDI controller (Mac).', about = 'Turn any MIDI pad controller into a sample and loop launcher. Load your sounds onto the pads, and loops stay in time with Ableton Link or djay Pro.

- Works with the Midi Fighter 3D and Synido TempoPAD out of the box. Any other MIDI pad controller works through Learn controller.
- Loops sync to Ableton Link or djay Pro, with time-stretch so they keep the beat.
- A loop editor for trimming and setting each loop.
- Search your whole sound library from the app.

Mac (macOS 14 or newer) · free and open source (GPL-3.0). Not affiliated with or endorsed by DJ TechTools or Synido.', source = 'github', repo = 'seattledanny/OpenPad', website_url = NULL, download_url = 'https://github.com/seattledanny/OpenPad', license = 'GPL-3.0', category = 'Performance', tags = '["Sampler", "Loops", "MIDI", "Ableton Link", "Midi Fighter"]', pricing = '["Free", "Open source"]', platforms = '["Mac"]', shots = '[]', builder_name = 'Danny Goldfarb', builder_login = 'seattledanny', builder_line = 'Seattle wedding DJ (waSOUND). Builds the tools he uses at his own gigs.', builder_links = '[{"kind": "site", "url": "https://wasound.com/"}, {"kind": "github", "url": "https://github.com/seattledanny"}]',
  builder_github_id = COALESCE(builder_github_id, (SELECT github_id FROM users WHERE github_login = 'seattledanny' LIMIT 1)), status = 'beta', hidden = CASE WHEN hidden = 2 THEN 0 ELSE hidden END,
  stars = NULL, forks = NULL, downloads = NULL, release_tag = NULL, release_date = NULL, repo_updated = NULL, stats_at = NULL, link_status = NULL, link_fails = 0, link_checked_at = NULL,
  updated_at = CAST(strftime('%s','now') AS INTEGER)
WHERE slug = 'mf3d-control' AND NOT EXISTS (SELECT 1 FROM apps WHERE slug = 'openpad');

-- 1b. Neither row there: add OpenPad.
INSERT OR IGNORE INTO apps (slug, name, tagline, about, source, repo, website_url, download_url, license, category, tags, pricing, platforms, shots, builder_name, builder_login, builder_line, builder_links, builder_github_id, claimed_by, shared_by, status, created_at, updated_at, link_status)
  VALUES ('openpad', 'OpenPad', 'Free, open-source sample and loop launcher for any MIDI controller (Mac).', 'Turn any MIDI pad controller into a sample and loop launcher. Load your sounds onto the pads, and loops stay in time with Ableton Link or djay Pro.

- Works with the Midi Fighter 3D and Synido TempoPAD out of the box. Any other MIDI pad controller works through Learn controller.
- Loops sync to Ableton Link or djay Pro, with time-stretch so they keep the beat.
- A loop editor for trimming and setting each loop.
- Search your whole sound library from the app.

Mac (macOS 14 or newer) · free and open source (GPL-3.0). Not affiliated with or endorsed by DJ TechTools or Synido.', 'github', 'seattledanny/OpenPad', NULL, 'https://github.com/seattledanny/OpenPad', 'GPL-3.0', 'Performance', '["Sampler", "Loops", "MIDI", "Ableton Link", "Midi Fighter"]', '["Free", "Open source"]', '["Mac"]', '[]', 'Danny Goldfarb', 'seattledanny', 'Seattle wedding DJ (waSOUND). Builds the tools he uses at his own gigs.', '[{"kind": "site", "url": "https://wasound.com/"}, {"kind": "github", "url": "https://github.com/seattledanny"}]', (SELECT github_id FROM users WHERE github_login = 'seattledanny' LIMIT 1), COALESCE((SELECT claimed_by FROM apps WHERE slug = 'cratescrape'), (SELECT shared_by FROM apps WHERE slug = 'cratescrape'), 1), COALESCE((SELECT claimed_by FROM apps WHERE slug = 'cratescrape'), (SELECT shared_by FROM apps WHERE slug = 'cratescrape'), 1), 'beta', 1797613200, 1797613200, NULL);

-- 2. When both rows exist (the live site has its own OpenPad row): move MF3D Control's votes, comments, walkthroughs
--    and clicks onto OpenPad, then take the old page off. Every statement is a no-op once nothing is left to move.
INSERT OR IGNORE INTO votes (app_id, user_id, created_at)
  SELECT (SELECT id FROM apps WHERE slug = 'openpad'), v.user_id, v.created_at FROM votes v WHERE v.app_id = (SELECT id FROM apps WHERE slug = 'mf3d-control');
DELETE FROM votes WHERE app_id = (SELECT id FROM apps WHERE slug = 'mf3d-control') AND EXISTS (SELECT 1 FROM apps WHERE slug = 'openpad');
UPDATE comments SET app_id = (SELECT id FROM apps WHERE slug = 'openpad') WHERE app_id = (SELECT id FROM apps WHERE slug = 'mf3d-control') AND EXISTS (SELECT 1 FROM apps WHERE slug = 'openpad');
UPDATE videos SET app_id = (SELECT id FROM apps WHERE slug = 'openpad') WHERE app_id = (SELECT id FROM apps WHERE slug = 'mf3d-control') AND EXISTS (SELECT 1 FROM apps WHERE slug = 'openpad');
UPDATE clicks SET n = n + (SELECT c2.n FROM clicks c2 WHERE c2.app_id = (SELECT id FROM apps WHERE slug = 'mf3d-control') AND c2.day = clicks.day AND c2.kind = clicks.kind)
  WHERE app_id = (SELECT id FROM apps WHERE slug = 'openpad')
    AND EXISTS (SELECT 1 FROM clicks c2 WHERE c2.app_id = (SELECT id FROM apps WHERE slug = 'mf3d-control') AND c2.day = clicks.day AND c2.kind = clicks.kind);
DELETE FROM clicks WHERE app_id = (SELECT id FROM apps WHERE slug = 'mf3d-control') AND EXISTS (SELECT 1 FROM apps WHERE slug = 'openpad')
  AND EXISTS (SELECT 1 FROM clicks c2 WHERE c2.app_id = (SELECT id FROM apps WHERE slug = 'openpad') AND c2.day = clicks.day AND c2.kind = clicks.kind);
UPDATE clicks SET app_id = (SELECT id FROM apps WHERE slug = 'openpad') WHERE app_id = (SELECT id FROM apps WHERE slug = 'mf3d-control') AND EXISTS (SELECT 1 FROM apps WHERE slug = 'openpad');
UPDATE apps SET hidden = 2, updated_at = CAST(strftime('%s','now') AS INTEGER) WHERE slug = 'mf3d-control' AND hidden != 2 AND EXISTS (SELECT 1 FROM apps WHERE slug = 'openpad');

-- 3. Sw1tcher: add it if the row was never made, then bring it back if it was taken off.
INSERT OR IGNORE INTO apps (slug, name, tagline, about, source, website_url, download_url, category, tags, pricing, platforms, shots, builder_name, builder_line, builder_links, created_at, updated_at, claimed_by, shared_by, link_status)
  VALUES ('sw1tcher', 'Sw1tcher', 'One key to jump between every open terminal window. The ones that need you sit on top.', 'A Mac menu bar app for people who live in Ghostty. Press Option+Space and every terminal window shows up in one panel, by title, with the busiest ones on top.

Still being built. No public download yet.', 'website', NULL, NULL, 'Utilities', '["Ghostty", "Terminal", "Menu bar"]', '[]', '["Mac"]', '["/img/298c449866b05c3fc8dde9a2b383e6bb.png"]', 'Danny Goldfarb', 'Seattle wedding DJ (waSOUND). Builds the tools he uses at his own gigs.', '[{"kind": "site", "url": "https://wasound.com/"}]', 1797544800, 1797544800, COALESCE((SELECT claimed_by FROM apps WHERE slug = 'cratescrape'), (SELECT shared_by FROM apps WHERE slug = 'cratescrape'), 1), COALESCE((SELECT claimed_by FROM apps WHERE slug = 'cratescrape'), (SELECT shared_by FROM apps WHERE slug = 'cratescrape'), 1), NULL);

-- 4. Final status + who's on the site. Only pages taken off (hidden = 2) come back; pages hidden by reports stay hidden.
UPDATE apps SET status = 'beta', hidden = CASE WHEN hidden = 2 THEN 0 ELSE hidden END WHERE slug IN ('openpad', 'sw1tcher');
-- (TagDeck + MixStem: seed/launch-wip.sql, which DEPLOY-ADDONS.sh runs only once both repos are public.)
UPDATE apps SET status = 'released', hidden = CASE WHEN hidden = 2 THEN 0 ELSE hidden END WHERE slug IN ('cratescrape', 'dictat8');
UPDATE apps SET hidden = 2, updated_at = CAST(strftime('%s','now') AS INTEGER) WHERE slug IN ('mf3d-fx-lab', 'music-guide') AND hidden != 2;

-- 5. Counts follow the moved rows.
UPDATE apps SET votes = (SELECT COUNT(*) FROM votes WHERE app_id = apps.id),
  comment_count = (SELECT COUNT(*) FROM comments WHERE app_id = apps.id AND hidden = 0) WHERE slug IN ('openpad', 'mf3d-control');

-- 6. Page history: a base version for pages that have none, and one "became OpenPad" version when the newest saved
--    version still shows another name. Same shape as the Worker's wiki state.
INSERT INTO revisions (app_id, user_id, summary, fields, data, created_at)
SELECT a.id, COALESCE(a.claimed_by, a.shared_by),
  CASE WHEN NOT EXISTS (SELECT 1 FROM revisions r WHERE r.app_id = a.id) THEN 'Started the page'
    WHEN (SELECT json_extract(r.data, '$.name') FROM revisions r WHERE r.app_id = a.id ORDER BY r.id DESC LIMIT 1) = 'MF3D Control' THEN 'MF3D Control is now OpenPad'
    ELSE 'Page updated for launch' END,
  CASE WHEN EXISTS (SELECT 1 FROM revisions r WHERE r.app_id = a.id)
    THEN '["name","tagline","about","category","tags","pricing","platforms","shots","website_url","builder_name","builder_line","builder_links","status"]' ELSE '[]' END,
  json_object('name', a.name, 'tagline', a.tagline, 'about', COALESCE(a.about, ''), 'category', a.category,
    'tags', json(COALESCE(a.tags, '[]')), 'pricing', json(COALESCE(a.pricing, '[]')), 'platforms', json(COALESCE(a.platforms, '[]')),
    'shots', json(COALESCE(a.shots, '[]')), 'website_url', a.website_url, 'builder_name', a.builder_name, 'builder_line', a.builder_line,
    'builder_links', json(COALESCE(a.builder_links, '[]')), 'support_url', a.support_url, 'status', a.status,
    'videos', (SELECT json_group_array(id) FROM (SELECT id FROM videos WHERE app_id = a.id AND hidden = 0 ORDER BY id))), CAST(strftime('%s','now') AS INTEGER)
FROM apps a WHERE a.slug = 'openpad'
  AND COALESCE((SELECT json_extract(r.data, '$.name') FROM revisions r WHERE r.app_id = a.id ORDER BY r.id DESC LIMIT 1), '') != a.name;
INSERT INTO revisions (app_id, user_id, summary, fields, data, created_at)
SELECT a.id, COALESCE(a.claimed_by, a.shared_by), 'Started the page', '[]', json_object('name', a.name, 'tagline', a.tagline, 'about', COALESCE(a.about, ''), 'category', a.category,
    'tags', json(COALESCE(a.tags, '[]')), 'pricing', json(COALESCE(a.pricing, '[]')), 'platforms', json(COALESCE(a.platforms, '[]')),
    'shots', json(COALESCE(a.shots, '[]')), 'website_url', a.website_url, 'builder_name', a.builder_name, 'builder_line', a.builder_line,
    'builder_links', json(COALESCE(a.builder_links, '[]')), 'support_url', a.support_url, 'status', a.status,
    'videos', (SELECT json_group_array(id) FROM (SELECT id FROM videos WHERE app_id = a.id AND hidden = 0 ORDER BY id))), a.created_at
FROM apps a WHERE a.slug = 'sw1tcher' AND NOT EXISTS (SELECT 1 FROM revisions r WHERE r.app_id = a.id);

-- 7. Mark it done (shows in the admin log; DEPLOY-ADDONS.sh skips this file once this row exists).
INSERT INTO mod_log (actor_id, action, target_type, target_id, detail, created_at)
SELECT COALESCE((SELECT claimed_by FROM apps WHERE slug = 'cratescrape'), (SELECT shared_by FROM apps WHERE slug = 'cratescrape'), 1), 'launch_list', 'app', (SELECT id FROM apps WHERE slug = 'openpad'),
  'Launch list: CrateScrape, dictat8, OpenPad (was MF3D Control), Sw1tcher; FX Lab + Music Guide off', CAST(strftime('%s','now') AS INTEGER)
WHERE NOT EXISTS (SELECT 1 FROM mod_log WHERE action = 'launch_list');
