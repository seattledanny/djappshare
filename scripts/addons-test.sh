#!/bin/bash
# Support link + click counts test (12/18) against a LOCAL server started with DEV_LINKS=1 and ADMIN_EMAILS=boss@example.com.
# Run them all, each on its own fresh database: scripts/test-all.sh
# Usage: scripts/addons-test.sh [base]
B="${1:-http://localhost:8787}"; O="Origin: $B"; P=0; F=0
ok() { echo "PASS $1"; P=$((P+1)); }; bad() { echo "FAIL $1: $2"; F=$((F+1)); }
jar() { echo "/tmp/djas-addons-$1.jar"; }
tip() { local c; c=$(printf %s "$1" | cksum | cut -d' ' -f1); echo "10.$((c % 250)).$((c / 250 % 250)).$((c / 62500 % 250))"; }   # own address per test user (sign-in limit is 10 an hour per address)
signin() { local J; J=$(jar $1); : > $J
  local L; L=$(curl -s -c $J -H "$O" -H 'content-type: application/json' -H "cf-connecting-ip: $(tip $1)" -X POST "$B/api/auth/email" -d "{\"email\":\"$1@example.com\"}" | python3 -c "import json,sys;print(json.load(sys.stdin).get('dev',''))")
  curl -s -b $J -c $J -H "$O" -o /dev/null -X POST "$B/api/auth/verify" -d "t=${L##*t=}"
  curl -s -b $J -c $J -H "$O" -H 'content-type: application/json' -X POST "$B/api/me/name" -d "{\"name\":\"$1\"}" >/dev/null; }
as() { local who=$1 m=$2 path=$3 data=${4:-}; local J; J=$(jar $who)
  if [ -n "$data" ]; then curl -s -b $J -H "$O" -H 'content-type: application/json' -X $m "$B$path" -d "$data"; else curl -s -b $J -H "$O" -X $m "$B$path"; fi; }
rev() { curl -s "$B/api/apps/$1/history" | python3 -c "import json,sys;print(json.load(sys.stdin)['revisions'][0]['id'])"; }
setsup() { as $1 PUT /api/apps/$2 "{\"support_url\":\"$3\",\"base_rev\":$(rev $2)}"; }
field() { python3 -c "import json,sys;d=json.load(sys.stdin);
for k in sys.argv[1].split('.'): d=d.get(k) if isinstance(d,dict) else None
print(d)" "$1"; }
click() { curl -s -H "$O" -H 'content-type: application/json' -H "cf-connecting-ip: ${3:-10.0.0.1}" -X POST "$B/api/apps/$1/click" -d "{\"kind\":\"$2\"}"; }
sqlx() { local r; r=$(curl -s -H "$O" -H 'content-type: application/json' -H "x-dev-sql: ${DEV_SQL_KEY:-}" -X POST "$B/api/dev/sql" -d "$(python3 -c 'import json,sys;print(json.dumps({"sql":sys.argv[1]}))' "$1")"); echo "$r" | grep -q '"ok":true' || echo "  (test setup SQL failed: $r)" >&2; }

for u in boss user1 bld; do signin $u; done
# bld = the claimed builder of dictat8 (website app; set straight in the DB here, the same as a self-claim)
sqlx "UPDATE apps SET claimed_by = (SELECT id FROM users WHERE email = 'bld@example.com') WHERE slug = 'dictat8'"

echo "Step 1 of 3: Support link (builder only, three sites, links only)"
r=$(setsup user1 cratescrape https://ko-fi.com/someone); echo "$r" | grep -q 'Only the builder can add a Support link' && ok "non-builder blocked" || bad "non-builder" "$r"
r=$(as user1 GET /api/apps/cratescrape | field app.locked); echo "$r" | grep -q support_url && ok "support_url shows as locked to non-builders" || bad "locked list" "$r"
r=$(setsup bld dictat8 https://evil.example.com/pay); echo "$r" | grep -q 'must be a Buy Me a Coffee' && ok "other sites rejected" || bad "host check" "$r"
r=$(setsup bld dictat8 https://ko-fi.com.evil.io/x); echo "$r" | grep -q 'must be a Buy Me a Coffee' && ok "look-alike host rejected" || bad "lookalike" "$r"
r=$(setsup bld dictat8 https://github.com/someone); echo "$r" | grep -q 'must be a Buy Me a Coffee' && ok "plain GitHub profile rejected (Sponsors only)" || bad "gh plain" "$r"
r=$(setsup bld dictat8 'javascript:alert(1)'); echo "$r" | grep -q 'error' && ok "javascript: rejected" || bad "js url" "$r"
r=$(setsup bld dictat8 'https://user:pw@ko-fi.com/x'); echo "$r" | grep -q 'must be a Buy Me a Coffee' && ok "userinfo rejected" || bad "userinfo" "$r"
r=$(setsup bld dictat8 'www.Ko-fi.com/dictat8/?ref=spam#x'); echo "$r" | grep -q '"ok":true' && ok "builder saved a Ko-fi link" || bad "builder save" "$r"
r=$(curl -s $B/api/apps/dictat8 | field app.support_url); [ "$r" = "https://ko-fi.com/dictat8" ] && ok "stored clean: https, no www, no query ($r)" || bad "clean url" "$r"
r=$(setsup bld dictat8 https://www.buymeacoffee.com/dictat8); echo "$r" | grep -q '"ok":true' && ok "Buy Me a Coffee ok" || bad "bmc" "$r"
r=$(setsup bld dictat8 https://github.com/sponsors/seattledanny); echo "$r" | grep -q '"ok":true' && ok "GitHub Sponsors ok" || bad "sponsors" "$r"
r=$(curl -s "$B/api/apps/dictat8/history" | python3 -c "import json,sys;d=json.load(sys.stdin);print(d['revisions'][0]['summary'], d['revisions'][0]['data'].get('support_url'))"); echo "$r" | grep -q 'Support link https://github.com/sponsors/seattledanny' && ok "change is in page history ($r)" || bad "history" "$r"
OLD=$(curl -s "$B/api/apps/dictat8/history" | python3 -c "import json,sys;print(json.load(sys.stdin)['revisions'][-1]['id'])")
r=$(as user1 POST /api/apps/dictat8/revert "{\"rev_id\":$OLD,\"base_rev\":$(rev dictat8)}"); s=$(curl -s $B/api/apps/dictat8 | field app.support_url); [ "$s" = "https://github.com/sponsors/seattledanny" ] && ok "a non-builder restore keeps the builder's Support link" || bad "revert kept support" "$r / $s"
r=$(setsup user1 dictat8 ""); echo "$r" | grep -q 'Only the builder' && ok "non-builder can't remove it on a claimed page" || bad "remove by other" "$r"
r=$(setsup boss mf3d-control https://ko-fi.com/danny); echo "$r" | grep -q '"ok":true' && ok "admin can set one" || bad "admin" "$r"
r=$(as bld PUT /api/apps/dictat8 "{\"about\":\"Edited about by builder.\",\"base_rev\":$(rev dictat8)}"); s=$(curl -s $B/api/apps/dictat8 | field app.support_url); [ "$s" = "https://github.com/sponsors/seattledanny" ] && ok "other edits leave the Support link alone" || bad "partial edit" "$r / $s"

echo "Step 2 of 3: click counts"
before=$(curl -s $B/api/apps/cratescrape | field app.clicks.d30)
click cratescrape out 10.0.0.1 >/dev/null; click cratescrape out 10.0.0.1 >/dev/null; click cratescrape out 10.0.0.1 >/dev/null
r=$(curl -s $B/api/apps/cratescrape | field app.clicks.d30); [ "$r" = "$((before+1))" ] && ok "same visitor 3x = 1 click ($r)" || bad "dedupe" "$before -> $r"
click cratescrape out 10.0.0.2 >/dev/null
r=$(curl -s $B/api/apps/cratescrape | field app.clicks.d30); [ "$r" = "$((before+2))" ] && ok "second visitor counts ($r)" || bad "2nd visitor" "$r"
click dictat8 out 10.0.0.1 >/dev/null
r=$(curl -s -X POST -H 'content-type: application/json' "$B/api/apps/dictat8/click" -d '{"kind":"out"}'); echo "$r" | grep -q 'Bad origin' && ok "no-origin click blocked" || bad "csrf click" "$r"
r=$(click no-such-app out); echo "$r" | grep -q '"ok":true' && ok "unknown app: quiet ok, nothing counted" || bad "unknown" "$r"
click cratescrape support 10.0.0.9 >/dev/null
r=$(as boss GET /api/apps/cratescrape | field app.clicks.support_d30); [ "$r" = "0" ] && ok "support click on a page with no Support link not counted" || bad "support no link" "$r"
click dictat8 support 10.0.0.1 >/dev/null
r=$(as bld GET /api/apps/dictat8 | field app.clicks.support_d30); [ "$r" = "1" ] && ok "builder sees support clicks (1)" || bad "builder support" "$r"
r=$(as user1 GET /api/apps/dictat8 | field app.clicks.support_d30); [ "$r" = "None" ] && ok "others don't see support clicks" || bad "support leak" "$r"
r=$(curl -s $B/api/apps/dictat8 | field app.clicks.d30); [ "$r" = "1" ] && ok "support click doesn't count as a click out" || bad "kinds mixed" "$r"
# per-address daily cap: 60 counted clicks, then nothing (the cap is per address, all apps)
DAYNO=$(( $(date +%s) / 86400 )); K="clkip:$(printf '%s' "${CLICK_SALT:-devsalt}|10.0.0.77|$DAYNO" | shasum -a 256 | cut -d' ' -f1)"
sqlx "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 60) INSERT INTO rate (key, ts) SELECT '$K', CAST(strftime('%s','now') AS INTEGER) FROM n"
b=$(curl -s $B/api/apps/sw1tcher | field app.clicks.d30); click sw1tcher out 10.0.0.77 >/dev/null
r=$(curl -s $B/api/apps/sw1tcher | field app.clicks.d30); [ "$r" = "$b" ] && ok "60-a-day cap per address holds ($b -> $r)" || bad "cap" "$b -> $r"
# race: 20 clicks at once from one new address = exactly 1 (music-guide: in the committed seed, no clicks yet)
b=$(curl -s $B/api/apps/music-guide | field app.clicks.d30)
for i in $(seq 1 20); do click music-guide out 10.0.0.88 >/dev/null & done; wait
r=$(curl -s $B/api/apps/music-guide | field app.clicks.d30); [ "$r" = "$((b+1))" ] && ok "20 parallel clicks from one address = 1 ($b -> $r)" || bad "race" "$b -> $r"
r=$(setsup bld dictat8 https://ko-fi.com/home); echo "$r" | grep -q 'your own page' && ok "ko-fi.com/home rejected (not a creator page)" || bad "blocklist" "$r"
echo "Step 3 of 3: Most clicked board"
r=$(curl -s "$B/api/clicks/top"); echo "$r" | python3 -c "import json,sys;d=json.load(sys.stdin);a=d['apps'];sys.exit(0 if a[0]['slug']=='cratescrape' and a[0]['n']>=2 and d['range']=='30' and d['total']>=3 else 1)" && ok "board: cratescrape on top, 30-day total" || bad "board" "$r"
r=$(curl -s "$B/api/clicks/top?range=all" | field range); [ "$r" = "all" ] && ok "board: all-time range" || bad "all" "$r"
sqlx "UPDATE apps SET hidden = 1 WHERE slug = 'cratescrape'"
r=$(curl -s "$B/api/clicks/top"); echo "$r" | grep -q cratescrape && bad "hidden app on board" "$r" || ok "hidden apps drop off the board"
sqlx "UPDATE apps SET hidden = 0 WHERE slug = 'cratescrape'"
sqlx "INSERT INTO clicks (app_id, day, kind, n) SELECT id, CAST(strftime('%s','now') AS INTEGER)/86400 - 40, 'out', 50 FROM apps WHERE slug = 'mf3d-fx-lab'"
r=$(curl -s "$B/api/clicks/top"); echo "$r" | grep -q mf3d-fx-lab && bad "old clicks in 30-day board" "$r" || ok "40-day-old clicks not in last 30 days"
r=$(curl -s "$B/api/clicks/top?range=all"); echo "$r" | python3 -c "import json,sys;a=json.load(sys.stdin)['apps'];sys.exit(0 if a[0]['slug']=='mf3d-fx-lab' and a[0]['n']==50 else 1)" && ok "all time includes them (FX Lab 50 on top)" || bad "all-time" "$r"
r=$(curl -s $B/api/apps/mf3d-fx-lab | python3 -c "import json,sys;c=json.load(sys.stdin)['app']['clicks'];print(c['d30'],c['total'])"); [ "$r" = "0 50" ] && ok "page shows 0 last 30 days, 50 all time" || bad "page counts" "$r"
r=$(curl -s -o /dev/null -w '%{http_code}' $B/popular); [ "$r" = 301 ] && ok "/popular redirects (leaderboard)" || bad "/popular" "$r"
echo "RESULT: $P passed, $F failed"
