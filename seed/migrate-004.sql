-- 12/18: list TagDeck + MixStem (unfinished, open source, GitHub source). Run AFTER both repos are public.
-- Safe to run twice: INSERT OR IGNORE on slug, base revision only where missing.
-- builder_github_id comes from Danny's GitHub sign-in row (NULL if he never signed in with GitHub; claim still works by login).
INSERT OR IGNORE INTO apps (slug,name,tagline,about,source,repo,website_url,download_url,license,category,tags,pricing,platforms,shots,builder_name,builder_login,builder_line,builder_links,builder_github_id,claimed_by,shared_by,created_at,updated_at,link_status)
VALUES ('tagdeck','TagDeck','Not finished: a DJ library manager for your drives, tags and Serato crates. Fork it and play.','Work in progress. Not finished, no download. The code is open so you can fork it, build it and take it further.

TagDeck is a desktop library manager for DJs. It scans the music on your drives, fixes tags, and turns playlists into Serato crates.

- Scan folders and external drives into a fast, searchable library. Edit tags and write them back to the files.
- Paste a Spotify playlist, match it against your library, see what is missing, save it as a crate.
- Find duplicates, set up and sync Serato drives, import your Serato play history.
- Bring your own free Spotify, Last.fm and Setlist.fm keys. Nothing is uploaded.

Mac · Tauri 2 (Rust) + React + TypeScript · MIT.','github','seattledanny/tagdeck',NULL,'https://github.com/seattledanny/tagdeck','MIT','Library & prep','["Work in progress", "Serato", "Tags", "Crates", "Tauri"]','["Free", "Open source"]','["Mac"]','["/img/4c64e4c4db67005f505cc9713c14a275.png", "/img/b283e37a0786a35021c907393f35abd1.png", "/img/88770bb2ffbe973dcb80d6ceeacb50e7.png", "/img/4470541e760498056e0887e273b2143d.png", "/img/e6fdd44803c3e2c789420aff64d3da46.png"]','Danny Goldfarb','seattledanny','Seattle wedding DJ (waSOUND). Builds the tools he uses at his own gigs.','[{"kind": "site", "url": "https://wasound.com/"}, {"kind": "github", "url": "https://github.com/seattledanny"}]',(SELECT github_id FROM users WHERE github_login = 'seattledanny' LIMIT 1),1,1,1797624000,1797624000,NULL);

INSERT OR IGNORE INTO apps (slug,name,tagline,about,source,repo,website_url,download_url,license,category,tags,pricing,platforms,shots,builder_name,builder_login,builder_line,builder_links,builder_github_id,claimed_by,shared_by,created_at,updated_at,link_status)
VALUES ('mixstem','MixStem','Not finished: turns a 3-minute radio edit into a 6-8 minute extended mix from its own stems. Fork it.','Work in progress. Not finished, no download. The engine works end to end; the app around it is still rough. The code is open so you can fork it and play.

MixStem is a DJ edit factory. Drop in a radio edit and get back an extended mix with a long drums-only intro and outro you can actually mix in and out of.

- The intro and outro are built from the record''s own stems (separated with Demucs), not generated, so they match the song.
- Finds the cleanest drum loop, plans the edit bar by bar, renders a click-free file.
- Presets (Wedding Extended, Club Extended, Open Format, Intro Only), or tune every block yourself.
- Says no instead of rendering a bad edit when a record has no drum kit or drifts in tempo.

Mac · Python, Flask + pywebview, Demucs · MIT.','github','seattledanny/mixstem',NULL,'https://github.com/seattledanny/mixstem','MIT','Library & prep','["Work in progress", "Extended mix", "Stems", "Demucs", "Edits"]','["Free", "Open source"]','["Mac"]','["/img/e3280aadfa9f67513d706c5ea568262e.png", "/img/ee4c4fe68ec769cd47e58f2344b351f3.png", "/img/e4ca27baba84cbbced3c5ced32b7956a.png", "/img/a5fac93978990e67b621fbe33b0056f9.png", "/img/19f52981a8603430ebe4d64b31e7d265.png"]','Danny Goldfarb','seattledanny','Seattle wedding DJ (waSOUND). Builds the tools he uses at his own gigs.','[{"kind": "site", "url": "https://wasound.com/"}, {"kind": "github", "url": "https://github.com/seattledanny"}]',(SELECT github_id FROM users WHERE github_login = 'seattledanny' LIMIT 1),1,1,1797624060,1797624060,NULL);

-- Wiki base version ("Started the page") for the two new pages, same shape as migrate-002.
INSERT INTO revisions (app_id, user_id, summary, fields, data, created_at)
SELECT a.id, a.shared_by, 'Started the page', '[]',
  json_object('name', a.name, 'tagline', a.tagline, 'about', COALESCE(a.about, ''), 'category', a.category,
    'tags', json(COALESCE(a.tags, '[]')), 'pricing', json(COALESCE(a.pricing, '[]')), 'platforms', json(COALESCE(a.platforms, '[]')),
    'shots', json(COALESCE(a.shots, '[]')),
    'website_url', a.website_url, 'builder_name', a.builder_name, 'builder_line', a.builder_line,
    'builder_links', json(COALESCE(a.builder_links, '[]')),
    'videos', json('[]')),
  a.created_at
FROM apps a WHERE a.slug IN ('tagdeck', 'mixstem') AND NOT EXISTS (SELECT 1 FROM revisions r WHERE r.app_id = a.id);
