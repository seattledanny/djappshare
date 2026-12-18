#!/bin/bash
# Seed DJ AppShare. Usage: scripts/seed.sh --local | --remote
# Step X of N progress, DONE/FAILED at the end. Uses the account + database in wrangler.jsonc.
set -e
MODE="${1:---local}"
P="$(cd "$(dirname "$0")/.." && pwd)"
W="$P/node_modules/.bin/wrangler"
DBNAME="${DB_NAME:-app-sharing}"
BUCKET="${BUCKET:-app-sharing-shots}"
trap 'echo "FAILED (seed $MODE)"' ERR
echo "Step 1 of 6: schema ($MODE)"
"$W" d1 execute "$DBNAME" $MODE --file "$P/schema.sql" --cwd "$P" -y 2>&1 | tail -1
echo "Step 2 of 6: seed rows ($MODE)"
"$W" d1 execute "$DBNAME" $MODE --file "$P/seed/seed.sql" --cwd "$P" -y 2>&1 | tail -1
echo "Step 3 of 6: base page versions for the wiki ($MODE)"
"$W" d1 execute "$DBNAME" $MODE --file "$P/seed/migrate-002.sql" --cwd "$P" -y 2>&1 | tail -1
echo "Step 4 of 6: starting status: Beta apps ($MODE)"
if [ "$MODE" = "--local" ]; then "$W" d1 execute "$DBNAME" $MODE --file "$P/seed/status-beta.sql" --cwd "$P" -y 2>&1 | tail -1
else echo "  skipped on --remote (DEPLOY-ADDONS.sh sets them once; re-running would undo wiki edits)"; fi
echo "Step 5 of 6: screenshots to R2 ($MODE)"
python3 -c "
import json,sys;k=json.load(open(sys.argv[1]))
print('\n'.join(f'{f} {v}' for f,v in k.items()))" "$P/seed/keys.json" | while read f k; do
  "$W" r2 object put "$BUCKET/$k" --file "$P/seed/$f.png" --content-type image/png $MODE --cwd "$P" 2>&1 | tail -1
done
echo "Step 6 of 6: check"
"$W" d1 execute "$DBNAME" $MODE --command "SELECT COUNT(*) AS apps FROM apps" --cwd "$P" -y 2>&1 | tail -3
echo "DONE (seed $MODE)"
