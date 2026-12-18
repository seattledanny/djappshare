#!/bin/bash
# Launch list test (12/18): seed/launch-apps.sql on a LOCAL server started by scripts/test-all.sh.
# Usage: scripts/launch-test.sh <base> rename|merge
#   rename = no OpenPad row yet: the MF3D Control row becomes OpenPad.
#   merge  = an OpenPad row exists too (like the live site): MF3D Control's votes, comments and clicks move onto it.
B="${1:-http://localhost:8787}"; MODE="${2:-rename}"; O="Origin: $B"; P=0; F=0
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ok() { echo "PASS $1"; P=$((P+1)); }; bad() { echo "FAIL $1: $2"; F=$((F+1)); }
jar() { echo "/tmp/djas-launch-$1.jar"; }
tip() { local c; c=$(printf %s "$1" | cksum | cut -d' ' -f1); echo "10.$((c % 250)).$((c / 250 % 250)).$((c / 62500 % 250))"; }
signin() { local J; J=$(jar $1); : > $J
  local L; L=$(curl -s -c $J -H "$O" -H "cf-connecting-ip: $(tip $1)" -H 'content-type: application/json' -X POST "$B/api/auth/email" -d "{\"email\":\"$1@example.com\"}" | python3 -c "import json,sys;print(json.load(sys.stdin).get('dev',''))")
  curl -s -b $J -c $J -H "$O" -o /dev/null -X POST "$B/api/auth/verify" -d "t=${L##*t=}"
  curl -s -b $J -c $J -H "$O" -H 'content-type: application/json' -X POST "$B/api/me/name" -d "{\"name\":\"$1\"}" >/dev/null; }
as() { local who=$1 m=$2 path=$3 data=${4:-}; local J; J=$(jar $who)
  if [ -n "$data" ]; then curl -s -b $J -H "$O" -H 'content-type: application/json' -X $m "$B$path" -d "$data"; else curl -s -b $J -H "$O" -X $m "$B$path"; fi; }
sqlx() { local r; r=$(curl -s -H "$O" -H 'content-type: application/json' -H "x-dev-sql: ${DEV_SQL_KEY:-}" -X POST "$B/api/dev/sql" -d "$(python3 -c 'import json,sys;print(json.dumps({"sql":sys.argv[1]}))' "$1")"); echo "$r" | grep -q '"ok":true' || echo "  (test setup SQL failed: $r)" >&2; }
click() { curl -s -H "$O" -H 'content-type: application/json' -H "cf-connecting-ip: $2" -X POST "$B/api/apps/$1/click" -d '{"kind":"out"}' >/dev/null; }
field() { python3 -c "import json,sys;d=json.load(sys.stdin)
for k in sys.argv[1].split('.'): d=d.get(k) if isinstance(d,dict) else None
print(d)" "$1"; }
code() { curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$B$1"; }
runsql() { node "$ROOT/scripts/dev-sql.mjs" "$B" "$ROOT/seed/launch-apps.sql" >/dev/null || bad "launch SQL ran" "dev-sql failed"; }

for u in boss user1 user2; do signin $u; done

echo "Step 1 of 4: set up ($MODE)"
if [ "$MODE" = rename ]; then
  sqlx "DELETE FROM revisions WHERE app_id IN (SELECT id FROM apps WHERE slug = 'openpad')"
  sqlx "DELETE FROM apps WHERE slug = 'openpad'"
else
  sqlx "INSERT OR IGNORE INTO apps (slug, name, tagline, source, repo, category, shared_by, created_at, updated_at) VALUES ('openpad', 'OpenPad', 'Sample launcher.', 'github', 'seattledanny/OpenPad', 'Performance', 1, 1797613200, 1797613200)"
  as user2 POST /api/apps/openpad/vote '{}' >/dev/null
  click openpad 10.5.5.5
fi
r=$(code /app/mf3d-control); [ "${r%% *}" = 200 ] && ok "before: MF3D Control page still serves (no redirect while it's live)" || bad "before" "$r"
as user1 POST /api/apps/mf3d-control/vote '{}' >/dev/null; as user2 POST /api/apps/mf3d-control/vote '{}' >/dev/null
r=$(as user1 POST /api/apps/mf3d-control/comments '{"body":"Love the pads."}'); echo "$r" | grep -q '"ok":true' || bad "setup comment" "$r"
click mf3d-control 10.5.5.5
# an older MF3D click on a day OpenPad has none (moves over as is), and a TagDeck row that was taken off (must stay off)
sqlx "INSERT INTO clicks (app_id, day, kind, n) SELECT id, CAST(strftime('%s','now') AS INTEGER)/86400 - 3, 'out', 5 FROM apps WHERE slug = 'mf3d-control'"
sqlx "INSERT OR IGNORE INTO apps (slug, name, tagline, source, category, shared_by, hidden, created_at, updated_at) VALUES ('tagdeck', 'TagDeck', 'x', 'github', 'Library & prep', 1, 2, 1, 1)"
OLDREVS=$(curl -s "$B/api/apps/mf3d-control/history" | python3 -c "import json,sys;print(len(json.load(sys.stdin)['revisions']))")

echo "Step 2 of 4: run the launch SQL twice"
runsql; runsql
L=$(curl -s "$B/api/apps" | python3 -c "import json,sys;print(' '.join(sorted(a['slug']+':'+a['status'] for a in json.load(sys.stdin)['apps'])))")
for w in cratescrape:released dictat8:released openpad:beta sw1tcher:beta; do echo " $L " | grep -q " $w " || bad "listed $w" "$L"; done
echo " $L " | grep -qE ' (mf3d-control|mf3d-fx-lab|music-guide):' && bad "off the list" "$L" || ok "list = the launch apps ($L)"
echo " $L " | grep -q ' tagdeck:' && bad "TagDeck stays off until its repo is public" "$L" || ok "a taken-off TagDeck row stays off"
r=$(as boss GET /api/admin/log | python3 -c "import json,sys;print(sum(1 for l in json.load(sys.stdin)['log'] if l['action']=='launch_list'))"); [ "$r" = 1 ] && ok "admin log: launch list marked once" || bad "launch marker" "$r"
r=$(code /app/mf3d-fx-lab); [ "${r%% *}" = 404 ] && ok "MF3D FX Lab page is gone (404)" || bad "fx lab off" "$r"
r=$(code /app/music-guide); [ "${r%% *}" = 404 ] && ok "Music Guide page is gone (404)" || bad "music guide off" "$r"

echo "Step 3 of 4: OpenPad kept MF3D Control's votes, comments and clicks"
A=$(curl -s "$B/api/apps/openpad")
r=$(echo "$A" | field app.votes); [ "$r" = 2 ] && ok "votes kept, no double count (2)" || bad "votes" "$r"
r=$(echo "$A" | field app.comments); [ "$r" = 1 ] && ok "comment moved (1)" || bad "comments" "$r"
want=6; [ "$MODE" = merge ] && want=7   # today's click(s) + 5 from three days ago
r=$(echo "$A" | field app.clicks.d30); [ "$r" = "$want" ] && ok "clicks kept ($r)" || bad "clicks" "$r (want $want)"
r=$(echo "$A" | python3 -c "import json,sys;a=json.load(sys.stdin)['app'];print(a['name'],a['status'],a['repo'])"); [ "$r" = "OpenPad beta seattledanny/OpenPad" ] && ok "OpenPad page: $r" || bad "openpad page" "$r"
H=$(curl -s "$B/api/apps/openpad/history" | python3 -c "import json,sys;r=json.load(sys.stdin)['revisions'];print(len(r),'|',r[0]['summary'],'|',r[0]['data'].get('name'))")
if [ "$MODE" = rename ]; then echo "$H" | grep -q "^$((OLDREVS+1)) | MF3D Control is now OpenPad | OpenPad" && ok "history kept + one 'now OpenPad' version ($H)" || bad "history" "$H (had $OLDREVS)"
else echo "$H" | grep -q "| OpenPad$" && ok "OpenPad history ok ($H)" || bad "history" "$H"; fi
r=$(as boss PUT /api/apps/openpad "{\"tagline\":\"Free sample and loop launcher for any MIDI pad controller.\",\"base_rev\":$(curl -s "$B/api/apps/openpad/history" | python3 -c "import json,sys;print(json.load(sys.stdin)['revisions'][0]['id'])")}")
echo "$r" | grep -q '"ok":true' && ok "OpenPad page can be edited after the change" || bad "edit after" "$r"

echo "Step 4 of 4: old address moves to OpenPad"
r=$(code /app/mf3d-control); [ "$r" = "301 $B/app/openpad" ] && ok "/app/mf3d-control -> 301 /app/openpad" || bad "page redirect" "$r"
r=$(code /app/mf3d-control/history); [ "$r" = "301 $B/app/openpad/history" ] && ok "history page redirects too" || bad "history redirect" "$r"
r=$(code /api/apps/mf3d-control); [ "$r" = "301 $B/api/apps/openpad" ] && ok "API redirects too" || bad "api redirect" "$r"
r=$(code /app/cratescrape); [ "${r%% *}" = 200 ] && ok "other pages untouched" || bad "cratescrape" "$r"

echo "launch tests ($MODE): $P pass, $F fail"
[ "$F" = 0 ]
