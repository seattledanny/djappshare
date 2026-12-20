#!/bin/bash
# DJ AppShare: run all the API test suites, each on its own fresh local database. LOCAL ONLY:
# nothing touches the live site, the live database, GitHub or real email.
#   bash scripts/test-all.sh            (from anywhere; uses this checkout)
# For each suite: start `wrangler dev` on a free port with an empty database in a temp folder, load
# schema + seed through the dev-only test hook (locked with a random key made fresh for this run), run
# the suite, stop the server. GitHub calls go to a fake GitHub on 127.0.0.1 (scripts/fake-github.mjs); Google sign-in
# tokens and Gravatar go to a fake Google on 127.0.0.1 (scripts/fake-google.mjs).
# Results: .test-results/<suite>.out (may hold local sign-in links: keep them local).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
W="$ROOT/node_modules/.bin/wrangler"
OUTD="$ROOT/.test-results"; mkdir -p "$OUTD"
SUITES=(${ONLY:-api roles status addons pictures leaderboard profile photorules share round2 webfetch fork selfclaim launch-rename launch-merge})   # launch-* = scripts/launch-test.sh <mode>
# fewest PASS lines each suite must print (a suite that dies part way can't look green). Raise when tests are added.
min_pass() { case "$1" in api) echo 58;; roles) echo 60;; status) echo 29;; addons) echo 34;; pictures) echo 47;; leaderboard) echo 68;; profile) echo 68;; photorules) echo 67;; share) echo 41;; round2) echo 149;; webfetch) echo 59;; fork) echo 30;; selfclaim) echo 59;; launch-*) echo 16;; *) echo 1;; esac; }
SUITE_LIMIT=300   # seconds per suite
N=$(( ${#SUITES[@]} + 3 ))
export DEV_SQL_KEY; DEV_SQL_KEY=$(openssl rand -hex 24)
free_port() { python3 -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1]);s.close()"; }
DEV=""; GH=""; GG=""; FW=""; STATE=""
stop_dev() {
  if [ -n "$DEV" ]; then
    kill -- -"$DEV" 2>/dev/null || kill "$DEV" 2>/dev/null
    for i in $(seq 1 20); do kill -0 "$DEV" 2>/dev/null || break; sleep 0.25; done
    kill -9 -- -"$DEV" 2>/dev/null; wait "$DEV" 2>/dev/null; DEV=""
  fi
  if [ -n "$STATE" ] && [ -d "$STATE" ]; then rm -rf "$STATE"; fi; STATE=""
}
cleanup() { stop_dev; if [ -n "$GH" ]; then kill "$GH" 2>/dev/null; GH=""; fi; if [ -n "$GG" ]; then kill "$GG" 2>/dev/null; GG=""; fi; if [ -n "$FW" ]; then kill "$FW" 2>/dev/null; FW=""; fi
  rm -f /tmp/djas-roles-*.jar /tmp/djas-status-*.jar /tmp/djas-addons-*.jar /tmp/djas-lb-*.jar /tmp/djas-prof-*.jar /tmp/djas-phr-*.jar /tmp/djas-shr-*.jar /tmp/djas-r2-*.jar /tmp/djas-sc-*.jar; }
trap cleanup EXIT
trap 'echo; echo "Stopped."; exit 130' INT TERM
set -m   # background jobs get their own process group, so stopping wrangler also stops its workerd

# start a dev server; extra --var args follow. Sets DEV, STATE, B. Returns 1 if it didn't come up.
start_dev() { local log=$1; shift
  PORT=$(free_port); B="http://127.0.0.1:$PORT"; STATE=$(mktemp -d /tmp/djas-test-XXXXXX)
  "$W" dev -c "$CFG" --cwd "$ROOT" --ip 127.0.0.1 --port "$PORT" --persist-to "$STATE" --show-interactive-dev-session=false --test-scheduled \
    --var "SITE_URL:http://127.0.0.1:$PORT" --var ALERT_EMAIL:alerts@example.com "$@" > "$log" 2>&1 < /dev/null & DEV=$!
  for i in $(seq 1 120); do c=$(curl -s -m 3 -o /dev/null -w '%{http_code}' "$B/api/me"); [ "$c" != 000 ] && return 0; kill -0 "$DEV" 2>/dev/null || break; sleep 0.5; done
  return 1
}

echo "Step 1 of $N: checks + fake GitHub, Google and web"
[ -x "$W" ] || { echo "FAILED: wrangler not installed (npm install in $ROOT)"; exit 1; }
CFG="$ROOT/wrangler.jsonc"; [ -f "$CFG" ] || CFG="$ROOT/wrangler.example.jsonc"   # a local run needs no real account ids
if grep -q '"DEV_SQL"\|"DEV_LINKS"\|"WEB_FAKE"' "$CFG"; then echo "FAILED: DEV_ flags in $(basename "$CFG") (they must only come from this script)"; exit 1; fi
if grep -q '"remote"' "$CFG"; then echo "FAILED: $(basename "$CFG") has a remote binding; tests must only use local data"; exit 1; fi
if [ -f "$ROOT/.dev.vars" ] && grep -q '^DEV_SQL=' "$ROOT/.dev.vars"; then echo "FAILED: DEV_SQL in .dev.vars (this script makes its own key)"; exit 1; fi
node --check "$ROOT/src/worker.js" || { echo "FAILED: worker.js doesn't parse"; exit 1; }
GHP=$(free_port); node "$ROOT/scripts/fake-github.mjs" "$GHP" > "$OUTD/fake-github.log" 2>&1 & GH=$!
for i in $(seq 1 20); do curl -s -m 2 -o /dev/null "http://127.0.0.1:$GHP/users/h5bp" && break; sleep 0.25; done
curl -s -m 2 -o /dev/null "http://127.0.0.1:$GHP/users/h5bp" || { echo "FAILED: fake GitHub didn't start"; exit 1; }
echo "  ok  fake GitHub on $GHP"
GGP=$(free_port); node "$ROOT/scripts/fake-google.mjs" "$GGP" > "$OUTD/fake-google.log" 2>&1 & GG=$!
for i in $(seq 1 20); do curl -s -m 2 -o /dev/null "http://127.0.0.1:$GGP/__hits/x" && break; sleep 0.25; done
curl -s -m 2 -o /dev/null "http://127.0.0.1:$GGP/__hits/x" || { echo "FAILED: fake Google didn't start"; exit 1; }
echo "  ok  fake Google + Gravatar on $GGP"
FWP=$(free_port); node "$ROOT/scripts/fake-web.mjs" "$FWP" > "$OUTD/fake-web.log" 2>&1 & FW=$!
for i in $(seq 1 20); do curl -s -m 2 -o /dev/null "http://127.0.0.1:$FWP/__hits" && break; sleep 0.25; done
curl -s -m 2 -o /dev/null "http://127.0.0.1:$FWP/__hits" || { echo "FAILED: fake web didn't start"; exit 1; }
echo "  ok  fake web (sites, DNS, App Store) on $FWP"
GOOGLE_VARS=(--var "WEB_FAKE:http://127.0.0.1:$FWP" --var "GOOGLE_API:http://127.0.0.1:$GGP" --var "GRAVATAR_API:http://127.0.0.1:$GGP" --var GOOGLE_CLIENT_ID:test-client.apps.googleusercontent.com --var GOOGLE_CLIENT_SECRET:fake-secret)

TOTAL_FAIL=0; SUMMARY=()
step=1
for s in "${SUITES[@]}"; do
  step=$((step + 1))
  echo "Step $step of $N: $s tests (fresh database)"
  if ! start_dev "$OUTD/$s.server.log" --var "DEV_SQL:$DEV_SQL_KEY" --var DEV_LINKS:1 --var ADMIN_EMAILS:boss@example.com \
       --var CLICK_SALT:devsalt --var "GITHUB_API:http://127.0.0.1:$GHP" "${GOOGLE_VARS[@]}"; then
    echo "  FAILED: dev server didn't start (see .test-results/$s.server.log)"; tail -5 "$OUTD/$s.server.log"; stop_dev
    TOTAL_FAIL=$((TOTAL_FAIL+1)); SUMMARY+=("$s: server didn't start"); continue; fi
  # seeding must print one "ok" line per file (a seeder that quietly does nothing used to look fine)
  if ! seeded=$(node "$ROOT/scripts/dev-sql.mjs" "$B" "$ROOT/schema.sql" "$ROOT/seed/seed.sql" "$ROOT/seed/migrate-002.sql" "$ROOT/seed/status-beta.sql") \
     || [ "$(printf '%s\n' "$seeded" | grep -c '^  ok  ')" != 4 ]; then
    echo "  FAILED: seeding"; stop_dev; TOTAL_FAIL=$((TOTAL_FAIL+1)); SUMMARY+=("$s: seeding failed"); continue; fi
  script=$s; arg=(); case $s in launch-*) script=launch; arg=("${s#launch-}");; esac
  CLICK_SALT=devsalt STATE_DIR="$STATE" FAKE_GOOGLE="http://127.0.0.1:$GGP" FAKE_WEB="http://127.0.0.1:$FWP" ROOT="$ROOT" bash "$ROOT/scripts/$script-test.sh" "$B" ${arg[@]+"${arg[@]}"} > "$OUTD/$s.out" 2>&1 & SP=$!
  ( sleep "$SUITE_LIMIT"; kill -- -"$SP" 2>/dev/null && echo "FAILED: $s took over ${SUITE_LIMIT}s, stopped" >> "$OUTD/$s.out" ) & WD=$!
  wait "$SP"; kill -- -"$WD" 2>/dev/null; kill "$WD" 2>/dev/null; wait "$WD" 2>/dev/null
  pass=$(grep -c '^PASS' "$OUTD/$s.out"); fail=$(grep -cE '^FAIL|^FAILED|Traceback|test setup SQL failed' "$OUTD/$s.out"); want=$(min_pass "$s")
  echo "  $s: $pass pass, $fail fail"
  if [ "$fail" != 0 ] || [ "$pass" -lt "$want" ]; then
    TOTAL_FAIL=$((TOTAL_FAIL+1)); [ "$pass" -lt "$want" ] && echo "    only $pass PASS lines, want at least $want (stopped early?)"
    grep -E '^FAIL|^FAILED|test setup SQL failed' "$OUTD/$s.out" | head -8 | sed 's/^/    /'
  fi
  SUMMARY+=("$s: $pass pass, $fail fail")
  stop_dev
done

step=$((step + 1))
echo "Step $step of $N: safety: the test hook stays shut without its locks"
safe=1
# a) no key; b) right key but the live site address (as if the flags ever leaked to the live config)
for case in nokey live; do
  if [ $case = nokey ]; then start_dev "$OUTD/safety-$case.server.log" --var DEV_LINKS:1; else
    start_dev "$OUTD/safety-$case.server.log" --var "DEV_SQL:$DEV_SQL_KEY" --var DEV_LINKS:1 --var SITE_URL:https://www.djappshare.org || true; fi
  up=$?
  if [ $case = nokey ] && [ $up != 0 ]; then echo "  FAILED: safety server didn't start"; safe=0; stop_dev; continue; fi
  r=$(curl -s -m 5 -w ' HTTP%{http_code}' -H "origin: $B" -H "x-dev-sql: $DEV_SQL_KEY" -H 'content-type: application/json' -X POST "$B/api/dev/sql" -d '{"sql":"SELECT 1 AS v"}')
  if [ $case = nokey ]; then   # this server has no Google keys: Google sign-in must stay hidden and shut (Danny 12/19)
    g=$(curl -s -m 5 "$B/api/me"); gl=$(curl -s -m 5 -o /dev/null -w '%{http_code} %{redirect_url}' "$B/api/auth/google")
    case "$g" in *'"google":false'*) echo "  ok  no Google keys: sign-in button hidden";; *) echo "  FAILED: Google shows without keys: $g"; safe=0;; esac
    case "$gl" in '303 '*'signin=nogoogle'*) echo "  ok  no Google keys: /api/auth/google goes nowhere";; *) echo "  FAILED: /api/auth/google without keys: $gl"; safe=0;; esac
  fi
  stop_dev
  case "$r" in *'"ok":true'*|*HTTP200) echo "  FAILED ($case): hook answered: $r"; safe=0;; *) echo "  ok  $case: shut (${r##* })";; esac
done
if [ $safe = 1 ]; then SUMMARY+=("safety: pass"); else TOTAL_FAIL=$((TOTAL_FAIL+1)); SUMMARY+=("safety: FAIL"); fi

step=$((step + 1))
echo "Step $step of $N: apex redirect test (no server)"
if node "$ROOT/scripts/apex-test.mjs" > "$OUTD/apex.out" 2>&1 && tail -1 "$OUTD/apex.out" | grep -q "ALL PASS"; then echo "  ok"; SUMMARY+=("apex: pass"); else echo "  FAILED (see .test-results/apex.out)"; TOTAL_FAIL=$((TOTAL_FAIL+1)); SUMMARY+=("apex: FAIL"); fi

echo; printf '%s\n' "${SUMMARY[@]}"
if [ "$TOTAL_FAIL" = 0 ]; then echo "DONE: all green"; exit 0; else echo "FAILED: $TOTAL_FAIL part(s) not green. Full output: $OUTD/"; exit 1; fi
