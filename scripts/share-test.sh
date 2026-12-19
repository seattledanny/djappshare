#!/bin/bash
# Share tags test (Danny 12/19): links look right on Facebook, X and iMessage. Those bots don't run JS, so every
# check reads the raw HTML the server sends. Against a LOCAL server (DEV_LINKS=1, local DB only). Run it with the
# others on its own fresh database: scripts/test-all.sh   (or ONLY=share scripts/test-all.sh)
# Usage: DEV_SQL_KEY=... scripts/share-test.sh [base]
B="${1:-http://localhost:8787}"; O="Origin: $B"; P=0; F=0
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; FX="$ROOT/scripts/fixtures"; SM="$ROOT/scripts/share-meta.py"
ok() { echo "PASS $1"; P=$((P+1)); }; bad() { echo "FAIL $1: $2"; F=$((F+1)); }
jar() { echo "/tmp/djas-shr-$1.jar"; }
sqlq() { curl -s -H "$O" -H 'content-type: application/json' -H "x-dev-sql: ${DEV_SQL_KEY:-}" -X POST "$B/api/dev/sql" -d "$(python3 -c 'import json,sys;print(json.dumps({"sql":sys.argv[1]}))' "$1")"; }
sqlx() { local r; r=$(sqlq "$1"); echo "$r" | grep -q '"ok":true' || echo "  (test setup SQL failed: $r)" >&2; }
sqlv() { sqlq "$1" | python3 -c "import json,sys;r=json.load(sys.stdin)['results'][0];print(r[0]['v'] if r else '')"; }
# person pages live at /people/<username> since 12/19 (/people/<id> 301s there)
purl() { sqlv "SELECT '/people/' || COALESCE(username, id) AS v FROM users WHERE id = $1"; }
tip() { local c; c=$(printf %s "$1" | cksum | cut -d' ' -f1); echo "10.$((c % 250)).$((c / 250 % 250)).$((c / 62500 % 250))"; }
signin() { local J; J=$(jar $1); : > $J
  local L; L=$(curl -s -c $J -H "$O" -H 'content-type: application/json' -H "cf-connecting-ip: $(tip $1)" -X POST "$B/api/auth/email" -d "{\"email\":\"$1@example.com\"}" | python3 -c "import json,sys;print(json.load(sys.stdin).get('dev',''))")
  curl -s -b $J -c $J -H "$O" -o /dev/null -X POST "$B/api/auth/verify" -d "t=${L##*t=}"
  curl -s -b $J -c $J -H "$O" -H 'content-type: application/json' -X POST "$B/api/me/name" -d "{\"name\":\"$2\"}" >/dev/null; }
as() { local J; J=$(jar $1); curl -s -b $J -H "$O" -H 'content-type: application/json' -X $2 "$B$3" -d "$4"; }
up() { curl -s -b "$(jar $1)" -H "$O" -X POST "$B/api/me/photo" -F "file=@$2;type=image/jpeg"; }
uid() { sqlv "SELECT id AS v FROM users WHERE email = '$1@example.com'"; }
# run share-meta checks on a page; one PASS/FAIL line for the page
page() { local label=$1 path=$2; shift 2; local r; r=$(python3 "$SM" "$B$path" "$@" 2>&1)
  if [ $? = 0 ]; then ok "$label"; else bad "$label" "$(echo "$r" | grep -v '^ok' | head -4 | tr '\n' ' ')"; fi; }
CARD=("og:image=$B/og-card.png?v=2" 'og:image:width=1200' 'og:image:height=630' 'og:image:alt~=DJ AppShare' 'og:image#=2' "twitter:image=$B/og-card.png?v=2" 'twitter:card=summary_large_image')
COMMON=('og:site_name=DJ AppShare' 'og:title#=1' 'og:description#=1' 'description#=1' 'twitter:card#=1')

echo "Step 1 of 5: site card files"
for f in og-card:630 og-card-square:1200; do n=${f%%:*}; h=${f##*:}
  curl -s -D /tmp/djas-shr-h -o /tmp/djas-shr-img "$B/$n.png"
  grep -qi '^content-type: image/png' /tmp/djas-shr-h && python3 -c "import struct,sys;d=open('/tmp/djas-shr-img','rb').read(24);w,h=struct.unpack('>II',d[16:24]);sys.exit(0 if d[:8]==b'\x89PNG\r\n\x1a\n' and (w,h)==(1200,$h) else 1)" \
    && ok "/$n.png served, 1200x$h PNG" || bad "/$n.png" "$(head -1 /tmp/djas-shr-h)"; done

echo "Step 2 of 5: plain pages use the site card and their own title"
page "home" / "${CARD[@]}" "${COMMON[@]}" "canonical=$B/" "og:url=$B/" 'og:type=website' 'og:title=DJ AppShare — the DJ app wiki' 'og:description~=working DJs'
page "about" /about "${CARD[@]}" "${COMMON[@]}" "canonical=$B/about" "og:url=$B/about" 'og:title=About — DJ AppShare'
page "submit" /submit "${CARD[@]}" "${COMMON[@]}" "canonical=$B/submit" 'og:title=Share an app — DJ AppShare' 'robots=noindex'
page "leaderboard" /leaderboard "${CARD[@]}" "${COMMON[@]}" "canonical=$B/leaderboard" "og:url=$B/leaderboard" 'og:title=Leaderboard — DJ AppShare'
page "top apps board (query dropped from canonical)" '/leaderboard/apps?by=clicks' "${CARD[@]}" "${COMMON[@]}" "canonical=$B/leaderboard/apps" 'og:title=Top apps — DJ AppShare' 'title=Top apps — DJ AppShare'
page "top builders board" /leaderboard/builders/ "${CARD[@]}" "canonical=$B/leaderboard/builders" 'og:title=Top builders — DJ AppShare'
page "people" /people "${CARD[@]}" "${COMMON[@]}" "canonical=$B/people" "og:url=$B/people" 'og:title=People — DJ AppShare' 'og:description~=A to Z'
page "404: card, no canonical or og:url" /no-such-page "${CARD[@]}" 'canonical!' 'og:url!' 'og:title=Not found — DJ AppShare' '_status=404'
page "404 under /people: no canonical" /people/999999 "${CARD[@]}" 'canonical!' '_status=404'
v=$(curl -s "$B/" | grep -c 'og:title'); [ "$v" = 1 ] && ok "home: no leftover template tags" || bad "home dupes" "$v"
v=$(curl -s "$B/admin" -o /dev/null -w '%{http_code}'); [ "$v" = 404 ] && ok "back end still hidden" || bad "admin" "$v"

echo "Step 3 of 5: app pages use their first screenshot"
SLUG=$(sqlv "SELECT slug AS v FROM apps WHERE hidden = 0 AND json_array_length(shots) > 0 ORDER BY id LIMIT 1")
SHOT=$(sqlv "SELECT json_extract(shots, '\$[0]') AS v FROM apps WHERE slug = '$SLUG'")
case "$SHOT" in /*) WANT="$B$SHOT";; *) WANT="$SHOT";; esac
NAME=$(sqlv "SELECT name AS v FROM apps WHERE slug = '$SLUG'")
[ -n "$SLUG" ] && ok "app with a screenshot: $SLUG" || bad "app" "none with shots"
page "app page: screenshot as og:image" "/app/$SLUG" "${COMMON[@]}" "og:image=$WANT" 'og:image#=1' "twitter:image=$WANT" 'twitter:card=summary_large_image' \
  "canonical=$B/app/$SLUG" "og:url=$B/app/$SLUG" "og:title=$NAME — DJ AppShare" 'og:image:alt~=screenshot'
page "app page with a trailing slash: same canonical" "/app/$SLUG/" "canonical=$B/app/$SLUG"
page "history page" "/app/$SLUG/history" "${CARD[@]}" "canonical=$B/app/$SLUG/history" 'og:title=Page history — DJ AppShare' 'robots=noindex'
NOSHOT=$(sqlv "SELECT slug AS v FROM apps WHERE hidden = 0 AND slug != '$SLUG' ORDER BY id LIMIT 1")
sqlx "UPDATE apps SET shots = '[]' WHERE slug = '$NOSHOT'"
page "app page with no screenshot: site card" "/app/$NOSHOT" "${CARD[@]}" "canonical=$B/app/$NOSHOT"
sqlx "UPDATE apps SET shots = '[\"http://insecure.example.com/a.png\"]' WHERE slug = '$NOSHOT'"
page "app page with a non-https screenshot: site card" "/app/$NOSHOT" "${CARD[@]}"
# user text is escaped: quotes, tags, ampersands
EVIL='Say "hi" <script>alert(1)</script> & it'"'"'s <b>bold</b>'
sqlx "UPDATE apps SET name = 'Q&A \"Deck\" <i>', tagline = '$(printf %s "$EVIL" | sed "s/'/''/g")' WHERE slug = '$NOSHOT'"
page "escaped: title + description read back exactly" "/app/$NOSHOT" 'og:title=Q&A "Deck" <i> — DJ AppShare' "og:description=$EVIL" "description=$EVIL" "twitter:description=$EVIL"
h=$(curl -s "$B/app/$NOSHOT"); echo "$h" | grep -q '<script>alert(1)' && bad "raw script tag in the page" "found" || ok "no raw <script> from user text"
echo "$h" | grep -q 'content="Say &quot;hi&quot; &lt;script&gt;' && ok "attribute escaping (&quot; &lt;)" || bad "escaping" "$(echo "$h" | grep -o 'og:description[^>]*' | head -1)"

echo "Step 4 of 5: person pages use their photo, else the site card"
signin shann 'Ann Share'; signin shbob 'Bob Share'
ANN=$(uid shann); BOB=$(uid shbob)
r=$(up shann "$FX/photo-exif.jpg"); PH=$(python3 -c "import json,sys;print(json.loads(sys.argv[1]).get('photo',''))" "$r" 2>/dev/null)
[ -n "$PH" ] && ok "Ann uploaded a photo" || bad "upload" "$r"
page "person with a photo: photo as og:image" "$(purl $ANN)" "${COMMON[@]}" "og:image=$B$PH" 'og:image#=1' "twitter:image=$B$PH" 'twitter:card=summary' 'og:type=profile' \
  "canonical=$B$(purl $ANN)" "og:url=$B$(purl $ANN)" 'og:title=Ann Share — DJ AppShare' "og:image:alt=Ann Share's photo"
r=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$B/u/$ANN"); [ "$r" = "301 $B$(purl $ANN)" ] && ok "/u/ link: 301 to /people/<username>" || bad "/u/ link" "$r"
as shbob POST /api/me/profile '{"heading":"Edits & \"remixes\" <b>loud</b>"}' >/dev/null
page "person with no photo: site card, heading in description (escaped)" "$(purl $BOB)" "${CARD[@]}" "${COMMON[@]}" "canonical=$B$(purl $BOB)" 'og:type=profile' \
  'og:description=Edits & "remixes" <b>loud</b>. Bob Share on DJ AppShare: apps built, apps added and wiki edits.'
h=$(curl -s "$B$(purl $BOB)"); echo "$h" | grep -q '<b>loud' && bad "raw tag from heading" "found" || ok "no raw tag from the heading"
sqlx "UPDATE users SET photo = NULL, avatar_url = 'https://avatars.githubusercontent.com/u/42?v=4' WHERE id = $BOB"
page "GitHub avatar counts as their photo" "$(purl $BOB)" "og:image=https://avatars.githubusercontent.com/u/42?v=4" 'og:image:secure_url=https://avatars.githubusercontent.com/u/42?v=4'

echo "Step 5 of 5: every page sends exactly one set, all inside <head>"
for pth in / /about /submit /leaderboard /leaderboard/contributors /people "/app/$SLUG" "/app/$SLUG/history" "$(purl $ANN)" "$(purl $BOB)" /no-such-page; do
  page "one set in <head>: $pth" "$pth" 'og:site_name#=1' 'og:type#=1' 'twitter:card#=1' 'twitter:image#=1' 'description#=1'
done
v=$(curl -s -D - -o /dev/null "$B/" | grep -ci '^etag'); [ "$v" = 0 ] && ok "no stale ETag on rewritten pages" || bad "etag" "$v"
v=$(curl -s -D - -o /dev/null "$B/app/$SLUG" | grep -ci '^content-security-policy'); [ "$v" = 1 ] && ok "page headers kept (CSP)" || bad "csp" "$v"

rm -f /tmp/djas-shr-*.jar /tmp/djas-shr-h /tmp/djas-shr-img
echo; echo "Done: $P pass, $F fail"
