-- Merge one account into another (Danny 12/19: his GitHub account into his email account, so one account has both ways in).
-- Template: DEPLOY-ROUND2.sh (and scripts/round2-test.sh) swap FROM_ID and TO_ID for real ids, after checking both
-- accounts exist, neither is banned or merged, and they don't both have an email, a GitHub / Google login or an upload
-- (the old account's email would be dropped otherwise).
-- Keeps everything: votes (one per app), reports, comments, walkthroughs, wiki edits, pages started, claims, locks,
-- moderator actions, uploads. Signs the old account out. The old row stays as a pointer (merged_into): its person
-- page links 301 to the kept account and it can never sign in again. Safe to run twice (the second run changes nothing).
INSERT OR IGNORE INTO votes (app_id, user_id, created_at) SELECT app_id, TO_ID, created_at FROM votes WHERE user_id = FROM_ID;
DELETE FROM votes WHERE user_id = FROM_ID;
UPDATE apps SET votes = (SELECT COUNT(*) FROM votes v WHERE v.app_id = apps.id) WHERE votes != (SELECT COUNT(*) FROM votes v WHERE v.app_id = apps.id);
INSERT OR IGNORE INTO reports (target_type, target_id, user_id, reason, created_at) SELECT target_type, target_id, TO_ID, reason, created_at FROM reports WHERE user_id = FROM_ID;
DELETE FROM reports WHERE user_id = FROM_ID;
UPDATE comments SET user_id = TO_ID WHERE user_id = FROM_ID;
UPDATE videos SET added_by = TO_ID WHERE added_by = FROM_ID;
UPDATE revisions SET user_id = TO_ID WHERE user_id = FROM_ID;
UPDATE uploads SET user_id = TO_ID WHERE user_id = FROM_ID;
UPDATE apps SET shared_by = TO_ID WHERE shared_by = FROM_ID;
UPDATE apps SET claimed_by = TO_ID WHERE claimed_by = FROM_ID;
UPDATE apps SET locked_by = TO_ID WHERE locked_by = FROM_ID;
UPDATE users SET banned_by = TO_ID WHERE banned_by = FROM_ID;
UPDATE mod_log SET actor_id = TO_ID WHERE actor_id = FROM_ID;
UPDATE mod_log SET target_id = TO_ID WHERE target_type = 'user' AND target_id = FROM_ID;
UPDATE old_usernames SET user_id = TO_ID WHERE user_id = FROM_ID;
INSERT OR IGNORE INTO old_usernames (username, user_id, created_at) SELECT username, TO_ID, CAST(strftime('%s','now') AS INTEGER) FROM users WHERE id = FROM_ID AND username IS NOT NULL;
DELETE FROM sessions WHERE user_id = FROM_ID;
-- Unique logins move in two steps (park them on the old row in a form no sign-in can match, then copy, then clear).
UPDATE users SET github_id = -github_id WHERE id = FROM_ID AND github_id > 0;
UPDATE users SET email = '~merged~' || email WHERE id = FROM_ID AND email IS NOT NULL AND email NOT LIKE '~merged~%';
UPDATE users SET google_sub = '~merged~' || google_sub WHERE id = FROM_ID AND google_sub IS NOT NULL AND google_sub NOT LIKE '~merged~%';
UPDATE users SET username = '~merged~' || username WHERE id = FROM_ID AND username IS NOT NULL AND username NOT LIKE '~merged~%';
UPDATE users SET
  github_id = COALESCE(github_id, (SELECT -f.github_id FROM users f WHERE f.id = FROM_ID AND f.github_id < 0)),
  github_login = CASE WHEN github_id IS NULL THEN (SELECT f.github_login FROM users f WHERE f.id = FROM_ID) ELSE github_login END,
  avatar_url = CASE WHEN github_id IS NULL THEN (SELECT f.avatar_url FROM users f WHERE f.id = FROM_ID) ELSE avatar_url END,
  email = COALESCE(email, (SELECT substr(f.email, 9) FROM users f WHERE f.id = FROM_ID AND f.email LIKE '~merged~%')),
  google_sub = COALESCE(google_sub, (SELECT substr(f.google_sub, 9) FROM users f WHERE f.id = FROM_ID AND f.google_sub LIKE '~merged~%')),
  google_pic = COALESCE(google_pic, (SELECT f.google_pic FROM users f WHERE f.id = FROM_ID)),
  username = COALESCE(username, (SELECT substr(f.username, 9) FROM users f WHERE f.id = FROM_ID AND f.username LIKE '~merged~%')),
  name = COALESCE(name, (SELECT f.name FROM users f WHERE f.id = FROM_ID)),
  photo = COALESCE(photo, (SELECT f.photo FROM users f WHERE f.id = FROM_ID)),
  heading = COALESCE(heading, (SELECT f.heading FROM users f WHERE f.id = FROM_ID)),
  bio = COALESCE(bio, (SELECT f.bio FROM users f WHERE f.id = FROM_ID)),
  social_url = COALESCE(social_url, (SELECT f.social_url FROM users f WHERE f.id = FROM_ID)),
  site_url = COALESCE(site_url, (SELECT f.site_url FROM users f WHERE f.id = FROM_ID)),
  photo_locked = MAX(IFNULL(photo_locked, 0), IFNULL((SELECT f.photo_locked FROM users f WHERE f.id = FROM_ID), 0)),   -- a moderator's lock sticks
  created_at = MIN(created_at, (SELECT f.created_at FROM users f WHERE f.id = FROM_ID))
WHERE id = TO_ID AND EXISTS (SELECT 1 FROM users f WHERE f.id = FROM_ID AND f.merged_into IS NULL);
-- the username the kept account didn't take stays reserved for it (old links 301)
INSERT OR IGNORE INTO old_usernames (username, user_id, created_at) SELECT substr(username, 9), TO_ID, CAST(strftime('%s','now') AS INTEGER) FROM users WHERE id = FROM_ID AND username LIKE '~merged~%';
UPDATE users SET merged_into = TO_ID, github_id = NULL, github_login = NULL, avatar_url = NULL, email = NULL, google_sub = NULL, google_pic = NULL,
  gravatar = NULL, username = NULL, name = NULL, photo = NULL, heading = NULL, bio = NULL, social_url = NULL, site_url = NULL, hide_people = 1
  WHERE id = FROM_ID AND merged_into IS NULL;
DELETE FROM old_usernames WHERE user_id = TO_ID AND username = (SELECT username FROM users WHERE id = TO_ID) COLLATE NOCASE;
