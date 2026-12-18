#!/bin/bash
# Roles + moderation test (12/18) against a LOCAL server started with DEV_LINKS=1 and ADMIN_EMAILS=boss@example.com.
# Usage: scripts/roles-test.sh [base]
B="${1:-http://localhost:8787}"; O="Origin: $B"; P=0; F=0
ok() { echo "PASS $1"; P=$((P+1)); }; bad() { echo "FAIL $1: $2"; F=$((F+1)); }
jar() { echo "/tmp/djas-roles-$1.jar"; }
tip() { local c; c=$(printf %s "$1" | cksum | cut -d' ' -f1); echo "10.$((c % 250)).$((c / 250 % 250)).$((c / 62500 % 250))"; }   # own address per test user (sign-in limit is 10 an hour per address)
signin() { local J; J=$(jar $1); rm -f $J
  local L; L=$(curl -s -c $J -H "$O" -H 'content-type: application/json' -H "cf-connecting-ip: $(tip $1)" -X POST "$B/api/auth/email" -d "{\"email\":\"$1@example.com\"}" | python3 -c "import json,sys;print(json.load(sys.stdin).get('dev',''))")
  curl -s -b $J -c $J -H "$O" -o /dev/null -X POST "$B/api/auth/verify" -d "t=${L##*t=}"
  curl -s -b $J -c $J -H "$O" -H 'content-type: application/json' -X POST "$B/api/me/name" -d "{\"name\":\"$1\"}" >/dev/null; }
as() { local who=$1 m=$2 path=$3 data=${4:-}; local J; J=$(jar $who)
  if [ -n "$data" ]; then curl -s -b $J -H "$O" -H 'content-type: application/json' -X $m "$B$path" -d "$data"; else curl -s -b $J -H "$O" -X $m "$B$path"; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' -b "$(jar $1)" "$B$2"; }
uid() { as boss GET "/api/admin/users?q=$1" | python3 -c "import json,sys;print([u['id'] for u in json.load(sys.stdin)['users'] if u['name']==sys.argv[1]][0])" "$1"; }
rev() { curl -s "$B/api/apps/$1/history" | python3 -c "import json,sys;print(json.load(sys.stdin)['revisions'][0]['id'])"; }
appid() { as boss GET "/api/admin/apps?q=$1" | python3 -c "import json,sys;print([a['id'] for a in json.load(sys.stdin)['apps'] if a['slug']==sys.argv[1]][0])" "$1"; }

# the dev server's own database, through its local-only test hook (needs DEV_SQL=1; scripts/test-all.sh sets it)
sqlx() { local r; r=$(curl -s -H "$O" -H 'content-type: application/json' -H "x-dev-sql: ${DEV_SQL_KEY:-}" -X POST "$B/api/dev/sql" -d "$(python3 -c 'import json,sys;print(json.dumps({"sql":sys.argv[1]}))' "$1")"); echo "$r" | grep -q '"ok":true' || echo "  (test setup SQL failed: $r)" >&2; }
sqlq() { curl -s -H "$O" -H 'content-type: application/json' -H "x-dev-sql: ${DEV_SQL_KEY:-}" -X POST "$B/api/dev/sql" -d "$(python3 -c 'import json,sys;print(json.dumps({"sql":sys.argv[1]}))' "$1")" | python3 -c "import json,sys;print(json.load(sys.stdin)['results'][0][0]['v'])"; }
for u in boss mod1 user1 user2; do signin $u; done
echo "Step 1 of 9: locked out unless moderator"
[ "$(code user1 /admin)" = 404 ] && ok "user gets 404 at /admin" || bad "/admin user" "$(code user1 /admin)"
[ "$(curl -s -o /dev/null -w '%{http_code}' $B/admin)" = 404 ] && ok "signed out gets 404 at /admin" || bad "/admin anon" x
r=$(as user1 GET /api/admin/summary); echo "$r" | grep -q 'Moderators only' && ok "user blocked from summary" || bad "summary user" "$r"
for p in queue apps users mods edits log; do r=$(as user1 GET /api/admin/$p); echo "$r" | grep -q 'Moderators only' || bad "user reached /api/admin/$p" "$r"; done; ok "user blocked from all 6 list APIs"
r=$(as user1 POST /api/admin/act '{"type":"app","id":1,"action":"hide"}'); echo "$r" | grep -q 'Moderators only' && ok "user can't act" || bad "act user" "$r"
[ "$(code boss /admin)" = 200 ] && ok "admin gets /admin" || bad "/admin admin" x
r=$(curl -s -H 'content-type: application/json' -b "$(jar boss)" -X POST "$B/api/admin/act" -d '{"type":"app","id":1,"action":"hide"}'); echo "$r" | grep -q 'Bad origin' && ok "admin POST without origin blocked" || bad "csrf" "$r"

echo "Step 2 of 9: only the admin makes moderators"
M1=$(uid mod1); U1=$(uid user1); U2=$(uid user2); BOSS=$(uid boss)
r=$(as user1 POST /api/admin/user "{\"id\":$M1,\"action\":\"make_mod\"}"); echo "$r" | grep -q 'Moderators only' && ok "user can't make mods" || bad "user make_mod" "$r"
r=$(as boss POST /api/admin/user "{\"id\":$M1,\"action\":\"make_mod\"}"); echo "$r" | grep -q '"ok":true' && ok "admin made mod1 a moderator" || bad "make_mod" "$r"
r=$(as mod1 POST /api/admin/user "{\"id\":$U2,\"action\":\"make_mod\"}"); echo "$r" | grep -q 'Only the admin' && ok "moderator can't make mods" || bad "mod make_mod" "$r"
r=$(as mod1 POST /api/admin/user "{\"id\":$BOSS,\"action\":\"ban\"}"); echo "$r" | grep -q 'Nobody can change the admin' && ok "nobody can ban the admin" || bad "ban admin" "$r"
r=$(as boss POST /api/admin/user "{\"id\":$BOSS,\"action\":\"remove_mod\"}"); echo "$r" | grep -q "yourself" && ok "admin can't change self" || bad "self" "$r"
r=$(as mod1 GET /api/me); echo "$r" | grep -q '"mod":true' && ok "mod1 sees mod:true" || bad "me mod" "$r"
r=$(as mod1 GET /api/admin/users); echo "$r" | python3 -c "import json,sys;u=json.load(sys.stdin)['users'];sys.exit(0 if all(x['email'] is None for x in u) else 1)" && ok "moderators don't see emails" || bad "emails leak to mod" x
r=$(as boss GET /api/admin/users); echo "$r" | grep -q 'user1@example.com' && ok "admin sees emails" || bad "admin emails" x
r=$(as mod1 GET "/api/admin/users?q=%25"); echo "$r" | python3 -c "import json,sys;print(len(json.load(sys.stdin)['users']))" | grep -qx 0 && ok "search escapes % (no match-all)" || bad "like escape" "$r"

echo "Step 3 of 9: lock a page from edits"
CS=$(appid cratescrape)
r=$(as mod1 POST /api/admin/act "{\"type\":\"app\",\"id\":$CS,\"action\":\"lock\"}"); echo "$r" | grep -q ok && ok "mod locked cratescrape" || bad "lock" "$r"
r=$(as user1 PUT /api/apps/cratescrape "{\"tagline\":\"vandal\",\"base_rev\":$(rev cratescrape)}"); echo "$r" | grep -q 'locked this page' && ok "user edit blocked on locked page" || bad "locked edit" "$r"
r=$(as user1 POST /api/apps/cratescrape/videos '{"url":"https://youtu.be/abc123"}'); echo "$r" | grep -q 'locked this page' && ok "user video add blocked on locked page" || bad "locked video" "$r"
r=$(as user1 POST /api/apps/cratescrape/comments '{"body":"comments still work"}'); echo "$r" | grep -q '"ok":true' && ok "comments still work on locked page" || bad "locked comment" "$r"
r=$(curl -s "$B/api/apps/cratescrape" | python3 -c "import json,sys;print(json.load(sys.stdin)['app']['page_locked'])"); [ "$r" = True ] && ok "page shows page_locked" || bad "page_locked" "$r"
r=$(as mod1 PUT /api/apps/cratescrape "{\"tagline\":\"Mod fixed this line\",\"base_rev\":$(rev cratescrape)}"); echo "$r" | grep -q '"ok":true' && ok "moderator can still edit a locked page" || bad "mod edit locked" "$r"
# 12/18 Danny: the page's claimed builder can still edit a locked page (others can't)
OLDCLAIM=$(sqlq "SELECT COALESCE(claimed_by, 'NULL') AS v FROM apps WHERE id = $CS")
[ -n "$OLDCLAIM" ] || { echo "FAILED: can't read the local DB (claimed_by)"; exit 1; }
sqlx "UPDATE apps SET claimed_by = $U2 WHERE id = $CS"
r=$(as user2 PUT /api/apps/cratescrape "{\"tagline\":\"Builder fixed their own line\",\"base_rev\":$(rev cratescrape)}"); echo "$r" | grep -q '"ok":true' && ok "claimed builder can edit their locked page" || bad "builder edit locked" "$r"
r=$(as user2 POST /api/apps/cratescrape/videos '{"url":"https://youtu.be/builder01"}'); echo "$r" | grep -q '"ok":true' && ok "claimed builder can add a walkthrough on their locked page" || bad "builder video locked" "$r"
r=$(as user2 GET /api/apps/cratescrape | python3 -c "import json,sys;a=json.load(sys.stdin)['app'];print(a['page_locked'],a['is_builder'])"); [ "$r" = "True True" ] && ok "builder sees page_locked + is_builder (Edit stays on)" || bad "builder flags" "$r"
r=$(as user1 PUT /api/apps/cratescrape "{\"tagline\":\"vandal again\",\"base_rev\":$(rev cratescrape)}"); echo "$r" | grep -q 'locked this page' && ok "others still blocked while the builder edits" || bad "others locked" "$r"
r=$(as user2 DELETE /api/apps/cratescrape); echo "$r" | grep -q 'locked this page' && ok "lock still stops removing the page (edits only)" || bad "builder remove locked" "$r"
sqlx "UPDATE apps SET claimed_by = $OLDCLAIM WHERE id = $CS"
[ "$(sqlq "SELECT COALESCE(claimed_by, 'NULL') AS v FROM apps WHERE id = $CS")" = "$OLDCLAIM" ] || bad "restore claimed_by" "$OLDCLAIM"
r=$(as mod1 POST /api/admin/act "{\"type\":\"app\",\"id\":$CS,\"action\":\"unlock\"}"); r=$(as user1 PUT /api/apps/cratescrape "{\"tagline\":\"Vandal line\",\"base_rev\":$(rev cratescrape)}"); echo "$r" | grep -q '"ok":true' && ok "unlocked: user can edit again" || bad "unlock edit" "$r"

echo "Step 4 of 9: revert (logged when a moderator does it)"
OLD=$(curl -s "$B/api/apps/cratescrape/history" | python3 -c "import json,sys;print(json.load(sys.stdin)['revisions'][1]['id'])")
r=$(as mod1 POST /api/apps/cratescrape/revert "{\"rev_id\":$OLD,\"base_rev\":$(rev cratescrape)}"); echo "$r" | grep -q '"ok":true' && ok "mod reverted the vandal edit" || bad "revert" "$r"

echo "Step 5 of 9: comments"
CID=$(as user1 POST /api/apps/cratescrape/comments '{"body":"spammy spam"}' | python3 -c "import json,sys;print(json.load(sys.stdin)['id'])")
r=$(as user2 DELETE /api/comments/$CID); echo "$r" | grep -q 'Not yours' && ok "user can't delete others' comments" || bad "del other" "$r"
r=$(as mod1 POST /api/admin/act "{\"type\":\"comment\",\"id\":$CID,\"action\":\"delete\"}"); echo "$r" | grep -q ok && ok "mod deleted comment from back end" || bad "mod del" "$r"
CID2=$(as user1 POST /api/apps/cratescrape/comments '{"body":"second one"}' | python3 -c "import json,sys;print(json.load(sys.stdin)['id'])")
r=$(as mod1 DELETE /api/comments/$CID2); echo "$r" | grep -q ok && ok "mod deleted comment from the page" || bad "mod del page" "$r"

echo "Step 6 of 9: hide / unhide / remove"
r=$(as mod1 POST /api/admin/act "{\"type\":\"app\",\"id\":$CS,\"action\":\"hide\"}"); [ "$(code user1 /api/apps/cratescrape)" = 404 ] && ok "hidden app 404 for users" || bad "hide" "$r"
[ "$(code mod1 /api/apps/cratescrape)" = 200 ] && ok "moderator still sees hidden app" || bad "mod sees hidden" x
r=$(as mod1 POST /api/admin/act "{\"type\":\"app\",\"id\":$CS,\"action\":\"unhide\"}"); [ "$(code user1 /api/apps/cratescrape)" = 200 ] && ok "unhide" || bad "unhide" "$r"
r=$(as mod1 POST /api/admin/act "{\"type\":\"app\",\"id\":$CS,\"action\":\"remove\"}"); echo "$r" | grep -q 'Only the admin' && ok "moderator can't remove a page" || bad "mod remove" "$r"
r=$(as user1 POST /api/admin/act "{\"type\":\"app\",\"id\":$CS,\"action\":\"drop table\"}"); echo "$r" | grep -q 'Moderators only' && ok "junk action refused" || bad "junk" "$r"
r=$(as mod1 POST /api/admin/act "{\"type\":\"users\",\"id\":1,\"action\":\"hide\"}"); echo "$r" | grep -q 'Bad request' && ok "bad type refused" || bad "bad type" "$r"

echo "Step 7 of 9: bans"
r=$(as mod1 POST /api/admin/user "{\"id\":$U1,\"action\":\"ban\",\"reason\":\"spam\"}"); echo "$r" | grep -q ok && ok "mod banned user1" || bad "ban" "$r"
r=$(as user1 POST /api/apps/cratescrape/comments '{"body":"am I banned"}'); echo "$r" | grep -q "can't post or edit" && ok "banned: can't comment" || bad "banned comment" "$r"
r=$(as user1 POST /api/apps/cratescrape/vote '{}'); echo "$r" | grep -q "can't post or edit" && ok "banned: can't vote" || bad "banned vote" "$r"
r=$(as user1 POST /api/report '{"type":"app","slug":"cratescrape","reason":"spam"}'); echo "$r" | grep -q "can't post or edit" && ok "banned: can't report" || bad "banned report" "$r"
[ "$(code user1 /api/apps)" = 200 ] && ok "banned: can still read" || bad "banned read" x
r=$(as user1 GET /api/me); echo "$r" | grep -q '"banned":true' && ok "banned flag on /api/me" || bad "me banned" "$r"
r=$(as boss POST /api/admin/user "{\"id\":$U2,\"action\":\"make_mod\"}")
r=$(as mod1 POST /api/admin/user "{\"id\":$U2,\"action\":\"ban\"}"); echo "$r" | grep -q 'Only the admin can ban' && ok "mod can't ban another mod" || bad "mod ban mod" "$r"
r=$(as boss POST /api/admin/user "{\"id\":$U2,\"action\":\"ban\",\"reason\":\"test\"}"); r2=$(as user2 GET /api/admin/summary); echo "$r2" | grep -q 'Moderators only' && ok "banned mod loses powers" || bad "banned mod" "$r2"
[ "$(code user2 /admin)" = 404 ] && ok "banned ex-mod 404 at /admin" || bad "banned /admin" x
r=$(as mod1 POST /api/admin/user "{\"id\":$U1,\"action\":\"unban\"}"); r=$(as user1 POST /api/apps/cratescrape/vote '{}'); echo "$r" | grep -q voted && ok "unbanned user can vote again" || bad "unban" "$r"

echo "Step 7b: security review fixes"
[ "$(code user1 /admin.html)" = 404 ] && ok "/admin.html also 404 for users" || bad "/admin.html" "$(code user1 /admin.html)"
r=$(as mod1 POST /api/admin/act "{\"type\":\"comment\",\"id\":$CID,\"action\":\"unhide\"}"); echo "$r" | grep -q 'Only the admin' && ok "mod can't bring back a deleted comment" || bad "mod undelete" "$r"
r=$(as boss POST /api/admin/user "{\"id\":$U1,\"action\":\"ban\",\"reason\":\"admin ban\"}"); r=$(as mod1 POST /api/admin/user "{\"id\":$U1,\"action\":\"unban\"}"); echo "$r" | grep -q 'Only the admin can lift' && ok "mod can't lift the admin's ban" || bad "mod unban admin ban" "$r"
r=$(as boss POST /api/admin/user "{\"id\":$U1,\"action\":\"unban\"}"); echo "$r" | grep -q ok && ok "admin lifts own ban" || bad "admin unban" "$r"
echo "Step 8 of 9: remove a moderator"
r=$(as boss POST /api/admin/user "{\"id\":$M1,\"action\":\"remove_mod\"}"); r=$(as mod1 GET /api/admin/summary); echo "$r" | grep -q 'Moderators only' && ok "removed mod loses access" || bad "remove_mod" "$r"

echo "Step 8b: report alert emails (local: ALERT_EMAIL=alerts@example.com, nothing really sent)"
sqlx "DELETE FROM rate WHERE key = 'report-alert'"
signin rep1; signin rep2; signin rep3; signin rep4
alerts() { sqlq "SELECT COUNT(*) AS v FROM rate WHERE key = 'report-alert'"; }
r=$(as rep1 POST /api/report '{"type":"app","slug":"cratescrape","reason":"broken"}'); [ "$(alerts)" = 1 ] && ok "a new report sends one alert" || bad "alert 1" "$r $(alerts)"
r=$(as rep1 POST /api/report '{"type":"app","slug":"cratescrape","reason":"spam"}'); [ "$(alerts)" = 1 ] && ok "same person, same page again: no second alert" || bad "alert dup" "$(alerts)"
sqlx "INSERT INTO rate (key, ts) SELECT 'report-alert', strftime('%s','now') FROM (WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x < 18) SELECT x FROM c)"
r=$(as rep2 POST /api/report '{"type":"app","slug":"cratescrape","reason":"spam"}'); [ "$(alerts)" = 20 ] && ok "20th alert of the day still sent" || bad "alert 20" "$(alerts)"
r=$(as rep3 POST /api/report '{"type":"app","slug":"cratescrape","reason":"spam"}'); [ "$(alerts)" = 21 ] && ok "21st report: one 'more waiting' note" || bad "alert more" "$(alerts)"
r=$(as rep4 POST /api/report '{"type":"app","slug":"cratescrape","reason":"malware"}'); echo "$r" | grep -q '"ok":true' && [ "$(alerts)" = 21 ] && ok "after that: report still saved, no more email" || bad "alert flood" "$r $(alerts)"
sqlx "DELETE FROM rate WHERE key = 'report-alert'"

echo "Step 9 of 9: the log (apex redirect: node scripts/apex-test.mjs)"
r=$(as boss GET /api/admin/log | python3 -c "import json,sys;print(','.join(sorted(set(l['action'] for l in json.load(sys.stdin)['log']))))")
for a in make_mod lock unlock revert delete delete_comment hide unhide ban unban remove_mod; do echo ",$r," | grep -q ",$a," || bad "log missing $a" "$r"; done; ok "every action type logged ($r)"
r=$(as boss GET /api/admin/summary); echo "$r" | grep -q '"open_reports"' && ok "summary counts" || bad "summary" "$r"
echo "RESULT: $P passed, $F failed"
