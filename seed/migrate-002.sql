-- Wiki: revisions table + a "Started the page" base revision for every existing app.
CREATE TABLE IF NOT EXISTS revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  summary TEXT NOT NULL,
  fields TEXT NOT NULL DEFAULT '[]',
  data TEXT NOT NULL,
  revert_of INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS revisions_app ON revisions(app_id, id);
CREATE INDEX IF NOT EXISTS revisions_user ON revisions(user_id, created_at);
INSERT INTO revisions (app_id, user_id, summary, fields, data, created_at)
SELECT a.id, a.shared_by, 'Started the page', '[]',
  json_object('name', a.name, 'tagline', a.tagline, 'about', COALESCE(a.about, ''), 'category', a.category,
    'tags', json(COALESCE(a.tags, '[]')), 'pricing', json(COALESCE(a.pricing, '[]')), 'platforms', json(COALESCE(a.platforms, '[]')),
    'shots', json(COALESCE(a.shots, '[]')),
    'website_url', a.website_url, 'builder_name', a.builder_name, 'builder_line', a.builder_line,
    'builder_links', json(COALESCE(a.builder_links, '[]')),
    'videos', json((SELECT COALESCE(json_group_array(v.id), '[]') FROM (SELECT id FROM videos WHERE app_id = a.id AND hidden = 0 AND pinned = 0 ORDER BY id) v))),
  a.created_at
FROM apps a WHERE NOT EXISTS (SELECT 1 FROM revisions r WHERE r.app_id = a.id);
