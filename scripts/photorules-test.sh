#!/bin/bash
# Photo rules test (Danny 12/19). Against a LOCAL server started with DEV_LINKS=1, ADMIN_EMAILS=boss@example.com,
# --test-scheduled, and the LOCAL DB only. Run it with the others, on its own fresh database: scripts/test-all.sh
#   1) new photos show at once (no approval)   2) a cleared photo locks new uploads until a moderator allows it
#   3) cleared photos kept privately 30 days, then the cron deletes them   4) empty person pages get noindex
# STATE_DIR (set by test-all.sh) = the dev server's local storage, so the private R2 copy can be checked.
# Usage: DEV_SQL_KEY=... STATE_DIR=... scripts/photorules-test.sh [base]
B="${1:-http://localhost:8787}"; O="Origin: $B"; P=0; F=0
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; FX="$ROOT/scripts/fixtures"; W="$ROOT/node_modules/.bin/wrangler"
CFG="$ROOT/wrangler.jsonc"; [ -f "$CFG" ] || CFG="$ROOT/wrangler.example.jsonc"
BUCKET=$(grep -o '"bucket_name": *"[^"]*"' "$CFG" | head -1 | sed 's/.*"\([^"]*\)"$/\1/')
ok() { echo "PASS $1"; P=$((P+1)); }; bad() { echo "FAIL $1: $2"; F=$((F+1)); }
jar() { echo "/tmp/djas-phr-$1.jar"; }
sqlq() { curl -s -H "$O" -H 'content-type: application/json' -H "x-dev-sql: ${DEV_SQL_KEY:-}" -X POST "$B/api/dev/sql" -d "$(python3 -c 'import json,sys;print(json.dumps({"sql":sys.argv[1]}))' "$1")"; }
sqlx() { local r; r=$(sqlq "$1"); echo "$r" | grep -q '"ok":true' || echo "  (test setup SQL failed: $r)" >&2; }
sqlv() { sqlq "$1" | python3 -c "import json,sys;r=json.load(sys.stdin)['results'][0];print(r[0]['v'] if r else '')"; }
# person pages live at /people/<username> since 12/19 (/people/<id> 301s there)
purl() { sqlv "SELECT '/people/' || COALESCE(username, id) AS v FROM users WHERE id = $1"; }
tip() { local c; c=$(printf %s "$1" | cksum | cut -d' ' -f1); echo "10.$((c % 250)).$((c / 250 % 250)).$((c / 62500 % 250))"; }
signin() { local J; J=$(jar $1)
  [ -s $J ] && curl -s -b $J "$B/api/me" | grep -q '"user":{' && return
  : > $J
  local L; L=$(curl -s -c $J -H "$O" -H 'content-type: application/json' -H "cf-connecting-ip: $(tip $1)" -X POST "$B/api/auth/email" -d "{\"email\":\"$1@example.com\"}" | python3 -c "import json,sys;print(json.load(sys.stdin).get('dev',''))")
  curl -s -b $J -c $J -H "$O" -o /dev/null -X POST "$B/api/auth/verify" -d "t=${L##*t=}"
  curl -s -b $J -c $J -H "$O" -H 'content-type: application/json' -X POST "$B/api/me/name" -d "{\"name\":\"$2\"}" >/dev/null; }
as() { local J; J=$(jar $1); if [ -n "${4:-}" ]; then curl -s -b $J -H "$O" -H 'content-type: application/json' -X $2 "$B$3" -d "$4"; else curl -s -b $J -H "$O" -X $2 "$B$3"; fi; }
up() { curl -s -b "$(jar $1)" -H "$O" -X POST "$B/api/me/photo" -F "file=@$2;type=image/jpeg"; }
uid() { sqlv "SELECT id AS v FROM users WHERE email = '$1@example.com'"; }
jv() { python3 -c "import json,sys;d=json.loads(sys.argv[1]);print($2)" "$1" 2>/dev/null; }
act() { as $1 POST /api/admin/user "{\"id\":$2,\"action\":\"$3\"}"; }
code() { curl -s -o /dev/null -w '%{http_code}' "$B$1"; }
# is the object in the local R2? (needs STATE_DIR)
r2has() { [ -n "${STATE_DIR:-}" ] || return 2; rm -f /tmp/djas-phr-obj; "$W" r2 object get "$BUCKET/$1" --local --persist-to "$STATE_DIR" -c "$CFG" --cwd "$ROOT" --file /tmp/djas-phr-obj >/dev/null 2>&1 && [ -s /tmp/djas-phr-obj ]; }
cron() { curl -s -o /dev/null "$B/__scheduled?cron=17+16+*+*+*"; sleep 3; }
noidx() { local h; h=$(curl -s -D - "$B$1"); echo "$h" | grep -qi '^x-robots-tag: noindex' && echo "$h" | grep -q '<meta name="robots" content="noindex">' && echo yes || echo no; }

echo "Step 1 of 7: people"
sqlx "DELETE FROM login_tokens WHERE email GLOB 'pr*@example.com' OR email = 'boss@example.com'"
for u in prana:'Ana Ruiz' prben:'Ben Park' prmod:'Mo Derator' prmod2:'Mo Two' prcal:'Cal Edits' boss:'The Boss'; do signin "${u%%:*}" "${u#*:}"; done
sqlx "UPDATE users SET created_at = created_at - 30*86400 WHERE email GLOB 'pr*@example.com'"
sqlx "DELETE FROM rate WHERE key GLOB 'photo:*' OR key GLOB 'profile:*'"
ANA=$(uid prana); BEN=$(uid prben); MOD=$(uid prmod); MOD2=$(uid prmod2); CAL=$(uid prcal)
[ -n "$ANA" ] && [ -n "$MOD2" ] && [ -n "$CAL" ] && ok "test people signed in" || { bad "sign-in" "no ids"; exit 1; }
for m in $MOD $MOD2; do r=$(act boss $m make_mod); echo "$r" | grep -q '"ok":true' || bad "make_mod $m" "$r"; done; ok "two moderators"

echo "Step 2 of 7: new photos show at once (no approval)"
r=$(up prana "$FX/photo-exif.jpg"); PH=$(jv "$r" "d['photo']")
echo "$PH" | grep -qE '^/img/p[0-9a-f]{24}\.jpg$' && ok "upload accepted ($PH)" || bad "upload" "$r"
[ "$(code "$PH")" = 200 ] && ok "photo served right away" || bad "served" "$(code "$PH")"
r=$(curl -s "$B/api/people/$ANA" | python3 -c "import json,sys;print(json.load(sys.stdin)['person']['avatar'])" 2>/dev/null); [ "$r" = "$PH" ] && ok "person page shows it right away" || bad "person avatar" "$r"
v=$(as prana GET /api/me | python3 -c "import json,sys;print(json.load(sys.stdin)['user']['photo_locked'])"); [ "$v" = False ] && ok "/api/me: photo_locked false" || bad "me locked" "$v"

echo "Step 3 of 7: a moderator clears it: off the site, kept privately, uploads locked"
r=$(act prben $ANA allow_photo); echo "$r" | grep -q '"ok":true' && bad "non-mod allow_photo" "$r" || ok "non-moderator can't allow photos"
r=$(act prmod $ANA allow_photo); echo "$r" | grep -q 'already add a photo' && ok "allow when not locked: 409" || bad "allow 409" "$r"
r=$(act prmod $ANA clear_photo); echo "$r" | grep -q '"ok":true' && ok "moderator cleared the photo" || bad "clear" "$r"
KEY=${PH#/img/}
[ "$(code "$PH")" = 404 ] && ok "cleared photo off the site (404)" || bad "public after clear" "$(code "$PH")"
for u in "/img/cleared/$KEY" "/img/cleared%2F$KEY" "/img/..%2Fcleared%2F$KEY"; do [ "$(code "$u")" = 404 ] && ok "private copy not served: $u" || bad "served $u" "$(code "$u")"; done
v=$(sqlv "SELECT user_id||':'||(created_at > strftime('%s','now') - 120) AS v FROM uploads WHERE key = 'cleared/$KEY'"); [ "$v" = "$ANA:1" ] && ok "private copy listed (theirs, dated now)" || bad "cleared row" "$v"
v=$(sqlv "SELECT COUNT(*) AS v FROM uploads WHERE key = '$KEY'"); [ "$v" = 0 ] && ok "public row gone" || bad "public row" "$v"
r2has "cleared/$KEY"; rc=$?; [ $rc = 0 ] && ok "private copy is in R2" || bad "R2 copy" "rc=$rc (STATE_DIR=${STATE_DIR:-unset})"
r2has "$KEY"; [ $? = 1 ] && ok "public R2 file deleted" || bad "public R2 file" "still there"
v=$(sqlv "SELECT photo_locked AS v FROM users WHERE id = $ANA"); [ "$v" = 1 ] && ok "photo locked in the DB" || bad "locked" "$v"
v=$(as prana GET /api/me | python3 -c "import json,sys;print(json.load(sys.stdin)['user']['photo_locked'])"); [ "$v" = True ] && ok "/api/me: photo_locked true (the dialog hides Choose a photo)" || bad "me locked" "$v"
r=$(up prana "$FX/photo-exif.jpg"); echo "$r" | grep -q 'took down your photo' && ok "locked person can't upload (403)" || bad "locked upload" "$r"
v=$(sqlv "SELECT COALESCE(photo,'') AS v FROM users WHERE id = $ANA"); [ -z "$v" ] && ok "still no photo" || bad "photo after locked upload" "$v"
v=$(sqlv "SELECT COUNT(*) AS v FROM uploads WHERE user_id = $ANA AND key NOT GLOB 'cleared/*'"); [ "$v" = 0 ] && ok "refused upload left nothing behind" || bad "stray upload" "$v"
r=$(as prmod GET "/api/admin/users?q=Ana"); echo "$r" | python3 -c "import json,sys;u=[x for x in json.load(sys.stdin)['users'] if x['name']=='Ana Ruiz'][0];sys.exit(0 if u['photo_locked'] is True else 1)" && ok "back end shows 'photo locked'" || bad "admin list" "$r"
# the private copy doesn't eat their daily screenshot-upload count
v=$(sqlv "SELECT COUNT(*) AS v FROM uploads WHERE user_id = $ANA AND key NOT GLOB 'p*.jpg' AND key NOT GLOB 'cleared/*'"); [ "$v" = 0 ] && ok "cleared copy not counted as an upload" || bad "upload count" "$v"

echo "Step 4 of 7: a moderator allows it again"
r=$(act prmod2 $ANA allow_photo); echo "$r" | grep -q '"ok":true' && ok "moderator allowed a new photo" || bad "allow" "$r"
v=$(sqlv "SELECT action AS v FROM mod_log WHERE target_type='user' AND target_id = $ANA ORDER BY id DESC LIMIT 1"); [ "$v" = allow_photo ] && ok "allow_photo in the mod log" || bad "log" "$v"
r=$(up prana "$FX/photo-exif.jpg"); PH2=$(jv "$r" "d['photo']"); [ -n "$PH2" ] && [ "$(code "$PH2")" = 200 ] && ok "they can upload again, shows at once" || bad "upload after allow" "$r"
r=$(act prmod $ANA allow_photo); echo "$r" | grep -q 'already add a photo' && ok "allow twice: 409" || bad "allow twice" "$r"
# a mod's own photo: only the admin clears or allows it
up prmod "$FX/photo-exif.jpg" >/dev/null
r=$(act prmod2 $MOD clear_photo); echo "$r" | grep -q 'Only the admin' && ok "a moderator can't clear another moderator's photo" || bad "mod vs mod clear" "$r"
r=$(act boss $MOD clear_photo); echo "$r" | grep -q '"ok":true' && ok "admin clears a moderator's photo (locks it)" || bad "boss clear" "$r"
r=$(act prmod2 $MOD allow_photo); echo "$r" | grep -q 'Only the admin' && ok "a moderator can't unlock another moderator" || bad "mod vs mod allow" "$r"
r=$(act boss $MOD allow_photo); echo "$r" | grep -q '"ok":true' && ok "admin unlocks the moderator" || bad "boss allow" "$r"
r=$(as prmod POST /api/me/photo/remove '{}'); r=$(act prmod $ANA clear_photo)   # second clear for the 30-day test below
KEY2=${PH2#/img/}

echo "Step 5 of 7: the daily cron deletes cleared photos after 30 days"
sqlx "UPDATE uploads SET created_at = strftime('%s','now') - 29*86400 WHERE key = 'cleared/$KEY'"
sqlx "UPDATE uploads SET created_at = strftime('%s','now') - 31*86400 WHERE key = 'cleared/$KEY2'"
cron
v=$(sqlv "SELECT COUNT(*) AS v FROM uploads WHERE key = 'cleared/$KEY'"); [ "$v" = 1 ] && ok "29 days old: kept" || bad "29 days" "$v"
r2has "cleared/$KEY" && ok "29 days old: still in R2" || bad "29d R2" "gone"
v=$(sqlv "SELECT COUNT(*) AS v FROM uploads WHERE key = 'cleared/$KEY2'"); [ "$v" = 0 ] && ok "31 days old: row gone" || bad "31 days" "$v"
r2has "cleared/$KEY2"; [ $? = 1 ] && ok "31 days old: deleted from R2 for good" || bad "31d R2" "still there"
v=$(sqlv "SELECT COUNT(*) AS v FROM uploads WHERE key = '${PH#/img/}' OR key = '$KEY2'"); [ "$v" = 0 ] && ok "no stray rows" || bad "stray" "$v"

echo "Step 6 of 7: empty person pages get noindex"
APP=$(sqlv "SELECT id AS v FROM apps WHERE hidden = 0 AND slug != 'sw1tcher' ORDER BY id LIMIT 1")
sqlx "INSERT INTO revisions (app_id, user_id, summary, fields, data, created_at) VALUES ($APP, $CAL, 'Fixed a typo', '[\"about\"]', '{}', strftime('%s','now'))"
[ "$(code "$(purl $CAL)")" = 200 ] && ok "edits-only person has a page" || bad "cal page" "$(code "$(purl $CAL)")"
[ "$(noidx "$(purl $CAL)")" = yes ] && ok "no photo, no about, no apps: noindex (meta + header)" || bad "cal noindex" "missing"
n=$(curl -s "$B$(purl $CAL)" | grep -o 'name="robots"' | wc -l | tr -d ' '); [ "$n" = 1 ] && ok "one robots tag" || bad "robots count" "$n"
curl -s "$B$(purl $CAL)" | python3 -c "import sys;h=sys.stdin.read();i=h.find('name=\"robots\"');sys.exit(0 if 0<i<h.find('</head>') else 1)" && ok "robots tag inside <head>" || bad "robots place" "outside head"
as prcal POST /api/me/profile '{"heading":"Producer"}' >/dev/null
[ "$(noidx "$(purl $CAL)")" = no ] && ok "with a heading: indexed" || bad "heading index" "still noindex"
as prcal POST /api/me/profile '{"bio":"I make edits."}' >/dev/null
[ "$(noidx "$(purl $CAL)")" = no ] && ok "with a description: indexed" || bad "bio index" "still noindex"
as prcal POST /api/me/profile '{}' >/dev/null
[ "$(noidx "$(purl $CAL)")" = yes ] && ok "text taken off: noindex again" || bad "back to noindex" "indexed"
up prcal "$FX/photo-exif.jpg" >/dev/null
[ "$(noidx "$(purl $CAL)")" = no ] && ok "with a photo: indexed" || bad "photo index" "still noindex"
as prcal POST /api/me/photo/remove '{}' >/dev/null
sqlx "UPDATE apps SET shared_by = $CAL WHERE id = $APP"
[ "$(noidx "$(purl $CAL)")" = no ] && ok "added an app: indexed" || bad "added index" "still noindex"
sqlx "UPDATE apps SET shared_by = $BEN, claimed_by = $CAL WHERE id = $APP"
[ "$(noidx "$(purl $CAL)")" = no ] && ok "built an app: indexed" || bad "built index" "still noindex"
v=$(curl -s "$B/robots.txt"); echo "$v" | grep -qi sitemap && bad "sitemap" "robots.txt names a sitemap: keep empty pages out of it" || ok "no sitemap to keep them out of"

echo "Step 7 of 7: Delete now (for illegal content): gone for good at once, no private copy, uploads locked"
r=$(curl -s "$B/js/admin.js"); echo "$r" | grep -q "btn('Delete now'" && echo "$r" | grep -q "delete_photo: n =>" && ok "back end has the Delete now button + confirm step" || bad "admin.js" "no Delete now"
up prben "$FX/photo-exif.jpg" >/dev/null; PB=$(sqlv "SELECT photo AS v FROM users WHERE id = $BEN"); KB=${PB#/img/}
[ "$(code "$PB")" = 200 ] && ok "Ben has a photo up" || bad "ben photo" "$PB"
r=$(act prcal $BEN delete_photo); echo "$r" | grep -q 'Moderators only' && ok "non-moderator can't Delete now" || bad "non-mod delete" "$r"
r=$(act prmod2 $MOD delete_photo); echo "$r" | grep -q 'Only the admin' && ok "a moderator can't Delete now another moderator's photo" || bad "mod vs mod delete" "$r"
r=$(act prmod $BEN delete_photo); echo "$r" | grep -q '"ok":true' && ok "moderator pressed Delete now" || bad "delete" "$r"
[ "$(code "$PB")" = 404 ] && ok "photo off the site (404)" || bad "public after delete" "$(code "$PB")"
r2has "$KB"; [ $? = 1 ] && ok "public R2 file deleted" || bad "R2 public" "still there"
r2has "cleared/$KB"; [ $? = 1 ] && ok "no private copy kept in R2" || bad "R2 private" "a copy was kept"
v=$(sqlv "SELECT COUNT(*) AS v FROM uploads WHERE user_id = $BEN AND (key = '$KB' OR key = 'cleared/$KB')"); [ "$v" = 0 ] && ok "no uploads rows left" || bad "rows" "$v"
v=$(sqlv "SELECT photo_locked||':'||COALESCE(photo,'') AS v FROM users WHERE id = $BEN"); [ "$v" = "1:" ] && ok "photo gone + uploads locked" || bad "locked" "$v"
r=$(up prben "$FX/photo-exif.jpg"); echo "$r" | grep -q 'took down your photo' && ok "locked: can't upload a new one" || bad "upload after delete" "$r"
v=$(sqlv "SELECT action||':'||actor_id AS v FROM mod_log WHERE target_type='user' AND target_id = $BEN ORDER BY id DESC LIMIT 1"); [ "$v" = "delete_photo:$MOD" ] && ok "delete_photo in the mod log (who did it)" || bad "log" "$v"
r=$(act prmod $BEN delete_photo); echo "$r" | grep -q 'No photo to delete' && ok "nothing left: 409" || bad "delete twice" "$r"
# Ana's photo was cleared earlier (private copy, 29 days old): Delete now wipes that copy too
v=$(sqlv "SELECT COUNT(*) AS v FROM uploads WHERE key = 'cleared/$KEY'"); [ "$v" = 1 ] && r2has "cleared/$KEY" && ok "Ana has a private copy from an earlier Clear" || bad "ana copy" "$v"
r=$(as prmod GET "/api/admin/users?q=Ana"); echo "$r" | python3 -c "import json,sys;u=[x for x in json.load(sys.stdin)['users'] if x['name']=='Ana Ruiz'][0];sys.exit(0 if u['photo_kept'] is True and u['photo'] is None else 1)" && ok "back end shows a kept copy (so Delete now shows)" || bad "photo_kept" "$r"
r=$(act prmod $ANA delete_photo); echo "$r" | grep -q '"ok":true' && ok "Delete now on a cleared photo" || bad "delete kept" "$r"
r2has "cleared/$KEY"; [ $? = 1 ] && ok "private copy deleted from R2 at once" || bad "R2 kept" "still there"
v=$(sqlv "SELECT COUNT(*) AS v FROM uploads WHERE user_id = $ANA AND key GLOB 'cleared/*'"); [ "$v" = 0 ] && ok "private copy row gone" || bad "kept row" "$v"
r=$(as prmod GET "/api/admin/users?q=Ana"); echo "$r" | python3 -c "import json,sys;u=[x for x in json.load(sys.stdin)['users'] if x['name']=='Ana Ruiz'][0];sys.exit(0 if u['photo_kept'] is False and u['photo_locked'] is True else 1)" && ok "back end: no kept copy, still locked" || bad "after" "$r"

rm -f /tmp/djas-phr-*.jar /tmp/djas-phr-obj
echo; echo "Done: $P pass, $F fail"
