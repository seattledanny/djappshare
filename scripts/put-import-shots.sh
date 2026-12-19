#!/bin/bash
# Put the pictures scripts/import-github.mjs copied (seed/import-github-shots/) into R2. Run BEFORE the import SQL.
# --remote writes to the live bucket: deploy time only, with Danny's OK.   Usage: scripts/put-import-shots.sh --local|--remote [dir]
set -euo pipefail
MODE="${1:?--local or --remote}"; case "$MODE" in --local|--remote) ;; *) echo "FAILED: --local or --remote"; exit 1;; esac; P="$(cd "$(dirname "$0")/.." && pwd)"
D="${2:-$P/seed/import-github-shots}"; W="$P/node_modules/.bin/wrangler"; BUCKET="${BUCKET:-app-sharing-shots}"
[ -f "$D/MANIFEST.tsv" ] || { echo "FAILED: no $D/MANIFEST.tsv (run import-github.mjs first)"; exit 1; }
N=$(grep -c . "$D/MANIFEST.tsv" || true); i=0
while IFS=$'\t' read -r key type; do
  [ -n "$key" ] || continue; i=$((i + 1))
  [[ "$key" =~ ^[a-f0-9]{32}\.(png|jpg|webp|gif)$ ]] || { echo "FAILED: bad name $key"; exit 1; }
  [ -f "$D/$key" ] || { echo "FAILED: $key is in the list but not in $D"; exit 1; }
  case "$type" in image/png|image/jpeg|image/webp|image/gif) ;; *) echo "FAILED: $key has no picture type"; exit 1;; esac
  echo "Step $i of $N: $key"
  "$W" r2 object put "$BUCKET/$key" --file "$D/$key" --content-type "$type" $MODE --cwd "$P" >/dev/null
done < "$D/MANIFEST.tsv"
echo "DONE: $i pictures ($MODE)"
