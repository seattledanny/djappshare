#!/bin/bash
# App status test (12/18): Released / Beta. Against a LOCAL server started with DEV_LINKS=1 and ADMIN_EMAILS=boss@example.com.
# Run them all, each on its own fresh database: scripts/test-all.sh
# Usage: scripts/status-test.sh [base]
B="${1:-http://localhost:8787}"; O="Origin: $B"; P=0; F=0
ok() { echo "PASS $1"; P=$((P+1)); }; bad() { echo "FAIL $1: $2"; F=$((F+1)); }
jar() { echo "/tmp/djas-status-$1.jar"; }
tip() { local c; c=$(printf %s "$1" | cksum | cut -d' ' -f1); echo "10.$((c % 250)).$((c / 250 % 250)).$((c / 62500 % 250))"; }   # own address per test user (sign-in limit is 10 an hour per address)
signin() { local J; J=$(jar $1); : > $J
  local L; L=$(curl -s -c $J -H "$O" -H 'content-type: application/json' -H "cf-connecting-ip: $(tip $1)" -X POST "$B/api/auth/email" -d "{\"email\":\"$1@example.com\"}" | python3 -c "import json,sys;print(json.load(sys.stdin).get('dev',''))")
  curl -s -b $J -c $J -H "$O" -o /dev/null -X POST "$B/api/auth/verify" -d "t=${L##*t=}"
  curl -s -b $J -c $J -H "$O" -H 'content-type: application/json' -X POST "$B/api/me/name" -d "{\"name\":\"$1\"}" >/dev/null; }
as() { local who=$1 m=$2 path=$3 data=${4:-}; local J; J=$(jar $who)
  if [ -n "$data" ]; then curl -s -b $J -H "$O" -H 'content-type: application/json' -X $m "$B$path" -d "$data"; else curl -s -b $J -H "$O" -X $m "$B$path"; fi; }
rev() { curl -s "$B/api/apps/$1/history" | python3 -c "import json,sys;print(json.load(sys.stdin)['revisions'][0]['id'])"; }
setst() { as $1 PUT /api/apps/$2 "{\"status\":\"$3\",\"base_rev\":$(rev $2)}"; }
st() { curl -s "$B/api/apps/$1" | python3 -c "import json,sys;print(json.load(sys.stdin)['app'].get('status'))"; }
sqlx() { local r; r=$(curl -s -H "$O" -H 'content-type: application/json' -H "x-dev-sql: ${DEV_SQL_KEY:-}" -X POST "$B/api/dev/sql" -d "$(python3 -c 'import json,sys;print(json.dumps({"sql":sys.argv[1]}))' "$1")"); echo "$r" | grep -q '"ok":true' || echo "  (test setup SQL failed: $r)" >&2; }

for u in boss user1 bld modu; do signin $u; done
# user1 and bld are new accounts; age them past the 7-day link rule (status isn't a link, but the create test sends one)
sqlx "UPDATE users SET created_at = created_at - 30*86400 WHERE email IN ('user1@example.com','bld@example.com')"
sqlx "UPDATE apps SET claimed_by = (SELECT id FROM users WHERE email = 'bld@example.com') WHERE slug = 'dictat8'"
sqlx "UPDATE apps SET claimed_by = NULL WHERE slug = 'music-guide'"
sqlx "UPDATE users SET role = 'moderator', created_at = created_at - 30*86400 WHERE email = 'modu@example.com'"

echo "Step 1 of 4: starting values"
for s in mf3d-control mf3d-fx-lab sw1tcher; do r=$(st $s); [ "$r" = beta ] && ok "$s starts as Beta" || bad "$s start" "$r"; done
for s in cratescrape dictat8 music-guide; do r=$(st $s); [ "$r" = released ] && ok "$s starts as Released" || bad "$s start" "$r"; done
r=$(curl -s "$B/api/apps" | python3 -c "import json,sys;a=json.load(sys.stdin)['apps'];print(all(x.get('status') in ('released','beta') for x in a), sum(x['status']=='beta' for x in a))")
echo "$r" | grep -q '^True' && ok "the list carries status on every app ($r betas)" || bad "list status" "$r"

echo "Step 2 of 4: unclaimed pages (Danny 12/18: only moderators/admin; regular users can't)"
r=$(setst user1 music-guide beta); echo "$r" | grep -q 'or a moderator can change Released or Beta' && ok "regular user blocked on an unclaimed page" || bad "unclaimed block" "$r"
r=$(as user1 GET /api/apps/music-guide | python3 -c "import json,sys;print(json.load(sys.stdin)['app'].get('locked'))"); echo "$r" | grep -q status && ok "status locked for a regular user (picker hidden)" || bad "locked list user1" "$r"
r=$(as modu GET /api/apps/music-guide | python3 -c "import json,sys;print(json.load(sys.stdin)['app'].get('locked'))"); echo "$r" | grep -q status && bad "locked list mod" "$r" || ok "status open for a moderator ($r)"
r=$(as user1 PUT /api/apps/music-guide "{\"tagline\":\"Still editable by anyone.\",\"base_rev\":$(rev music-guide)}"); echo "$r" | grep -q '"ok":true' && ok "regular user can still edit the rest of the page" || bad "other edit" "$r"
r=$(setst modu music-guide beta); echo "$r" | grep -q '"ok":true' && ok "moderator can set Beta on an unclaimed page" || bad "mod edit" "$r"
r=$(st music-guide); [ "$r" = beta ] && ok "saved as Beta" || bad "saved" "$r"
r=$(curl -s "$B/api/apps/music-guide/history" | python3 -c "import json,sys;d=json.load(sys.stdin)['revisions'][0];print(d['summary'],'|',d['data'].get('status'))")
echo "$r" | grep -q 'Edited status | beta' && ok "change is in page history ($r)" || bad "history" "$r"
r=$(setst modu music-guide coming-soon); echo "$r" | grep -q 'Pick Released or Beta' && ok "only Released or Beta allowed" || bad "bad value" "$r"
r=$(setst modu music-guide beta); echo "$r" | grep -q 'Nothing changed' && ok "same value = nothing changed" || bad "no-op" "$r"
FIRST=$(curl -s "$B/api/apps/music-guide/history" | python3 -c "import json,sys;print(json.load(sys.stdin)['revisions'][-1]['id'])")
r=$(as modu POST /api/apps/music-guide/revert "{\"rev_id\":$FIRST,\"base_rev\":$(rev music-guide)}"); s=$(st music-guide)
[ "$s" = beta ] && ok "restoring a version from before status existed leaves status alone" || bad "old revert" "$r / $s"
BETA=$(curl -s "$B/api/apps/music-guide/history" | python3 -c "import json,sys;r=json.load(sys.stdin)['revisions'];print(r[0]['id'])")
setst modu music-guide released >/dev/null
r=$(as user1 POST /api/apps/music-guide/revert "{\"rev_id\":$BETA,\"base_rev\":$(rev music-guide)}"); s=$(st music-guide)
[ "$s" = released ] && ok "a regular user's restore can't flip status on an unclaimed page" || bad "user revert" "$r / $s"
r=$(as modu POST /api/apps/music-guide/revert "{\"rev_id\":$BETA,\"base_rev\":$(rev music-guide)}"); s=$(st music-guide)
[ "$s" = beta ] && ok "a moderator's restore brings Beta back" || bad "revert to beta" "$r / $s"

echo "Step 3 of 4: claimed pages (builder only, like the download link)"
r=$(setst user1 dictat8 beta); echo "$r" | grep -q 'Only they (or a moderator) can change Released or Beta' && ok "non-builder blocked on a claimed page" || bad "claimed block" "$r"
r=$(as user1 GET /api/apps/dictat8 | python3 -c "import json,sys;print(json.load(sys.stdin)['app'].get('locked'))"); echo "$r" | grep -q status && ok "status shows as locked to non-builders" || bad "locked list" "$r"
r=$(setst bld dictat8 beta); echo "$r" | grep -q '"ok":true' && ok "builder can set Beta" || bad "builder" "$r"
setst bld dictat8 released >/dev/null; setst bld dictat8 beta >/dev/null
r=$(as user1 POST /api/apps/dictat8/revert "{\"rev_id\":$(curl -s "$B/api/apps/dictat8/history" | python3 -c "import json,sys;print(json.load(sys.stdin)['revisions'][1]['id'])"),\"base_rev\":$(rev dictat8)}"); s=$(st dictat8)
[ "$s" = beta ] && ok "a non-builder restore keeps the builder's status" || bad "revert locked" "$r / $s"
r=$(setst modu dictat8 released); echo "$r" | grep -q '"ok":true' && ok "moderator can change it on a claimed page" || bad "mod claimed" "$r"
r=$(setst boss dictat8 beta); echo "$r" | grep -q '"ok":true' && ok "admin can change it" || bad "admin" "$r"

echo "Step 4 of 4: new pages + Most clicked"
NEW='{"source":"website","name":"Status Test App","tagline":"Testing the status pick.","category":"Utilities","pricing":["Free"],"platforms":["Web"],"website_url":"https://example.com/status-test-app","status":"beta"}'
r=$(as user1 POST /api/apps "$NEW"); slug=$(echo "$r" | python3 -c "import json,sys;print(json.load(sys.stdin).get('slug',''))")
[ -n "$slug" ] && [ "$(st $slug)" = beta ] && ok "share form can start a page as Beta ($slug)" || bad "create beta" "$r"
r=$(as user1 POST /api/apps "$(echo "$NEW" | sed 's/"beta"/"soon"/; s/status-test-app/status-test-app-2/; s/Status Test App/Status Test Two/')"); echo "$r" | grep -q 'Pick Released or Beta' && ok "share form rejects other values" || bad "create bad" "$r"
r=$(as user1 POST /api/apps "$(echo "$NEW" | sed 's/,"status":"beta"//; s/status-test-app/status-test-app-3/; s/Status Test App/Status Test Three/')"); slug3=$(echo "$r" | python3 -c "import json,sys;print(json.load(sys.stdin).get('slug',''))")
[ -n "$slug3" ] && [ "$(st $slug3)" = released ] && ok "no pick = Released" || bad "create default" "$r"
curl -s -H "$O" -H 'content-type: application/json' -H 'cf-connecting-ip: 10.9.9.9' -X POST "$B/api/apps/$slug/click" -d '{"kind":"out"}' >/dev/null
r=$(curl -s "$B/api/clicks/top?range=all" | python3 -c "import json,sys;a=json.load(sys.stdin)['apps'];print([x.get('status') for x in a if x['slug']=='$slug'])")
echo "$r" | grep -q beta && ok "Most clicked carries status ($r)" || bad "top status" "$r (needs CLICK_SALT on the local server)"

echo "status tests: $P pass, $F fail"
[ "$F" = 0 ]
