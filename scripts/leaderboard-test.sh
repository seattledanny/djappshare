#!/bin/bash
# Leaderboard + People test (12/18). Against a LOCAL server started with DEV_LINKS=1 (email links shown) and the LOCAL DB only.
# Run it with the others, on its own fresh database: scripts/test-all.sh
# Usage: DEV_SQL_KEY=... scripts/leaderboard-test.sh [base]
B="${1:-http://localhost:8787}"; O="Origin: $B"; P=0; F=0
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ok() { echo "PASS $1"; P=$((P+1)); }; bad() { echo "FAIL $1: $2"; F=$((F+1)); }
jar() { echo "/tmp/djas-lb-$1.jar"; }
# LOCAL test hook only (/api/dev/sql: needs DEV_SQL_KEY, DEV_LINKS=1 and a local SITE_URL; scripts/test-all.sh sets them)
sqlq() { curl -s -H "$O" -H 'content-type: application/json' -H "x-dev-sql: ${DEV_SQL_KEY:-}" -X POST "$B/api/dev/sql" -d "$(python3 -c 'import json,sys;print(json.dumps({"sql":sys.argv[1]}))' "$1")"; }
sqlx() { local r; r=$(sqlq "$1"); echo "$r" | grep -q '"ok":true' || echo "  (test setup SQL failed: $r)" >&2; }
sqlv() { sqlq "$1" | python3 -c "import json,sys;print(json.load(sys.stdin)['results'][0][0]['v'])"; }
# person pages live at /people/<username> since 12/19 (/people/<id> 301s there)
purl() { sqlv "SELECT '/people/' || COALESCE(username, id) AS v FROM users WHERE id = $1"; }
tip() { local c; c=$(printf %s "$1" | cksum | cut -d' ' -f1); echo "10.$((c % 250)).$((c / 250 % 250)).$((c / 62500 % 250))"; }   # own address per test user (sign-in limit)
signin() { local J; J=$(jar $1)
  # re-runs: keep a still-good session (sign-in links are rate-limited per email)
  [ -s $J ] && curl -s -b $J "$B/api/me" | grep -q '"user":{' && return
  : > $J
  local L; L=$(curl -s -c $J -H "$O" -H 'content-type: application/json' -H "cf-connecting-ip: $(tip $1)" -X POST "$B/api/auth/email" -d "{\"email\":\"$1@example.com\"}" | python3 -c "import json,sys;print(json.load(sys.stdin).get('dev',''))")
  curl -s -b $J -c $J -H "$O" -o /dev/null -X POST "$B/api/auth/verify" -d "t=${L##*t=}"
  curl -s -b $J -c $J -H "$O" -H 'content-type: application/json' -X POST "$B/api/me/name" -d "{\"name\":\"$2\"}" >/dev/null; }
as() { local J; J=$(jar $1); if [ -n "${4:-}" ]; then curl -s -b $J -H "$O" -H 'content-type: application/json' -X $2 "$B$3" -d "$4"; else curl -s -b $J -H "$O" -X $2 "$B$3"; fi; }
rev() { curl -s "$B/api/apps/$1/history" | python3 -c "import json,sys;print(json.load(sys.stdin)['revisions'][0]['id'])"; }
uid() { sqlv "SELECT id AS v FROM users WHERE email = '$1@example.com'"; }
get() { curl -s "$B$1"; }
# py <url> <python expression on d>
py() { get "$1" | python3 -c "import json,sys;d=json.load(sys.stdin);print($2)"; }

echo "Step 1 of 7: people + clean start"
sqlx "DELETE FROM login_tokens WHERE email GLOB 'lb*@example.com'"   # local only: lets re-runs sign in again
for u in lbana:'Ana Ruiz' lbben:'Ben Park' lbcat:'Cat Moss' lbdan:'Dan Vale' lbeve:'DJ Eve'; do signin "${u%%:*}" "${u#*:}"; done
sqlx "UPDATE users SET created_at = created_at - 30*86400, banned_at = NULL WHERE email GLOB 'lb*@example.com'"
sqlx "DELETE FROM votes WHERE user_id IN (SELECT id FROM users WHERE email GLOB 'lb*@example.com')"
sqlx "UPDATE apps SET votes = (SELECT COUNT(*) FROM votes v WHERE v.app_id = apps.id), hidden = 0"
sqlx "DELETE FROM clicks"
# re-runs: drop this test's own earlier edits and walkthroughs (local DB only)
sqlx "DELETE FROM revisions WHERE user_id IN (SELECT id FROM users WHERE email GLOB 'lb*@example.com'); DELETE FROM videos WHERE url LIKE 'https://youtu.be/lbtest%'"
ANA=$(uid lbana); BEN=$(uid lbben); CAT=$(uid lbcat); DAN=$(uid lbdan); EVE=$(uid lbeve)
[ -n "$EVE" ] && ok "5 test people signed in" || { bad "sign-in" "no ids"; exit 1; }

echo "Step 2 of 7: Top apps, periods and ties"
for p in "lbana cratescrape" "lbben cratescrape" "lbcat cratescrape" "lbana dictat8" "lbben dictat8" "lbcat sw1tcher" "lbeve sw1tcher" "lbdan music-guide" "lbana mf3d-fx-lab"; do set -- $p; as $1 POST /api/apps/$2/vote '{}' >/dev/null; done
# one CrateScrape vote is 10 days old (month, not week); the FX Lab vote is 40 days old (all time only)
sqlx "UPDATE votes SET created_at = strftime('%s','now') - 10*86400 WHERE user_id = $CAT AND app_id = (SELECT id FROM apps WHERE slug='cratescrape')"
sqlx "UPDATE votes SET created_at = strftime('%s','now') - 40*86400 WHERE user_id = $ANA AND app_id = (SELECT id FROM apps WHERE slug='mf3d-fx-lab')"
r=$(py "/api/leaderboard/apps?period=week" "[(a['slug'],a['score'],a['rank']) for a in d['rows']][:4]")
echo "$r" | grep -q "('cratescrape', 2, 1), ('dictat8', 2, 1), ('sw1tcher', 2, 1)" && ok "week: ties share rank 1, A–Z ($r)" || bad "week ties" "$r"
r=$(py "/api/leaderboard/apps?period=month" "[(a['slug'],a['score'],a['rank']) for a in d['rows']][:3]")
echo "$r" | grep -q "('cratescrape', 3, 1), ('dictat8', 2, 2), ('sw1tcher', 2, 2)" && ok "month: 10-day-old vote counts, ranks 1, 2, 2 ($r)" || bad "month" "$r"
r=$(py "/api/leaderboard/apps?period=month" "'mf3d-fx-lab' in [a['slug'] for a in d['rows']]"); [ "$r" = False ] && ok "40-day-old vote left out of This month" || bad "month window" "$r"
r=$(py "/api/leaderboard/apps?period=all" "{a['slug']:a['rank'] for a in d['rows']}.get('mf3d-fx-lab')"); [ "$r" != None ] && ok "40-day-old vote in All time (rank $r)" || bad "all time" "$r"
r=$(py "/api/leaderboard/apps?period=week" "[a['rank'] for a in d['rows']]"); echo "$r" | grep -q "^\[1, 1, 1, 4" && ok "next rank after a 3-way tie is 4 ($r)" || bad "rank after tie" "$r"
r=$(py "/api/leaderboard/apps?period=month" "[a.get('status') for a in d['rows']]"); echo "$r" | grep -q "beta" && ok "app rows carry status for the BETA badge" || bad "status" "$r"
N=$(py "/api/leaderboard/apps?period=all" "min(5, d['total'])")
r=$(py "/api/leaderboard?period=all" "(len(d['apps']), len(d['builders'])<=5, len(d['contributors'])<=5)"); [ "$r" = "($N, True, True)" ] && ok "dashboard: top 5 per board ($r)" || bad "top 5" "$r"

echo "Step 3 of 7: hidden apps and clicks"
sqlx "UPDATE apps SET hidden = 1 WHERE slug = 'music-guide'"
r=$(py "/api/leaderboard/apps?period=all" "'music-guide' in [a['slug'] for a in d['rows']]"); [ "$r" = False ] && ok "hidden app left out of Top apps" || bad "hidden app" "$r"
r=$(py "/api/people" "[p['built'] for p in d['people'] if p['id']==1][0]"); echo "$r" | grep -q "Music Guide" && bad "hidden app in People" "$r" || ok "hidden app left out of People"
sqlx "UPDATE apps SET hidden = 0 WHERE slug = 'music-guide'"
T=$(( $(date +%s) / 86400 ))
sqlx "INSERT INTO clicks (app_id, day, kind, n) SELECT id, $T, 'out', 7 FROM apps WHERE slug='sw1tcher'; INSERT INTO clicks (app_id, day, kind, n) SELECT id, $T, 'support', 50 FROM apps WHERE slug='dictat8'; INSERT INTO clicks (app_id, day, kind, n) SELECT id, $((T-20)), 'out', 4 FROM apps WHERE slug='dictat8'"
r=$(py "/api/leaderboard/apps?period=week&by=clicks" "[(a['slug'],a['score']) for a in d['rows']]"); [ "$r" = "[('sw1tcher', 7)]" ] && ok "clicks: out only, support left out, week window ($r)" || bad "clicks week" "$r"
r=$(py "/api/leaderboard/apps?period=month&by=clicks" "[(a['slug'],a['score']) for a in d['rows']]"); [ "$r" = "[('sw1tcher', 7), ('dictat8', 4)]" ] && ok "clicks: month ($r)" || bad "clicks month" "$r"

echo "Step 4 of 7: Top builders"
sqlx "UPDATE apps SET claimed_by = $EVE WHERE slug = 'sw1tcher'"
r=$(py "/api/leaderboard/builders?period=week" "[(b['name'],b['votes'],b['clicks'],b['score'],b['apps']) for b in d['rows'] if b['id']==$EVE]"); [ "$r" = "[('DJ Eve', 2, 7, 9, ['Sw1tcher'])]" ] && ok "builder = votes + clicks on claimed apps ($r)" || bad "builders" "$r"
r=$(py "/api/leaderboard/builders?period=week" "[b['rank'] for b in d['rows'] if b['id']==$EVE][0]"); [ "$r" = 1 ] && ok "DJ Eve is #1 this week" || bad "builder rank" "$r"

echo "Step 5 of 7: Top contributors (reverted edits, self-reverts, walkthroughs, banned)"
as lbana PUT /api/apps/mf3d-fx-lab "{\"tagline\":\"Ana's better one-liner\",\"base_rev\":$(rev mf3d-fx-lab)}" >/dev/null
GOOD=$(rev mf3d-fx-lab)
as lbben PUT /api/apps/mf3d-fx-lab "{\"tagline\":\"Ben was here\",\"base_rev\":$(rev mf3d-fx-lab)}" >/dev/null
r=$(as lbcat POST /api/apps/mf3d-fx-lab/revert "{\"rev_id\":$GOOD,\"base_rev\":$(rev mf3d-fx-lab)}"); echo "$r" | grep -q '"ok":true' && ok "Cat restored the page (undoes Ben)" || bad "restore" "$r"
B0=$(rev dictat8)
as lbana PUT /api/apps/dictat8 "{\"tagline\":\"oops\",\"base_rev\":$B0}" >/dev/null
r=$(as lbana POST /api/apps/dictat8/revert "{\"rev_id\":$B0,\"base_rev\":$(rev dictat8)}"); echo "$r" | grep -q '"ok":true' && ok "Ana undid her own edit" || bad "self revert" "$r"
as lbdan PUT /api/apps/cratescrape "{\"tagline\":\"Dan's edit\",\"base_rev\":$(rev cratescrape)}" >/dev/null
sqlx "INSERT INTO videos (app_id, url, provider, title, added_by, pinned, hidden, created_at) SELECT id, 'https://youtu.be/lbtest1', 'YouTube', 'Walkthrough', $CAT, 0, 0, strftime('%s','now') FROM apps WHERE slug='dictat8'"
sqlx "INSERT INTO videos (app_id, url, provider, title, added_by, pinned, hidden, created_at) SELECT id, 'https://youtu.be/lbtest2', 'YouTube', 'Hidden one', $CAT, 0, 1, strftime('%s','now') FROM apps WHERE slug='dictat8'"
c() { py "/api/leaderboard/contributors?period=all" "[(x['added'],x['edits'],x['walks'],x['score']) for x in d['rows'] if x['id']==$1]"; }
r=$(c $ANA); [ "$r" = "[(0, 1, 0, 1)]" ] && ok "Ana: 1 edit (self-revert pair not counted) $r" || bad "ana" "$r"
r=$(c $BEN); [ "$r" = "[]" ] && ok "Ben: reverted edit not counted, not on the board" || bad "ben" "$r"
r=$(c $CAT); [ "$r" = "[(0, 1, 1, 2)]" ] && ok "Cat: restore counts + 1 walkthrough (hidden one left out) $r" || bad "cat" "$r"
r=$(c $DAN); [ "$r" = "[(0, 1, 0, 1)]" ] && ok "Dan counts before the ban" || bad "dan pre-ban" "$r"
sqlx "UPDATE users SET banned_at = strftime('%s','now'), banned_reason = 'test' WHERE id = $DAN"
r=$(c $DAN); [ "$r" = "[]" ] && ok "banned user left out of Top contributors" || bad "banned board" "$r"
r=$(py "/api/people" "$DAN in [p['id'] for p in d['people']]"); [ "$r" = False ] && ok "banned user left out of People" || bad "banned people" "$r"
code=$(curl -s -o /dev/null -w '%{http_code}' "$B/people/$DAN"); [ "$code" = 404 ] && ok "banned person page is 404" || bad "banned page" $code
code=$(curl -s -o /dev/null -w '%{http_code}' "$B/api/people/$DAN"); [ "$code" = 404 ] && ok "banned person API is 404" || bad "banned api" $code
# the DJ AppShare seed account (role 'seed') started imported pages: never on a board, in People or a person page
sqlx "INSERT INTO users (email, name, role, created_at) VALUES ('lbseed@example.com', 'DJ AppShare', 'seed', strftime('%s','now'))"
SEED=$(sqlv "SELECT id AS v FROM users WHERE role = 'seed' LIMIT 1")
sqlx "UPDATE apps SET shared_by = $SEED, created_at = strftime('%s','now') WHERE slug = 'music-guide'"
r=$(py "/api/leaderboard/contributors?period=all" "$SEED in [x['id'] for x in d['rows']]"); [ "$r" = False ] && ok "seed account left out of Top contributors" || bad "seed board" "$r"
r=$(py "/api/people" "$SEED in [p['id'] for p in d['people']]"); [ "$r" = False ] && ok "seed account left out of People" || bad "seed people" "$r"
code=$(curl -s -o /dev/null -w '%{http_code}' "$B/people/$SEED"); [ "$code" = 404 ] && ok "seed account has no person page" || bad "seed page" $code
r=$(py "/api/leaderboard/contributors?period=all" "[x['rank'] for x in d['rows']]"); echo "  contributor ranks: $r"

echo "Step 6 of 7: pages, People, person, redirect, privacy"
r=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$B/popular"); echo "$r" | grep -q '^301 .*/leaderboard/apps?by=clicks$' && ok "/popular 301 -> Top apps by clicks" || bad "popular" "$r"
r=$(curl -s -o /dev/null -w '%{http_code}' "$B/popular.html"); [ "$r" = 301 ] && ok "/popular.html 301 too" || bad "popular.html" "$r"
for u in /leaderboard /leaderboard/apps /leaderboard/builders /leaderboard/contributors /people "$(purl $EVE)"; do code=$(curl -s -o /dev/null -w '%{http_code}' "$B$u"); [ "$code" = 200 ] && ok "page $u" || bad "page $u" $code; done
for u in /leaderboard/nope /people/abc /people/999999; do code=$(curl -s -o /dev/null -w '%{http_code}' "$B$u"); [ "$code" = 404 ] && ok "404 $u" || bad "404 $u" $code; done
t=$(get /leaderboard/apps | grep -o '<title>[^<]*'); [ "$t" = "<title>Top apps — DJ AppShare" ] && ok "title: Top apps" || bad "title" "$t"
for u in "/people/$EVE" "/u/$EVE"; do r=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$B$u"); [ "$r" = "301 $B$(purl $EVE)" ] && ok "$u 301 -> $(purl $EVE)" || bad "id link $u" "$r"; done
t=$(get "$(purl $EVE)" | grep -o '<title>[^<]*'); [ "$t" = "<title>DJ Eve — DJ AppShare" ] && ok "title: person" || bad "person title" "$t"
H=$(curl -sI "$B$(purl $EVE)"); echo "$H" | grep -qi "content-security-policy" && ok "CSP on person page" || bad "csp" ""
r=$(py "/api/people" "[p['name'] for p in d['people']]")
o=$(echo "$r" | python3 -c "import sys,ast;n=ast.literal_eval(sys.stdin.read());k=lambda s:s[3:].lower() if s.lower().startswith('dj ') else s.lower();print('yes' if n==sorted(n,key=k) else 'no')")
[ "$o" = yes ] && ok "People A–Z, a leading DJ ignored ($r)" || bad "people order" "$r"
r=$(py "/api/people" "[(p['name'],bool(p['built'])) for p in d['people'] if p['id'] in ($EVE,$ANA)]"); [ "$r" = "[('Ana Ruiz', False), ('DJ Eve', True)]" ] && ok "Builder flag only with a claimed app ($r)" || bad "builder flag" "$r"
r=$(py "/api/people/$EVE" "(d['person']['counts'], [a['slug'] for a in d['person']['built']])"); echo "$r" | grep -q "'built': 1.*\['sw1tcher'\]" && ok "person: apps built ($r)" || bad "person built" "$r"
r=$(py "/api/people/$ANA" "[(e['type'],e['slug']) for e in d['person']['recent']][:3]"); echo "$r" | grep -q "restore" && ok "person: recent edits ($r)" || bad "recent" "$r"
ALL=$(get /api/people; get "/api/people/$EVE"; get "/api/leaderboard?period=all"; get "$(purl $EVE)")
echo "$ALL" | grep -qiE '@example\.com|"email"|banned_reason|"test"' && bad "privacy" "email or ban info leaked" || ok "no emails or ban reasons in any board, People or person data"
r=$(curl -sI "$B/api/leaderboard" | grep -i '^cache-control' | tr -d '\r'); echo "$r" | grep -q 'max-age=300' && ok "board API cacheable 5 min ($r)" || bad "cache" "$r"
r=$(py "/api/leaderboard/apps?period=all&offset=1" "(d['offset'], len(d['rows'])==min(25, d['total']))"); [ "$r" = "(0, True)" ] && ok "odd offsets round down to a whole page (one cache entry per page)" || bad "offset round" "$r"
r=$(py "/api/leaderboard/apps?period=all&offset=25" "(d['offset'], len(d['rows'])==max(0, d['total']-25))"); [ "$r" = "(25, True)" ] && ok "full list paging (offset 25)" || bad "offset" "$r"
sqlx "UPDATE users SET banned_at = NULL, banned_reason = NULL WHERE id = $DAN"

echo "Step 7 of 7: banned voters don't count; Hide me from People"
sv() { py "/api/leaderboard/apps?period=all" "{a['slug']:a['score'] for a in d['rows']}.get('$1')"; }
bv() { py "/api/leaderboard/builders?period=all" "[b['votes'] for b in d['rows'] if b['id']==$EVE][0]"; }
V0=$(sv sw1tcher); BV0=$(bv)
sqlx "UPDATE users SET banned_at = strftime('%s','now'), banned_reason = 'test' WHERE id = $CAT"
V1=$(sv sw1tcher); BV1=$(bv)
[ "$V1" = "$((V0-1))" ] && ok "banned voter's up-vote left out of Top apps ($V0 -> $V1)" || bad "banned vote apps" "$V0 -> $V1"
[ "$BV1" = "$((BV0-1))" ] && ok "and out of DJ Eve's builder votes ($BV0 -> $BV1)" || bad "banned vote builders" "$BV0 -> $BV1"
sqlx "UPDATE users SET banned_at = NULL, banned_reason = NULL WHERE id = $CAT"
[ "$(sv sw1tcher)" = "$V0" ] && ok "unbanned: the vote counts again" || bad "unban vote" "$(sv sw1tcher)"
r=$(as lbeve POST /api/me/hide '{"hide":"yes"}'); echo "$r" | grep -q 'hide: true or false' && ok "hide setting wants true/false" || bad "hide bad body" "$r"
r=$(curl -s -H "$O" -H 'content-type: application/json' -X POST "$B/api/me/hide" -d '{"hide":true}' -o /dev/null -w '%{http_code}'); [ "$r" = 401 ] && ok "hide setting needs sign-in" || bad "hide anon" "$r"
r=$(as lbeve POST /api/me/hide '{"hide":true}'); echo "$r" | grep -q '"hide":true' && ok "DJ Eve hides from People" || bad "hide" "$r"
r=$(as lbeve GET /api/me | python3 -c "import json,sys;print(json.load(sys.stdin)['user'].get('hidden'))"); [ "$r" = True ] && ok "/api/me shows hidden" || bad "me hidden" "$r"
as lbana POST /api/me/hide '{"hide":true}' >/dev/null
r=$(py "/api/leaderboard/builders?period=all" "[(b['id'],b['name'],b['avatar']) for b in d['rows'] if b['name']=='someone']"); [ "$r" = "[(None, 'someone', None)]" ] && ok "hidden builder = someone, no id or photo ($r)" || bad "builder anon" "$r"
r=$(py "/api/leaderboard/contributors?period=all" "[(x['id'],x['name'],x['score']) for x in d['rows'] if x['name']=='someone']"); [ "$r" = "[(None, 'someone', 1)]" ] && ok "hidden contributor = someone, still counted ($r)" || bad "contrib anon" "$r"
ALLB=$(get "/api/leaderboard?period=all"; get "/api/leaderboard/builders?period=all"; get "/api/leaderboard/contributors?period=all"; get /api/people)
bn() { py "/api/leaderboard/apps?period=all" "[a['builder'] for a in d['rows'] if a['slug']=='sw1tcher'][0]"; }
sqlx "UPDATE apps SET builder_name = NULL WHERE slug = 'sw1tcher'"
r=$(bn); [ "$r" = someone ] && ok "no Built by name + hidden claimer: 'by someone'" || bad "by someone" "$r"
sqlx "UPDATE users SET banned_at = strftime('%s','now') WHERE id = $EVE"
r=$(bn); [ "$r" = None ] && ok "banned claimer: no builder shown (not 'someone')" || bad "banned claimer" "$r"
sqlx "UPDATE users SET banned_at = NULL WHERE id = $EVE; UPDATE apps SET builder_name = 'Danny Goldfarb' WHERE slug = 'sw1tcher'"
# banned or seed claimers are not "someone" (only people who chose to hide)
r=$(py "/api/leaderboard/apps?period=all" "[a['builder'] for a in d['rows'] if a['slug']=='sw1tcher']"); [ "$r" != "['someone']" ] && ok "hidden claimer of an app with a Built by name keeps that public credit ($r)" || bad "app credit" "$r"
echo "$ALLB" | grep -qE "DJ Eve|Ana Ruiz|\"id\": ?($EVE|$ANA)[,}]" && bad "hidden leak" "name or id in board/People data" || ok "no hidden names or ids in boards or People"
code=$(curl -s -o /dev/null -w '%{http_code}' "$B/people/$EVE"); [ "$code" = 404 ] && ok "hidden person page is 404" || bad "hidden page" $code
code=$(curl -s -o /dev/null -w '%{http_code}' "$B/api/people/$ANA"); [ "$code" = 404 ] && ok "hidden person API is 404" || bad "hidden api" $code
as lbeve POST /api/me/hide '{"hide":false}' >/dev/null; as lbana POST /api/me/hide '{"hide":false}' >/dev/null
r=$(py "/api/people" "$EVE in [p['id'] for p in d['people']]"); [ "$r" = True ] && ok "un-hidden: back on People" || bad "unhide" "$r"
r=$(py "/api/leaderboard/builders?period=all" "[b['name'] for b in d['rows'] if b['id']==$EVE]"); [ "$r" = "['DJ Eve']" ] && ok "un-hidden: name back on the boards" || bad "unhide board" "$r"
echo "DONE: $P passed, $F failed"
[ $F = 0 ]
