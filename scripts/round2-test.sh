#!/bin/bash
# Profile round 2 test (Danny 12/19): usernames + real names in one box, auto photos (upload > Google > GitHub >
# Gravatar > initials), Google sign-in (state, PKCE, nonce, verified email, linking), the account merge and the
# username backfill. LOCAL ONLY: a server started by scripts/test-all.sh with DEV_LINKS=1, the fake Google/Gravatar
# (FAKE_GOOGLE) and a fresh local database. Usage: DEV_SQL_KEY=... FAKE_GOOGLE=... scripts/round2-test.sh [base]
B="${1:-http://localhost:8787}"; O="Origin: $B"; P=0; F=0
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; FX="$ROOT/scripts/fixtures"; FG="${FAKE_GOOGLE:?FAKE_GOOGLE not set}"
ok() { echo "PASS $1"; P=$((P+1)); }; bad() { echo "FAIL $1: $2"; F=$((F+1)); }
jar() { echo "/tmp/djas-r2-$1.jar"; }
sqlq() { curl -s -H "$O" -H 'content-type: application/json' -H "x-dev-sql: ${DEV_SQL_KEY:-}" -X POST "$B/api/dev/sql" -d "$(python3 -c 'import json,sys;print(json.dumps({"sql":sys.argv[1]}))' "$1")"; }
sqlx() { local r; r=$(sqlq "$1"); echo "$r" | grep -q '"ok":true' || echo "  (test setup SQL failed: $r)" >&2; }
sqlv() { sqlq "$1" | python3 -c "import json,sys;r=json.load(sys.stdin)['results'][0];print(r[0]['v'] if r else '')"; }
# run a .sql file through the test hook as one batch (statements end with ; at the end of a line)
sqlfile() { python3 - "$1" "$B" "$DEV_SQL_KEY" <<'PY'
import json,sys,re,urllib.request
src=open(sys.argv[1]).read() if sys.argv[1]!='-' else sys.stdin.read()
src='\n'.join(l for l in src.split('\n') if not l.strip().startswith('--'))
st=[x.strip() for x in re.split(r';\s*\n', src+'\n') if x.strip()]
req=urllib.request.Request(sys.argv[2]+'/api/dev/sql',data=json.dumps({'batch':st}).encode(),headers={'content-type':'application/json','origin':sys.argv[2],'x-dev-sql':sys.argv[3]},method='POST')
print(urllib.request.urlopen(req).read().decode()[:200])
PY
}
tip() { local c; c=$(printf %s "$1" | cksum | cut -d' ' -f1); echo "10.$((c % 250)).$((c / 250 % 250)).$((c / 62500 % 250))"; }
# email sign-in; a 2nd arg also sets a name the old way (/api/me/name: real name + a username made from it)
signin() { local J; J=$(jar $1); : > $J
  local L; L=$(curl -s -c $J -H "$O" -H 'content-type: application/json' -H "cf-connecting-ip: $(tip $1)" -X POST "$B/api/auth/email" -d "{\"email\":\"$1@example.com\"}" | python3 -c "import json,sys;print(json.load(sys.stdin).get('dev',''))")
  curl -s -b $J -c $J -H "$O" -o /dev/null -X POST "$B/api/auth/verify" -d "t=${L##*t=}"
  [ -n "${2:-}" ] && curl -s -b $J -c $J -H "$O" -H 'content-type: application/json' -X POST "$B/api/me/name" -d "{\"name\":\"$2\"}" >/dev/null; true; }
as() { local J; J=$(jar $1); if [ -n "${4:-}" ]; then curl -s -b $J -H "$O" -H 'content-type: application/json' -X $2 "$B$3" -d "$4"; else curl -s -b $J -H "$O" -X $2 "$B$3"; fi; }
me() { as $1 GET /api/me | python3 -c "import json,sys;u=json.load(sys.stdin)['user'];print($2)"; }
uid() { sqlv "SELECT id AS v FROM users WHERE email = '$1@example.com'"; }
get() { curl -s "$B$1"; }
code() { curl -s -o /dev/null -w '%{http_code}' "$B$1"; }
loc() { curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$B$1"; }
py() { get "$1" | python3 -c "import json,sys;d=json.load(sys.stdin);print($2)"; }
jv() { python3 -c "import json,sys;d=json.loads(sys.argv[1]);print($2)" "$1" 2>/dev/null; }
pj() { python3 -c 'import json,sys;print(json.dumps(dict(zip(sys.argv[1::2],sys.argv[2::2]))))' "$@"; }   # pj k v k v ... -> JSON
prof() { sqlx "DELETE FROM rate WHERE key GLOB 'profile:*'"; as $1 POST /api/me/profile "$(pj "${@:2}")"; }   # (the 20-saves-an-hour brake isn't what's tested here)
gravon() { curl -s -X POST "$FG/__gravatar/on/$1" >/dev/null; }; gravoff() { curl -s -X POST "$FG/__gravatar/off/$1" >/dev/null; }
hits() { curl -s "$FG/__hits/$1" | python3 -c "import json,sys;print(json.load(sys.stdin)['hits'])"; }
waitfor() { for i in $(seq 1 30); do [ -n "$(sqlv "$1")" ] && return 0; sleep 0.3; done; return 1; }
# --- Google: start (prints "state nonce challenge"), then the callback with a code the fake understands ---
gstart() { curl -s -b "$(jar $1)" -c "$(jar $1)" -H "cf-connecting-ip: $(tip g$1)" -o /dev/null -w '%{redirect_url}' "$B/api/auth/google?next=${2:-/}" | python3 -c "
import sys,urllib.parse as u;q=dict(u.parse_qsl(u.urlparse(sys.stdin.read()).query));print(q.get('state',''),q.get('nonce',''),q.get('code_challenge',''))"; }
gcode() { python3 -c 'import json,sys,base64;d=json.loads(sys.argv[1]);print(base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("="))' "$1"; }
# gsign <who> <claims json without nonce/challenge> [state override]: full round trip, prints "<status> <location>"
gsign() { local s n c; read -r s n c <<< "$(gstart $1)"
  local cl; cl=$(python3 -c 'import json,sys;d=json.loads(sys.argv[1]);d.setdefault("nonce",sys.argv[2]);d.setdefault("challenge",sys.argv[3]);print(json.dumps(d))' "$2" "$n" "$c")
  curl -s -b "$(jar $1)" -c "$(jar $1)" -o /dev/null -w '%{http_code} %{redirect_url}' "$B/api/auth/google/callback/?state=${3:-$s}&code=$(gcode "$cl")"; }

echo "Step 1 of 9: people + the old name API"
sqlx "DELETE FROM login_tokens WHERE email GLOB 'rt*@example.com' OR email = 'boss@example.com'"
for u in rtana:'Ana Ruiz' rtben:'Ben Park' boss:'The Boss'; do signin "${u%%:*}" "${u#*:}"; done
signin rtnew
sqlx "UPDATE users SET created_at = created_at - 30*86400 WHERE email GLOB 'rt*@example.com'"
ANA=$(uid rtana); BEN=$(uid rtben); NEW=$(uid rtnew)
[ -n "$ANA" ] && [ -n "$NEW" ] && ok "test people signed in" || { bad "sign-in" "no ids"; exit 1; }
r=$(me rtana "(u['name'],u['username'],u['real_name'],u['needs_name'])"); [ "$r" = "('Ana Ruiz', 'Ana-Ruiz', 'Ana Ruiz', False)" ] && ok "old name API: real name + a username made from it ($r)" || bad "old name API" "$r"
r=$(me rtnew "(u['name'],u['username'],u['needs_name'])"); [ "$r" = "(None, None, True)" ] && ok "new email account has no username yet: needs_name ($r)" || bad "needs_name" "$r"
r=$(as rtnew POST /api/apps '{"source":"website","name":"x","tagline":"x","category":"Other","pricing":["Free"],"platforms":["Web"],"website_url":"https://example.com/rt-x"}'); echo "$r" | grep -q 'Pick a username first' && ok "no username = can't post yet" || bad "post without username" "$r"
r=$(as rtana POST /api/me/name '{"name":"<b>x"}'); echo "$r" | grep -q error && ok "old name API still rejects bad names" || bad "bad name" "$r"

echo "Step 2 of 9: usernames"
for bad in 'ab' 'a b c' 'has.dot' '12345' '-dash' 'under_' 'admin' 'DJ_AppShare' 'People' 'someone' "$(python3 -c "print('x'*31)")"; do
  r=$(prof rtnew username "$bad"); echo "$r" | grep -q '"error"' && ok "username '$bad' refused: $(jv "$r" "d['error']")" || bad "username $bad" "$r"; done
r=$(prof rtnew username 'DJ-Nova_1'); [ "$(jv "$r" "d['username']")" = "DJ-Nova_1" ] && ok "username saved, case kept (DJ-Nova_1)" || bad "save username" "$r"
r=$(me rtnew "(u['name'],u['needs_name'])"); [ "$r" = "('DJ-Nova_1', False)" ] && ok "no real name: the name shown is the username ($r)" || bad "fallback name" "$r"
r=$(prof rtben username dj-nova_1); echo "$r" | grep -q 'taken' && ok "taken in other case: 409 'taken'" || bad "taken case" "$r"
r=$(prof rtnew username '@dj-nova_1'); [ "$(jv "$r" "d['username']")" = "dj-nova_1" ] && ok "own name in new case: fine (leading @ dropped)" || bad "own recase" "$r"
r=$(prof rtnew username 'nova'); [ "$(jv "$r" "d['username']")" = "nova" ] && ok "rename to nova" || bad "rename" "$r"
r=$(prof rtben username DJ-Nova_1); echo "$r" | grep -q 'taken' && ok "old username stays theirs: nobody else can take it" || bad "old taken" "$r"
r=$(prof rtnew username 'nova'); [ "$(jv "$r" "d['username']")" = "nova" ] && ok "saving the same username again is fine (no rename used)" || bad "same" "$r"
for n in nova2 nova3 nova4; do prof rtnew username $n >/dev/null; done
r=$(prof rtnew username 'nova5'); echo "$r" | grep -q 'changed your username a lot' && ok "6th rename in 30 days: slowed down" || bad "rename limit" "$r"
r=$(prof rtnew username 'nova'); echo "$r" | grep -q 'changed your username a lot' && ok "even back to an old one" || bad "rename limit back" "$r"
sqlx "DELETE FROM rate WHERE key GLOB 'uname:*'"
r=$(prof rtnew username 'nova'); [ "$(jv "$r" "d['username']")" = "nova" ] && ok "taking back your own old username works" || bad "take back" "$r"
r=$(sqlv "SELECT group_concat(username, ',') AS v FROM (SELECT username FROM old_usernames WHERE user_id = $NEW ORDER BY username)"); [ "$r" = "dj-nova_1,nova2,nova3,nova4" ] && ok "old usernames kept for redirects, the current one isn't listed ($r)" || bad "old list" "$r"
r=$(prof rtnew username ''); echo "$r" | grep -q 'Pick a username' && ok "empty username refused" || bad "empty" "$r"
r=$(prof rtnew heading 'Just the heading'); [ "$(jv "$r" "d['username']")" = "nova" ] && ok "a save without username/real name leaves them alone" || bad "partial save" "$r"

echo "Step 3 of 9: real names"
r=$(prof rtnew username nova real_name 'Nova Okafor-Lee'); [ "$(jv "$r" "(d['name'],d['real_name'])")" = "('Nova Okafor-Lee', 'Nova Okafor-Lee')" ] && ok "real name saved" || bad "real name" "$r"
r=$(prof rtnew real_name 'José Núñez'); [ "$(jv "$r" "d['name']")" = "José Núñez" ] && ok "accents are fine" || bad "accents" "$r"
for badn in '<b>x' 'DJ AppShare' "$(python3 -c "print('n'*51)")" 'http://spam.example'; do r=$(prof rtnew real_name "$badn"); echo "$r" | grep -q '"error"' && ok "real name '${badn:0:20}' refused" || bad "real name $badn" "$r"; done
r=$(prof rtnew real_name ''); [ "$(jv "$r" "(d['name'],d['real_name'])")" = "('nova', '')" ] && ok "real name cleared: falls back to the username" || bad "clear real" "$r"
prof rtnew real_name 'Nova Okafor' >/dev/null
r=$(as rtnew POST /api/me/name '{"name":"Nova O"}'); [ "$(jv "$r" "(d['name'],d['username'])")" = "('Nova O', 'nova')" ] && ok "old name API changes only the real name once there's a username" || bad "old api rename" "$r"
prof rtnew real_name 'Nova Okafor' >/dev/null

echo "Step 4 of 9: person pages at /people/<username>"
S=$(as rtnew POST /api/apps '{"source":"website","name":"Nova Tool","tagline":"A tool.","category":"Other","pricing":["Free"],"platforms":["Web"],"website_url":"https://example.com/nova-tool"}' | python3 -c "import json,sys;print(json.load(sys.stdin).get('slug',''))")
[ -n "$S" ] && ok "nova shares an app (so she has a page)" || bad "share" "$S"
[ "$(code /people/nova)" = 200 ] && ok "/people/nova = 200" || bad "page" "$(code /people/nova)"
r=$(loc /people/$NEW); [ "$r" = "301 $B/people/nova" ] && ok "/people/<id> 301 -> /people/nova" || bad "id redirect" "$r"
r=$(loc /u/$NEW); [ "$r" = "301 $B/people/nova" ] && ok "/u/<id> 301 -> /people/nova" || bad "u redirect" "$r"
r=$(loc /people/NOVA); [ "$r" = "301 $B/people/nova" ] && ok "other case 301 -> the real one" || bad "case redirect" "$r"
r=$(loc /people/nova3); [ "$r" = "301 $B/people/nova" ] && ok "old username 301 -> the new one" || bad "old redirect" "$r"
r=$(loc /people/nova/); [ "$r" = "301 $B/people/nova" ] && ok "trailing slash 301 -> the clean address" || bad "slash" "$r"
[ "$(code /people/nobody-here)" = 404 ] && ok "unknown username = 404" || bad "unknown" "$(code /people/nobody-here)"
H=$(get /people/nova)
echo "$H" | grep -q "<link rel=\"canonical\" href=\"$B/people/nova\">" && ok "canonical + share address = /people/nova" || bad "canonical" "$(echo "$H" | grep -o '<link rel="canonical"[^>]*>')"
echo "$H" | grep -q '<title>Nova Okafor — DJ AppShare</title>' && ok "title uses the real name" || bad "title" "$(echo "$H" | grep -o '<title>[^<]*')"
r=$(py /api/people/$NEW "(d['person']['name'],d['person']['username'],d['person']['real_name'])"); [ "$r" = "('Nova Okafor', 'nova', 'Nova Okafor')" ] && ok "person API: real name + username ($r)" || bad "person api" "$r"
r=$(py /api/people "[(p['name'],p['username']) for p in d['people'] if p['id']==$NEW]"); [ "$r" = "[('Nova Okafor', 'nova')]" ] && ok "People list: real name + username" || bad "people" "$r"
r=$(py /api/leaderboard/contributors?period=all "[(x['name'],x['username']) for x in d['rows'] if x['id']==$NEW]"); [ "$r" = "[('Nova Okafor', 'nova')]" ] && ok "boards: real name + username" || bad "board" "$r"
as rtnew POST /api/me/hide '{"hide":true}' >/dev/null
[ "$(code /people/nova)" = 404 ] && [ "$(code /people/nova3)" = 404 ] && [ "$(code /people/$NEW)" = 404 ] && ok "hidden: 404 by username, old username and id (no redirect hints)" || bad "hidden" "$(code /people/nova) $(code /people/nova3)"
r=$(py /api/leaderboard/contributors?period=all "[x.get('username') for x in d['rows'] if x['name']=='someone']"); [ "$r" = "[None]" ] && ok "hidden on the boards: no username either" || bad "anon username" "$r"
as rtnew POST /api/me/hide '{"hide":false}' >/dev/null
JS=$(get /js/common.js)
echo "$JS" | grep -q 'namebox' && bad "old name box" "still in common.js" || ok "the separate name box is gone"
echo "$JS" | grep -q 'id="pfuser"' && echo "$JS" | grep -q 'id="pfname"' && ok "the profile box has username + real name" || bad "profile box" "fields missing"
echo "$JS" | grep -q 'data-act="name"' && bad "menu" "Change name still in the menu" || ok "no 'Change name' in the account menu"

echo "Step 5 of 9: auto photos (upload > Google > GitHub > Gravatar > initials) + the Remove photo switch"
pic() { py /api/people/$1 "d['person']['avatar']"; }
r=$(pic $NEW); [ "$r" = "None" ] && ok "nothing set: no photo (initials)" || bad "none" "$r"
sqlx "UPDATE users SET avatar_url = 'https://avatars.githubusercontent.com/u/42?v=4' WHERE id = $NEW"
r=$(pic $NEW); [ "$r" = "https://avatars.githubusercontent.com/u/42?v=4" ] && ok "GitHub avatar shows" || bad "github" "$r"
sqlx "UPDATE users SET google_pic = 'https://lh3.googleusercontent.com/a/abc=s96-c' WHERE id = $NEW"
r=$(pic $NEW); [ "$r" = "https://lh3.googleusercontent.com/a/abc=s256-c" ] && ok "Google photo beats GitHub (asked at 256 px)" || bad "google" "$r"
sqlx "UPDATE users SET google_pic = 'https://evil.example/x.png' WHERE id = $NEW"
r=$(pic $NEW); [ "$r" = "https://avatars.githubusercontent.com/u/42?v=4" ] && ok "a non-Google photo address is ignored" || bad "evil google" "$r"
sqlx "UPDATE users SET google_pic = 'https://lh3.googleusercontent.com/a/abc=s96-c' WHERE id = $NEW"
r=$(curl -s -b "$(jar rtnew)" -H "$O" -X POST "$B/api/me/photo" -F "file=@$FX/photo-exif.jpg;type=image/jpeg"); UP=$(jv "$r" "d['photo']")
r=$(pic $NEW); [ -n "$UP" ] && [ "$r" = "$UP" ] && ok "an upload beats everything" || bad "upload wins" "$r vs $UP"
r=$(me rtnew "(u['profile']['photo'] is not None, u['profile']['auto_photo']['from'])"); [ "$r" = "(True, 'Google')" ] && ok "/api/me tells the box which auto photo is behind the upload ($r)" || bad "me auto" "$r"
as rtnew POST /api/me/photo/remove '{}' >/dev/null
r=$(pic $NEW); [ "$r" = "https://lh3.googleusercontent.com/a/abc=s256-c" ] && ok "upload removed: back to Google" || bad "after remove" "$r"
# the user's own switch (Danny 12/19): Remove photo turns the auto photo off (initials), Use my <site> photo again undoes it
r=$(as rtnew POST /api/me/auto-photo '{"on":"no"}'); echo "$r" | grep -q 'on: true or false' && ok "auto-photo switch wants true/false" || bad "auto bad body" "$r"
r=$(as rtnew POST /api/me/auto-photo '{"on":false}'); [ "$(jv "$r" "(d['auto_off'], d['auto_photo'], d['auto_from'])")" = "(True, None, 'Google')" ] && ok "Remove photo: auto photo off, box still knows it's Google" || bad "auto off" "$r"
[ "$(sqlv "SELECT no_auto_photo AS v FROM users WHERE id = $NEW")" = 1 ] && ok "saved in users.no_auto_photo" || bad "auto off column" "$(sqlv "SELECT no_auto_photo AS v FROM users WHERE id = $NEW")"
r=$(pic $NEW); [ "$r" = "None" ] && ok "auto photo off: initials on the person page" || bad "auto off pic" "$r"
r=$(me rtnew "(u['profile']['auto_photo'], u['profile']['auto_off'], u['profile']['auto_from'])"); [ "$r" = "(None, True, 'Google')" ] && ok "/api/me: off, with the site for the undo button ($r)" || bad "me auto off" "$r"
r=$(get /people/nova); echo "$r" | grep -q 'googleusercontent' && bad "auto off leak" "Google photo still on the person page or share tags" || ok "share tags + page: no Google photo"
r=$(py /api/people "[p.get('avatar') for p in d['people'] if p['id']==$NEW]"); [ "$r" = "[None]" ] || [ "$r" = "[]" ] && ok "People list: no photo ($r)" || bad "people auto off" "$r"
# a claimed app's GitHub builder picture stays off too (Built by box, People, person page)
OLDC=$(sqlv "SELECT IFNULL(claimed_by,'NULL') AS v FROM apps WHERE slug = '$S'"); OLDB=$(sqlv "SELECT IFNULL(builder_avatar,'') AS v FROM apps WHERE slug = '$S'")
sqlx "UPDATE apps SET claimed_by = $NEW, builder_avatar = 'https://avatars.githubusercontent.com/u/77?v=4' WHERE slug = '$S'"
r=$(py /api/apps/$S "(d['app']['builder']['avatar'], d['app']['builder_profile']['photo'])"); [ "$r" = "(None, None)" ] && ok "Built by: no GitHub picture when they turned photos off" || bad "built by auto off" "$r"
r=$(pic $NEW); [ "$r" = "None" ] && ok "person page doesn't fall back to the app's GitHub picture" || bad "builder fallback" "$r"
r=$(py /api/people "[p.get('avatar') for p in d['people'] if p['id']==$NEW]"); [ "$r" = "[None]" ] && ok "People list doesn't fall back to it either" || bad "people builder fallback" "$r"
# uploading still works while off; removing the upload goes back to initials
r=$(curl -s -b "$(jar rtnew)" -H "$O" -X POST "$B/api/me/photo" -F "file=@$FX/photo-exif.jpg;type=image/jpeg"); UP=$(jv "$r" "d['photo']")
r=$(pic $NEW); [ -n "$UP" ] && [ "$r" = "$UP" ] && ok "upload still shows with auto photos off" || bad "upload while off" "$r vs $UP"
as rtnew POST /api/me/photo/remove '{}' >/dev/null
r=$(pic $NEW); [ "$r" = "None" ] && ok "upload removed while off: initials" || bad "remove while off" "$r"
r=$(as rtnew POST /api/me/auto-photo '{"on":true}'); [ "$(jv "$r" "(d['auto_off'], d['auto_photo']['from'])")" = "(False, 'Google')" ] && ok "Use my Google photo again" || bad "auto on" "$r"
r=$(pic $NEW); [ "$r" = "https://lh3.googleusercontent.com/a/abc=s256-c" ] && ok "Google photo back everywhere" || bad "auto on pic" "$r"
r=$(py /api/apps/$S "d['app']['builder']['avatar']"); [ "$r" = "https://avatars.githubusercontent.com/u/77?v=4" ] && ok "Built by GitHub picture back too" || bad "built by on" "$r"
sqlx "UPDATE apps SET claimed_by = $OLDC, builder_avatar = $([ -n "$OLDB" ] && echo "'$OLDB'" || echo NULL) WHERE slug = '$S'"
# Gravatar: copied in at sign-in (after the reply), only with d=404 and r=g, then not asked again for 30 days
gravon rtgrav@example.com
signin rtgrav 'Grav Tester'; GV=$(uid rtgrav)
waitfor "SELECT gravatar AS v FROM users WHERE id = $GV AND gravatar IS NOT NULL" && ok "Gravatar found at sign-in" || bad "gravatar" "not set"
G=$(sqlv "SELECT gravatar AS v FROM users WHERE id = $GV")
echo "$G" | grep -qE '^/img/gv[a-f0-9]{24}\.png$' && ok "Gravatar copied to our storage ($G)" || bad "gravatar path" "$G"
r=$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "$B$G"); [ "$r" = "200 image/png" ] && ok "our copy serves" || bad "copy serves" "$r"
sqlx "INSERT INTO revisions (app_id, user_id, summary, fields, data, created_at) SELECT id, $GV, 'test edit', '[\"about\"]', '{}', CAST(strftime('%s','now') AS INTEGER) FROM apps WHERE slug = '$S'"
r=$(pic $GV); [ "$r" = "$G" ] && ok "Gravatar shows when there's nothing else" || bad "gravatar shows" "$r"
r=$(get /people/Grav-Tester); echo "$r" | grep -qi 'gravatar\.com' && bad "hash leak" "gravatar.com on the page" || ok "the page never links Gravatar (no email hash)"
echo "$r" | grep -q "og:image\" content=\"$B$G\"" && ok "share tags use the photo" || bad "og photo" "$(echo "$r" | grep -o 'og:image" content="[^"]*')"
h1=$(hits rtgrav@example.com); signin rtgrav; sleep 1; h2=$(hits rtgrav@example.com)
[ "$h1" = "$h2" ] && ok "signing in again doesn't ask Gravatar again ($h1 asks)" || bad "recheck" "$h1 -> $h2"
signin rtnograv 'No Grav'; NG=$(uid rtnograv)
waitfor "SELECT gravatar_at AS v FROM users WHERE id = $NG AND gravatar_at IS NOT NULL" && [ -z "$(sqlv "SELECT gravatar AS v FROM users WHERE id = $NG AND gravatar IS NOT NULL")" ] && ok "no Gravatar = nothing saved (d=404 honoured: no default picture)" || bad "no gravatar" "$(sqlv "SELECT gravatar AS v FROM users WHERE id = $NG")"
# 30 days later the cron checks again: gone at Gravatar = gone here (file too)
gravoff rtgrav@example.com
sqlx "UPDATE users SET gravatar_at = gravatar_at - 31*86400 WHERE id = $GV"
curl -s -o /dev/null "$B/__scheduled?cron=17+16+*+*+*"
for i in $(seq 1 30); do [ -z "$(sqlv "SELECT gravatar AS v FROM users WHERE id = $GV AND gravatar IS NOT NULL")" ] && break; sleep 0.3; done
[ -z "$(sqlv "SELECT gravatar AS v FROM users WHERE id = $GV AND gravatar IS NOT NULL")" ] && ok "cron re-check: Gravatar removed there = removed here" || bad "cron recheck" "still set"
[ "$(code $G)" = 404 ] && ok "our old copy is deleted" || bad "old copy" "$(code $G)"
# moderators: clearing works on an auto photo too, and the lock hides auto photos
r=$(as boss POST /api/admin/user "{\"id\":$NEW,\"action\":\"clear_photo\"}"); echo "$r" | grep -q '"ok":true' && ok "mod clears an auto photo (Google)" || bad "clear auto" "$r"
r=$(pic $NEW); [ "$r" = "None" ] && ok "locked: no auto photo, initials only" || bad "locked auto" "$r"
r=$(me rtnew "(u['photo_locked'], u['profile']['auto_photo'])"); [ "$r" = "(True, None)" ] && ok "their box says locked, no auto photo" || bad "me locked" "$r"
r=$(as boss GET "/api/admin/users?q=nova" | python3 -c "import json,sys;u=[x for x in json.load(sys.stdin)['users'] if x['id']==$NEW][0];print(u['username'],u['auto_photo']['from'],u['photo_locked'])"); [ "$r" = "nova Google True" ] && ok "back end: username search + the hidden auto photo ($r)" || bad "admin" "$r"
r=$(as boss POST /api/admin/user "{\"id\":$NEW,\"action\":\"clear_photo\"}"); echo "$r" | grep -q 'No photo to clear' && ok "nothing left to clear: 409" || bad "clear twice" "$r"
as boss POST /api/admin/user "{\"id\":$NEW,\"action\":\"allow_photo\"}" >/dev/null
r=$(pic $NEW); [ "$r" = "https://lh3.googleusercontent.com/a/abc=s256-c" ] && ok "allowed again: Google photo back" || bad "allow" "$r"

echo "Step 6 of 9: Google sign-in"
r=$(get /api/me); echo "$r" | grep -q '"google":true' && ok "keys set: Google button on" || bad "google flag" "$r"
: > "$(jar gnew)"
L=$(curl -s -c "$(jar gnew)" -o /dev/null -w '%{redirect_url}' "$B/api/auth/google?next=/submit")
python3 - "$L" "$B" <<'PY' && ok "start: Google URL with client id, redirect, S256 PKCE, state, nonce, openid email profile" || bad "start url" "$L"
import sys,urllib.parse as u
p=u.urlparse(sys.argv[1]);q=dict(u.parse_qsl(p.query))
assert p.scheme=='https' and p.netloc=='accounts.google.com' and p.path=='/o/oauth2/v2/auth'
assert q['client_id']=='test-client.apps.googleusercontent.com' and q['redirect_uri']==sys.argv[2]+'/api/auth/google/callback/'
assert q['response_type']=='code' and q['scope']=='openid email profile' and q['code_challenge_method']=='S256'
assert len(q['state'])>=32 and len(q['nonce'])>=32 and len(q['code_challenge'])==43
PY
grep -q 'as_gst' "$(jar gnew)" && ok "state cookie set" || bad "cookie" "no as_gst"
r=$(gsign gnew '{"sub":"g-100","email":"GNew@Example.com","email_verified":true,"picture":"https://lh3.googleusercontent.com/a/new=s96-c"}')
[ "${r%% *}" = 303 ] && ! echo "$r" | grep -q signin= && ok "new Google account signs in ($r)" || bad "google new" "$r"
r=$(me gnew "(u['has_google'],u['has_email'],u['needs_name'],u['profile']['auto_photo']['from'])"); [ "$r" = "(True, True, True, 'Google')" ] && ok "new account: Google linked, email kept (lower case), asked for a username, Google photo ($r)" || bad "google me" "$r"
[ "$(sqlv "SELECT email AS v FROM users WHERE google_sub = 'g-100'")" = "gnew@example.com" ] && ok "email stored in lower case" || bad "email" "?"
r=$(gsign gnew '{"sub":"g-100","email":"gnew@example.com","email_verified":true}'); [ "$(sqlv "SELECT COUNT(*) AS v FROM users WHERE google_sub = 'g-100'")" = 1 ] && ok "signing in again = same account" || bad "again" "$r"
# the same verified email as an existing email account: linked, not a second account
r=$(: > "$(jar gana)"; gsign gana '{"sub":"g-200","email":"rtana@example.com","email_verified":true}')
[ "$(sqlv "SELECT id AS v FROM users WHERE google_sub = 'g-200'")" = "$ANA" ] && ok "same verified email -> linked to Ana's account ($r)" || bad "link by email" "$(sqlv "SELECT id AS v FROM users WHERE google_sub = 'g-200'")"
r=$(me gana "(u['id'],u['username'],u['has_google'])"); [ "$r" = "($ANA, 'Ana-Ruiz', True)" ] && ok "signed in as Ana: votes, edits, name all hers" || bad "ana via google" "$r"
# unverified email: refused, nothing made
r=$(: > "$(jar gun)"; gsign gun '{"sub":"g-300","email":"rtben@example.com","email_verified":false}'); echo "$r" | grep -q 'signin=unverified' && ok "unverified email refused" || bad "unverified" "$r"
[ -z "$(sqlv "SELECT id AS v FROM users WHERE google_sub = 'g-300'")" ] && [ -z "$(sqlv "SELECT google_sub AS v FROM users WHERE id = $BEN AND google_sub IS NOT NULL")" ] && ok "  ...and not linked to Ben's account" || bad "unverified link" "linked"
r=$(: > "$(jar gun2)"; gsign gun2 '{"sub":"g-301","email":"x@example.com","email_verified":"true"}'); echo "$r" | grep -q 'signin=unverified' && ok "email_verified must be true (not the text \"true\")" || bad "verified string" "$r"
# tampering: every check must hold
r=$(: > "$(jar gt)"; gsign gt '{"sub":"g-400","email":"t1@example.com","email_verified":true,"nonce":"wrong"}'); echo "$r" | grep -q 'signin=failed' && ok "wrong nonce refused" || bad "nonce" "$r"
r=$(gsign gt '{"sub":"g-400","email":"t1@example.com","email_verified":true,"aud":"someone-else"}'); echo "$r" | grep -q 'signin=failed' && ok "wrong audience refused" || bad "aud" "$r"
r=$(gsign gt '{"sub":"g-400","email":"t1@example.com","email_verified":true,"iss":"https://evil.example"}'); echo "$r" | grep -q 'signin=failed' && ok "wrong issuer refused" || bad "iss" "$r"
r=$(gsign gt '{"sub":"g-400","email":"t1@example.com","email_verified":true,"exp":1000}'); echo "$r" | grep -q 'signin=failed' && ok "expired token refused" || bad "exp" "$r"
r=$(gsign gt '{"sub":"g-400","email":"t1@example.com","email_verified":true,"challenge":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}'); echo "$r" | grep -q 'signin=failed' && ok "PKCE mismatch (Google says no) refused" || bad "pkce" "$r"
r=$(gsign gt '{"sub":"g-400","email":"t1@example.com","email_verified":true}' wrongstate); echo "$r" | grep -q 'signin=failed' && ok "state not matching the cookie refused" || bad "state" "$r"
[ -z "$(sqlv "SELECT id AS v FROM users WHERE google_sub = 'g-400'")" ] && ok "  ...and none of those made an account" || bad "tamper made account" "g-400 exists"
read -r s n c <<< "$(gstart gt)"; cl=$(gcode "{\"sub\":\"g-401\",\"email\":\"t2@example.com\",\"email_verified\":true,\"nonce\":\"$n\",\"challenge\":\"$c\"}")
r=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$B/api/auth/google/callback?state=$s&code=$cl"); echo "$r" | grep -q 'signin=failed' && ok "no state cookie (another browser) refused" || bad "no cookie" "$r"
r=$(curl -s -b "$(jar gt)" -o /dev/null -w '%{http_code} %{redirect_url}' "$B/api/auth/google/callback?state=$s&code=$cl"); echo "$r" | grep -q 'signin=' && bad "valid" "$r" || ok "same state from the right browser: signs in"
r=$(curl -s -b "$(jar gt)" -o /dev/null -w '%{http_code} %{redirect_url}' "$B/api/auth/google/callback?state=$s&code=$cl"); echo "$r" | grep -q 'signin=failed' && ok "a state works once only (replay refused)" || bad "replay" "$r"
# a GitHub state can't finish a Google sign-in
sqlx "INSERT INTO oauth_states (state, next, expires_at) VALUES ('ghstate00000000000000000000000000', '/', CAST(strftime('%s','now') AS INTEGER) + 600)"
r=$(curl -s -b "as_gst=ghstate00000000000000000000000000" -o /dev/null -w '%{redirect_url}' "$B/api/auth/google/callback?state=ghstate00000000000000000000000000&code=$cl"); echo "$r" | grep -q 'signin=failed' && ok "a GitHub sign-in state can't be used for Google" || bad "cross state" "$r"
r=$(curl -s -o /dev/null -w '%{redirect_url}' "$B/api/auth/google?next=https://evil.example/x"); echo "$r" | python3 -c "import sys,urllib.parse as u;q=dict(u.parse_qsl(u.urlparse(sys.stdin.read()).query));print(q['state'])" > /tmp/djas-r2-st
[ "$(sqlv "SELECT next AS v FROM oauth_states WHERE state = '$(cat /tmp/djas-r2-st)'")" = "/" ] && ok "an outside 'next' address becomes /" || bad "next" "?"
rm -f /tmp/djas-r2-st
# Connect Google while signed in (Ben, by email) with a Google account under another email
r=$(gsign rtben '{"sub":"g-500","email":"ben.other@example.com","email_verified":true}')
[ "$(sqlv "SELECT id AS v FROM users WHERE google_sub = 'g-500'")" = "$BEN" ] && ok "Connect Google: added to the signed-in account" || bad "connect" "$r"
[ "$(sqlv "SELECT email AS v FROM users WHERE id = $BEN")" = "rtben@example.com" ] && ok "  ...their email stays as it was" || bad "connect email" "$(sqlv "SELECT email AS v FROM users WHERE id = $BEN")"
r=$(me rtben "(u['has_email'],u['has_google'])"); [ "$r" = "(True, True)" ] && ok "  ...menu shows both ways in" || bad "ways" "$r"
r=$(code /api/auth/google/callback); [ "$r" = 303 ] && ok "callback with nothing = back home, no crash" || bad "empty cb" "$r"

echo "Step 7 of 9: GitHub sign-ups get the login as username"
# (the GitHub OAuth calls aren't faked: the account rows are made the way githubCallback makes them)
sqlx "INSERT INTO users (github_id, github_login, avatar_url, created_at) VALUES (777, 'OctoDJ', 'https://avatars.githubusercontent.com/u/777?v=4', CAST(strftime('%s','now') AS INTEGER) - 40*86400)"
OCT=$(sqlv "SELECT id AS v FROM users WHERE github_id = 777")
sqlx "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('$(printf %s octo-session-token-0001 | shasum -a 256 | cut -d' ' -f1)', $OCT, CAST(strftime('%s','now') AS INTEGER) + 3600)"
printf '127.0.0.1\tFALSE\t/\tFALSE\t0\tas_s\tocto-session-token-0001\n' > "$(jar octo)"
r=$(me octo "(u['username'],u['name'],u['needs_name'])"); [ "$r" = "('OctoDJ', 'OctoDJ', False)" ] && ok "an old account without a username gets one on its next visit ($r)" || bad "lazy username" "$r"

echo "Step 8 of 9: merge two accounts (Danny's case: GitHub account into the email account)"
signin rtmone 'Merge One'; M1=$(uid rtmone)
signin rtmtwo; M2=$(uid rtmtwo)
sqlx "UPDATE users SET email = NULL, github_id = 4242, github_login = 'mergetwo', avatar_url = 'https://avatars.githubusercontent.com/u/4242?v=4', name = 'Danny', username = 'mergetwo', created_at = created_at - 60*86400 WHERE id = $M2"
sqlx "INSERT INTO apps (slug, name, tagline, source, category, shared_by, claimed_by, created_at, updated_at) VALUES ('merge-app', 'Merge App', 'x', 'website', 'Other', $M2, $M2, 1, 1)"
MA=$(sqlv "SELECT id AS v FROM apps WHERE slug = 'merge-app'"); SA=$(sqlv "SELECT id AS v FROM apps WHERE slug = '$S'")
sqlx "INSERT INTO votes (app_id, user_id, created_at) VALUES ($SA, $M1, 1), ($SA, $M2, 2), ($MA, $M2, 3)"
sqlx "UPDATE apps SET votes = (SELECT COUNT(*) FROM votes WHERE app_id = apps.id)"
sqlx "INSERT INTO comments (app_id, user_id, body, created_at) VALUES ($SA, $M2, 'from the github account', 5)"
sqlx "INSERT INTO revisions (app_id, user_id, summary, fields, data, created_at) VALUES ($SA, $M2, 'edit by two', '[\"about\"]', '{}', 6)"
sqlx "INSERT INTO reports (target_type, target_id, user_id, reason, created_at) VALUES ('app', $SA, $M1, 'spam', 7), ('app', $SA, $M2, 'spam', 8)"
before=$(sqlv "SELECT (SELECT COUNT(*) FROM revisions) || '/' || (SELECT COUNT(*) FROM comments) AS v")
MERGE=$(mktemp); sed -e "s/FROM_ID/$M2/g" -e "s/TO_ID/$M1/g" "$ROOT/seed/merge-users.sql" > "$MERGE"
r=$(sqlfile "$MERGE"); echo "$r" | grep -q '"ok":true' && ok "merge SQL runs" || bad "merge run" "$r"
r=$(sqlv "SELECT github_id || '|' || github_login || '|' || email || '|' || username || '|' || name AS v FROM users WHERE id = $M1")
[ "$r" = "4242|mergetwo|rtmone@example.com|Merge-One|Merge One" ] && ok "kept account has both ways in, its own username + name ($r)" || bad "merged row" "$r"
r=$(sqlv "SELECT COALESCE(merged_into,'') || '|' || IFNULL(github_id,'') || IFNULL(email,'') || IFNULL(username,'') AS v FROM users WHERE id = $M2"); [ "$r" = "$M1|" ] && ok "old account: points to the kept one, no logins left" || bad "old row" "$r"
r=$(sqlv "SELECT (SELECT COUNT(*) FROM votes WHERE app_id = $SA AND user_id = $M1) || '/' || (SELECT votes FROM apps WHERE id = $SA) || '/' || (SELECT COUNT(*) FROM votes WHERE app_id = $MA AND user_id = $M1) || '/' || (SELECT COUNT(*) FROM votes WHERE user_id = $M2) AS v")
[ "$r" = "1/1/1/0" ] && ok "votes: one per app, counts fixed (both voted = 1 vote) ($r)" || bad "votes" "$r"
r=$(sqlv "SELECT (SELECT user_id FROM comments WHERE body = 'from the github account') || '/' || (SELECT user_id FROM revisions WHERE summary = 'edit by two') || '/' || (SELECT claimed_by FROM apps WHERE id = $MA) || '/' || (SELECT shared_by FROM apps WHERE id = $MA) AS v")
[ "$r" = "$M1/$M1/$M1/$M1" ] && ok "comments, wiki edits, claims, pages started: all moved" || bad "moved" "$r"
[ "$(sqlv "SELECT (SELECT COUNT(*) FROM revisions) || '/' || (SELECT COUNT(*) FROM comments) AS v")" = "$before" ] && ok "nothing lost (same number of edits and comments)" || bad "counts" "changed"
[ "$(sqlv "SELECT COUNT(*) AS v FROM reports WHERE target_id = $SA AND target_type = 'app'")" = 1 ] && ok "reports: one per person" || bad "reports" "?"
[ "$(sqlv "SELECT COUNT(*) AS v FROM sessions WHERE user_id = $M2")" = 0 ] && ok "old account signed out" || bad "sessions" "left"
r=$(as rtmtwo GET /api/me | python3 -c "import json,sys;print(json.load(sys.stdin)['user'])"); [ "$r" = "None" ] && ok "  ...its old cookie no longer works" || bad "old cookie" "$r"
r=$(loc /people/$M2); [ "$r" = "301 $B/people/Merge-One" ] && ok "old account's /people/<id> 301 -> the kept account" || bad "merged id" "$r"
r=$(loc /people/mergetwo); [ "$r" = "301 $B/people/Merge-One" ] && ok "old account's username 301 -> the kept account" || bad "merged name" "$r"
r=$(pic $M1); [ "$r" = "https://avatars.githubusercontent.com/u/4242?v=4" ] && ok "kept account now shows the GitHub avatar" || bad "merged pic" "$r"
r=$(py /api/apps/merge-app "d['app']['builder_profile']['name'], d['app']['builder_profile']['username'], d['app']['builder_profile']['photo']"); [ "$r" = "Merge One Merge-One https://avatars.githubusercontent.com/u/4242?v=4" ] && ok "Built by box: name, username, photo ($r)" || bad "built by" "$r"
snap=$(sqlv "SELECT group_concat(id || ':' || IFNULL(github_id,'') || ':' || IFNULL(username,'') || ':' || IFNULL(merged_into,''), ',') AS v FROM users WHERE id IN ($M1, $M2)")
sqlfile "$MERGE" >/dev/null; rm -f "$MERGE"
[ "$(sqlv "SELECT group_concat(id || ':' || IFNULL(github_id,'') || ':' || IFNULL(username,'') || ':' || IFNULL(merged_into,''), ',') AS v FROM users WHERE id IN ($M1, $M2)")" = "$snap" ] && ok "running the merge twice changes nothing" || bad "merge twice" "changed"
r=$(as boss POST /api/admin/user "{\"id\":$M2,\"action\":\"ban\"}"); echo "$r" | grep -q 'merged' && ok "back end can't act on a merged account" || bad "admin merged" "$r"
r=$(as boss GET "/api/admin/users?q=" | python3 -c "import json,sys;print([u['id'] for u in json.load(sys.stdin)['users'] if u['id']==$M2])"); [ "$r" = "[]" ] && ok "merged account not in the back end list" || bad "admin list merged" "$r"

echo "Step 9 of 9: the username backfill for existing accounts"
sqlx "INSERT INTO users (email, name, created_at) VALUES ('bf1@example.com', 'Old Timer', 1), ('bf2@example.com', 'Old Timer', 2), ('bf3@example.com', NULL, 3), ('bf4@example.com', 'admin', 4), ('bf5@example.com', 'X', 5), ('bf6@example.com', '1234', 6)"
sqlx "INSERT INTO users (github_id, github_login, name, created_at) VALUES (9001, 'samey', 'samey', 7), (9002, 'nova', 'Someone Else', 8)"
BFQ="SELECT u.id, u.name, u.github_login, u.username, u.role, u.merged_into, (SELECT group_concat(o.username) FROM old_usernames o WHERE o.user_id = u.id) AS old_usernames FROM users u"
BFS=$(mktemp); sqlq "$BFQ" | node "$ROOT/scripts/backfill-usernames.mjs" > "$BFS" 2>/tmp/djas-r2-bf.err
r=$(sqlfile "$BFS"); rm -f "$BFS"; echo "$r" | grep -q '"ok":true' && ok "backfill SQL runs ($(cat /tmp/djas-r2-bf.err))" || bad "backfill run" "$r"
bf() { sqlv "SELECT IFNULL(username, '-') || '|' || IFNULL(name, '-') AS v FROM users WHERE $1"; }
[ "$(bf "email = 'bf1@example.com'")" = "Old-Timer|Old Timer" ] && ok "name -> username (Old-Timer)" || bad "bf1" "$(bf "email = 'bf1@example.com'")"
[ "$(bf "email = 'bf2@example.com'")" = "Old-Timer-2|Old Timer" ] && ok "same name -> next free (Old-Timer-2)" || bad "bf2" "$(bf "email = 'bf2@example.com'")"
[ "$(bf "email = 'bf3@example.com'")" = "-|-" ] && ok "no name: no username (asked on their next action)" || bad "bf3" "$(bf "email = 'bf3@example.com'")"
[ "$(bf "email = 'bf4@example.com'")" = "admin-dj|admin" ] && ok "reserved name -> admin-dj" || bad "bf4" "$(bf "email = 'bf4@example.com'")"
[ "$(bf "email = 'bf5@example.com'")" = "dj-X|X" ] && ok "too short -> dj-X" || bad "bf5" "$(bf "email = 'bf5@example.com'")"
[ "$(bf "email = 'bf6@example.com'")" = "dj-1234|1234" ] && ok "only numbers -> dj-1234" || bad "bf6" "$(bf "email = 'bf6@example.com'")"
[ "$(bf "github_id = 9001")" = "samey|-" ] && ok "GitHub login -> username; a name that was just the login is cleared" || bad "samey" "$(bf "github_id = 9001")"
[ "$(bf "github_id = 9002")" = "nova-2|Someone Else" ] && ok "a taken username (nova, any case) -> nova-2" || bad "nova clash" "$(bf "github_id = 9002")"
[ "$(sqlv "SELECT IFNULL(username, '-') AS v FROM users WHERE id = $M2")" = "-" ] && ok "merged accounts are skipped" || bad "merged bf" "?"
OUT2=$(sqlq "$BFQ" | node "$ROOT/scripts/backfill-usernames.mjs" 2>/dev/null | grep -c 'SET username')
[ "$OUT2" = 0 ] && ok "running the backfill again: nothing to do" || bad "bf twice" "$OUT2 updates"
rm -f /tmp/djas-r2-bf.err

echo; echo "round2: $P passed, $F failed"
[ $F = 0 ]
