#!/bin/bash
# Edit my profile test (12/18). Against a LOCAL server started with DEV_LINKS=1, ADMIN_EMAILS=boss@example.com
# and the LOCAL DB only. Run it with the others, on its own fresh database: scripts/test-all.sh
# Usage: DEV_SQL_KEY=... scripts/profile-test.sh [base]
B="${1:-http://localhost:8787}"; O="Origin: $B"; P=0; F=0
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; FX="$ROOT/scripts/fixtures"
ok() { echo "PASS $1"; P=$((P+1)); }; bad() { echo "FAIL $1: $2"; F=$((F+1)); }
jar() { echo "/tmp/djas-prof-$1.jar"; }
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
up() { curl -s -b "$(jar $1)" -H "$O" -X POST "$B/api/me/photo" -F "file=@$2;type=${3:-image/jpeg}"; }
uid() { sqlv "SELECT id AS v FROM users WHERE email = '$1@example.com'"; }
get() { curl -s "$B$1"; }
py() { get "$1" | python3 -c "import json,sys;d=json.load(sys.stdin);print($2)"; }
jv() { python3 -c "import json,sys;d=json.loads(sys.argv[1]);print($2)" "$1" 2>/dev/null; }
prof() { python3 -c 'import json,sys;print(json.dumps({"heading":sys.argv[1],"bio":sys.argv[2],"social_url":sys.argv[3],"site_url":sys.argv[4]}))' "$@"; }
save() { local who=$1; shift; as $who POST /api/me/profile "$(prof "$@")"; }

echo "Step 1 of 7: people"
sqlx "DELETE FROM login_tokens WHERE email GLOB 'pf*@example.com' OR email = 'boss@example.com'"
for u in pfana:'Ana Ruiz' pfben:'Ben Park' pfmod:'Mo Derator' boss:'The Boss'; do signin "${u%%:*}" "${u#*:}"; done
sqlx "UPDATE users SET created_at = created_at - 30*86400 WHERE email GLOB 'pf*@example.com'"
sqlx "DELETE FROM rate WHERE key GLOB 'profile:*' OR key GLOB 'photo:*'"
ANA=$(uid pfana); BEN=$(uid pfben); MOD=$(uid pfmod)
[ -n "$ANA" ] && [ -n "$MOD" ] && ok "test people signed in" || { bad "sign-in" "no ids"; exit 1; }
r=$(as boss POST /api/admin/user "{\"id\":$MOD,\"action\":\"make_mod\"}"); echo "$r" | grep -q '"ok":true' && ok "pfmod is a moderator" || bad "make_mod" "$r"

echo "Step 2 of 7: signed out + bad input"
for u in /api/me/profile /api/me/photo /api/me/photo/remove; do c=$(curl -s -o /dev/null -w '%{http_code}' -H "$O" -H 'content-type: application/json' -X POST "$B$u" -d '{}'); [ "$c" = 401 ] && ok "signed out: $u is 401" || bad "signed out $u" $c; done
c=$(curl -s -o /dev/null -w '%{http_code}' -b "$(jar pfana)" -H 'content-type: application/json' -X POST "$B/api/me/profile" -d '{}'); [ "$c" = 403 ] && ok "profile POST without origin blocked" || bad "csrf" $c
H61=$(python3 -c "print('x'*61)"); B281=$(python3 -c "print('y'*281)")
r=$(save pfana "$H61" "" "" ""); echo "$r" | grep -q '60 characters' && ok "heading over 60 refused" || bad "heading len" "$r"
r=$(save pfana "" "$B281" "" ""); echo "$r" | grep -q '280 characters' && ok "description over 280 refused" || bad "bio len" "$r"
for s in https://www.facebook.com/profile.php?id=123 https://www.facebook.com/share/abc https://www.instagram.com/p/XYZ https://twitter.com/ana https://evil.com/facebook.com/ana https://facebook.com.evil.com/ana https://www.facebook.com/ "https://instagram.com/a b" "javascript:alert(1)"; do
  r=$(save pfana "" "" "$s" ""); echo "$r" | grep -q '"ok":true' && bad "social $s accepted" "$r" || ok "social refused: $s"; done
for s in http://ana.example.com ftp://ana.example.com "javascript:alert(1)" notaurl; do
  r=$(save pfana "" "" "" "$s"); echo "$r" | grep -q '"ok":true' && bad "site $s accepted" "$r" || ok "site refused: $s"; done

echo "Step 3 of 7: save + clean"
r=$(save pfana "  Wedding DJ   in   Seattle  " $'Line one.\n\n\n\nLine two <b>bold</b>' "https://m.facebook.com/ana.ruiz?fbclid=track" "https://ana.example.com/mixes")
echo "$r" | grep -q '"ok":true' && ok "profile saved" || bad "save" "$r"
v=$(jv "$r" "d['profile']['heading']"); [ "$v" = "Wedding DJ in Seattle" ] && ok "heading one line, spaces collapsed" || bad "heading clean" "$v"
v=$(jv "$r" "repr(d['profile']['bio'])"); [ "$v" = "'Line one.\n\nLine two <b>bold</b>'" ] && ok "bio: at most one blank line, stored as plain text" || bad "bio clean" "$v"
v=$(jv "$r" "d['profile']['social_url']"); [ "$v" = "https://www.facebook.com/ana.ruiz" ] && ok "facebook link normalized, tracker dropped" || bad "social norm" "$v"
v=$(jv "$r" "d['profile']['site_url']"); [ "$v" = "https://ana.example.com/mixes" ] && ok "website kept (https)" || bad "site" "$v"
r=$(save pfben "Producer" "" "instagram.com/ben.park/" "ben.example.com"); v=$(jv "$r" "(d['profile']['social_url'], d['profile']['site_url'])")
[ "$v" = "('https://www.instagram.com/ben.park', 'https://ben.example.com/')" ] && ok "instagram + bare site get https ($v)" || bad "ben" "$v"
v=$(as pfana GET /api/me | python3 -c "import json,sys;print(json.load(sys.stdin)['user']['profile']['heading'])"); [ "$v" = "Wedding DJ in Seattle" ] && ok "/api/me carries profile" || bad "me profile" "$v"

echo "Step 4 of 7: photo"
r=$(up pfana "$FX/photo-exif.jpg"); PH=$(jv "$r" "d['photo']")
echo "$PH" | grep -qE '^/img/p[0-9a-f]{24}\.jpg$' && ok "square JPEG accepted ($PH)" || bad "upload" "$r"
curl -s "$B$PH" -o /tmp/djas-prof-got.jpg; ct=$(curl -s -D - -o /dev/null "$B$PH" | grep -i '^content-type' | tr -d '\r')
echo "$ct" | grep -qi image/jpeg && ok "photo served as image/jpeg" || bad "served" "$ct"
grep -qa 'SECRETGPS\|SECRETCOMMENT' /tmp/djas-prof-got.jpg && bad "metadata" "EXIF/comment still in stored photo" || ok "EXIF + comments stripped"
w=$(sips -g pixelWidth /tmp/djas-prof-got.jpg 2>/dev/null | awk '/pixelWidth/{print $2}'); [ "$w" = 200 ] && ok "stored photo still a readable 200px JPEG" || bad "readable" "$w"
r=$(up pfana "$FX/photo-sneaky.jpg"); SP=$(jv "$r" "d['photo']"); curl -s "$B$SP" -o /tmp/djas-prof-sneaky.jpg
grep -qa 'LATESECRETGPS\|TRAILINGSECRET' /tmp/djas-prof-sneaky.jpg && bad "late metadata" "kept" || ok "metadata after the image data + bytes after the end dropped"
w=$(sips -g pixelWidth /tmp/djas-prof-sneaky.jpg 2>/dev/null | awk '/pixelWidth/{print $2}'); [ "$w" = 200 ] && ok "cleaned sneaky photo still readable" || bad "sneaky readable" "$w"
PH=$SP
r=$(up pfana "$FX/photo-wide.jpg"); echo "$r" | grep -q 'square' && ok "non-square refused" || bad "wide" "$r"
r=$(up pfana "$FX/photo.png" image/png); echo "$r" | grep -q '"ok":true' && bad "png accepted" "$r" || ok "non-JPEG refused"
r=$(up pfana "$FX/photo-big.jpg"); echo "$r" | grep -q 'too big' && ok "over 300 KB refused" || bad "big" "$r"
v=$(sqlv "SELECT photo AS v FROM users WHERE id = $ANA"); [ "$v" = "$PH" ] && ok "refused uploads left the photo alone" || bad "photo kept" "$v"
r=$(up pfana "$FX/photo-exif.jpg"); PH2=$(jv "$r" "d['photo']")
[ -n "$PH2" ] && [ "$PH2" != "$PH" ] && ok "new photo replaces the old" || bad "replace" "$r"
c=$(curl -s -o /dev/null -w '%{http_code}' "$B$PH"); [ "$c" = 404 ] && ok "old photo deleted from storage" || bad "old photo" $c
v=$(sqlv "SELECT COUNT(*) AS v FROM uploads WHERE user_id = $ANA"); [ "$v" = 1 ] && ok "one uploads row per photo" || bad "uploads" "$v"
r=$(up pfben "$FX/photo-exif.jpg"); BPH=$(jv "$r" "d['photo']"); r=$(as pfben POST /api/me/photo/remove '{}')
c=$(curl -s -o /dev/null -w '%{http_code}' "$B$BPH"); echo "$r" | grep -q '"ok":true' && [ "$c" = 404 ] && ok "remove photo deletes it" || bad "remove" "$r $c"

echo "Step 5 of 7: where it shows"
sqlx "UPDATE apps SET claimed_by = $ANA, builder_links = '[]' WHERE slug = 'sw1tcher'"
as pfben POST /api/apps/sw1tcher/vote '{}' >/dev/null
r=$(py "/api/people/$ANA" "(d['person']['avatar'], d['person']['line'], d['person']['bio'][:9])"); [ "$r" = "('$PH2', 'Wedding DJ in Seattle', 'Line one.')" ] && ok "person API: photo, heading, bio" || bad "person" "$r"
r=$(py "/api/people/$ANA" "[l['url'] for l in d['person']['links']][:2]"); [ "$r" = "['https://ana.example.com/mixes', 'https://www.facebook.com/ana.ruiz']" ] && ok "person links: site + facebook first" || bad "links" "$r"
r=$(py "/api/apps/sw1tcher" "(lambda p:(p['id'],p['photo'],p['heading'],p['social']['kind'],p['site']))(d['app']['builder_profile'])"); [ "$r" = "($ANA, '$PH2', 'Wedding DJ in Seattle', 'facebook', 'https://ana.example.com/mixes')" ] && ok "Built by box gets the profile" || bad "builder_profile" "$r"
r=$(py "/api/people" "[p.get('avatar') for p in d['people'] if p['id']==$ANA]"); [ "$r" = "['$PH2']" ] && ok "People uses the photo" || bad "people avatar" "$r"
r=$(py "/api/leaderboard/builders?period=all" "[b.get('avatar') for b in d['rows'] if b['id']==$ANA]"); [ "$r" = "['$PH2']" ] && ok "Top builders uses the photo" || bad "board avatar" "$r"
code=$(curl -s -o /dev/null -w '%{http_code}' "$B$(purl $BEN)"); [ "$code" = 200 ] && ok "profile alone gives a person page" || bad "ben page" $code
t=$(get "$(purl $ANA)"); echo "$t" | grep -q '<b>bold</b>' && bad "html" "bio not escaped on page" || ok "bio never sent as live HTML on the page"
ALL=$(get "/api/people/$ANA"; get /api/apps/sw1tcher; get /api/people); echo "$ALL" | grep -q '@example.com' && bad "privacy" "email leaked" || ok "no emails in profile data"
# hidden / banned / seed: no profile extras in the Built by box
sqlx "UPDATE users SET hide_people = 1 WHERE id = $ANA"
r=$(py "/api/apps/sw1tcher" "d['app'].get('builder_profile')"); [ "$r" = None ] && ok "hidden builder: no profile in Built by" || bad "hidden bp" "$r"
code=$(curl -s -o /dev/null -w '%{http_code}' "$B/api/people/$ANA"); [ "$code" = 404 ] && ok "hidden: no person page even with a profile" || bad "hidden page" $code
sqlx "UPDATE users SET hide_people = 0, banned_at = strftime('%s','now') WHERE id = $ANA"
r=$(py "/api/apps/sw1tcher" "d['app'].get('builder_profile')"); [ "$r" = None ] && ok "banned builder: no profile in Built by" || bad "banned bp" "$r"
r=$(save pfana "new" "" "" ""); echo "$r" | grep -q '"ok":true' && bad "banned save" "$r" || ok "banned user can't change the profile"
sqlx "UPDATE users SET banned_at = NULL WHERE id = $ANA"

echo "Step 6 of 7: moderators clear"
r=$(as pfben POST /api/admin/user "{\"id\":$ANA,\"action\":\"clear_photo\"}"); echo "$r" | grep -q '"ok":true' && bad "non-mod cleared" "$r" || ok "non-moderator can't clear"
r=$(as pfmod POST /api/admin/user "{\"id\":$ANA,\"action\":\"clear_photo\",\"reason\":\"not a face\"}"); echo "$r" | grep -q '"ok":true' && ok "moderator cleared the photo" || bad "clear_photo" "$r"
c=$(curl -s -o /dev/null -w '%{http_code}' "$B$PH2"); [ "$c" = 404 ] && ok "cleared photo gone from storage" || bad "cleared storage" $c
r=$(as pfmod POST /api/admin/user "{\"id\":$ANA,\"action\":\"clear_photo\"}"); echo "$r" | grep -q 'No photo' && ok "nothing to clear: 409" || bad "409" "$r"
r=$(as pfmod POST /api/admin/user "{\"id\":$ANA,\"action\":\"clear_profile\"}"); echo "$r" | grep -q '"ok":true' && ok "moderator cleared the text" || bad "clear_profile" "$r"
v=$(sqlv "SELECT COALESCE(heading,'')||COALESCE(bio,'')||COALESCE(social_url,'')||COALESCE(site_url,'')||COALESCE(photo,'') AS v FROM users WHERE id = $ANA"); [ -z "$v" ] && ok "all profile fields empty" || bad "cleared fields" "$v"
v=$(sqlv "SELECT group_concat(action) AS v FROM (SELECT action FROM mod_log WHERE target_type='user' AND target_id = $ANA AND action GLOB 'clear_*' ORDER BY id)"); [ "$v" = "clear_photo,clear_profile" ] && ok "both in the mod log" || bad "mod log" "$v"
v=$(sqlv "SELECT detail AS v FROM mod_log WHERE action='clear_photo' AND target_id = $ANA"); echo "$v" | grep -q 'not a face' && ok "reason logged" || bad "reason" "$v"
save pfmod "Mod line" "" "" "" >/dev/null
SID=$(sqlv "SELECT id AS v FROM users WHERE email = 'pfmod@example.com'")
signin pfmod2 'Mo Two'; M2=$(uid pfmod2); as boss POST /api/admin/user "{\"id\":$M2,\"action\":\"make_mod\"}" >/dev/null
r=$(as pfmod2 POST /api/admin/user "{\"id\":$SID,\"action\":\"clear_profile\"}"); echo "$r" | grep -q 'Only the admin' && ok "a moderator can't clear another moderator" || bad "mod vs mod" "$r"
r=$(as boss POST /api/admin/user "{\"id\":$SID,\"action\":\"clear_profile\"}"); echo "$r" | grep -q '"ok":true' && ok "admin can clear a moderator" || bad "admin clear mod" "$r"
r=$(as pfmod GET "/api/admin/users?q=Ben"); echo "$r" | python3 -c "import json,sys;u=[x for x in json.load(sys.stdin)['users'] if x['name']=='Ben Park'][0];sys.exit(0 if u['profile'].get('heading')=='Producer' else 1)" && ok "admin list shows profiles to moderators" || bad "admin list" "$r"

echo "Step 7 of 7: rate limits"
n=0; for i in $(seq 1 21); do r=$(save pfben "Producer $i" "" "" ""); echo "$r" | grep -q 'a lot of profile changes' && { n=$i; break; }; done
[ "$n" -ge 15 ] && [ "$n" -le 21 ] && ok "profile saves rate-limited (stopped at $n)" || bad "profile rate" "$n"
n=0; for i in $(seq 1 11); do r=$(up pfben "$FX/photo-exif.jpg"); echo "$r" | grep -q 'enough new photos' && { n=$i; break; }; done
[ "$n" -ge 8 ] && [ "$n" -le 11 ] && ok "photo uploads rate-limited (stopped at $n)" || bad "photo rate" "$n"
v=$(sqlv "SELECT COUNT(*) AS v FROM uploads WHERE user_id = $BEN"); [ "$v" = 1 ] && ok "repeat uploads keep one stored photo" || bad "ben uploads" "$v"

rm -f /tmp/djas-prof-*.jar /tmp/djas-prof-got.jpg /tmp/djas-prof-sneaky.jpg
echo; echo "Done: $P pass, $F fail"
