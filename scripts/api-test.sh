#!/bin/bash
# End-to-end API test against a running server. Usage: scripts/api-test.sh [base] [email]
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
B="${1:-http://localhost:8787}"
EMAIL="${2:-tester@example.com}"
J=$(mktemp); O="Origin: $B"
ok() { echo "PASS $1"; }; bad() { echo "FAIL $1: $2"; }
post() { curl -s -b $J -c $J -H "$O" -H 'content-type: application/json' -X POST "$B$1" -d "$2"; }
# edits must name the version they're based on; fill in the newest one unless the test sets it
withrev() { python3 -c "import json,sys,urllib.request;d=json.loads(sys.argv[1])
if 'base_rev' not in d: d['base_rev']=json.load(urllib.request.urlopen(sys.argv[2]))['revisions'][0]['id']
print(json.dumps(d))" "$1" "$B/api/apps/$2/history"; }
put() { curl -s -b $J -c $J -H "$O" -H 'content-type: application/json' -X PUT "$B$1" -d "$(withrev "$2" "${1##*/}")"; }
postrev() { post "$1" "$(withrev "$2" "$(echo "$1" | cut -d/ -f4)")"; }
revs() { curl -s -b $J "$B/api/apps/$1/history" | python3 -c "import json,sys;d=json.load(sys.stdin);print(len(d['revisions']), d['revisions'][0]['id'], d['revisions'][-1]['id'])"; }

r=$(curl -s -X POST "$B/api/auth/email" -H 'content-type: application/json' -d '{"email":"x@y.com"}'); echo "$r" | grep -q 'Bad origin' && ok "no-origin POST blocked" || bad "csrf" "$r"
r=$(post /api/auth/email "{\"email\":\"$EMAIL\",\"next\":\"/app/cratescrape\"}")
LINK=$(echo "$r" | python3 -c "import json,sys;print(json.load(sys.stdin).get('dev',''))")
[ -n "$LINK" ] && ok "email link issued" || { bad "email link" "$r"; exit 1; }
T=${LINK##*t=}
code=$(curl -s -o /dev/null -w '%{http_code}' "$LINK"); [ "$code" = 200 ] && ok "verify page GET (no sign-in on GET)" || bad "verify GET" $code
loc=$(curl -s -b $J -c $J -H "$O" -o /dev/null -w '%{http_code} %{redirect_url}' -X POST "$B/api/auth/verify" -d "t=$T"); echo "$loc" | grep -q '303 .*/app/cratescrape' && ok "verify POST -> signed in, back to page" || bad "verify POST" "$loc"
loc=$(curl -s -H "$O" -o /dev/null -w '%{redirect_url}' -X POST "$B/api/auth/verify" -d "t=$T"); echo "$loc" | grep -q 'expired' && ok "link is single-use" || bad "single use" "$loc"
r=$(curl -s -b $J "$B/api/me"); echo "$r" | grep -q '"needs_name":true' && ok "new user asked for a name" || bad "me" "$r"
r=$(post /api/me/name '{"name":"<b>x"}'); echo "$r" | grep -q error && ok "bad name rejected" || bad "name validation" "$r"
r=$(post /api/me/name '{"name":"test.dj"}'); echo "$r" | grep -q '"test.dj"' && ok "name saved" || bad "name" "$r"
r=$(post /api/apps/cratescrape/vote '{}'); echo "$r" | grep -q '"voted":true,"votes":1' && ok "vote on" || bad "vote" "$r"
r=$(post /api/apps/cratescrape/vote '{}'); echo "$r" | grep -q '"voted":false,"votes":0' && ok "vote off (toggle)" || bad "unvote" "$r"
post /api/apps/cratescrape/vote '{}' >/dev/null
r=$(post /api/apps/cratescrape/comments '{"body":"Does it read <script>alert(1)</script> rekordbox?"}'); CID=$(echo "$r" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))"); [ -n "$CID" ] && ok "comment posted" || bad "comment" "$r"
r=$(post /api/apps/cratescrape/comments "{\"body\":\"reply here\",\"parent_id\":$CID}"); RID=$(echo "$r" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))")
r=$(post /api/apps/cratescrape/comments "{\"body\":\"reply to reply\",\"parent_id\":$RID}")
r=$(curl -s -b $J "$B/api/apps/cratescrape" | python3 -c "
import json,sys;a=json.load(sys.stdin)['app'];c=a['comments_list'];print(len(c), sorted(set(x['parent_id'] for x in c if x['parent_id'])), a['comments'])")
[ "$r" = "3 [$CID] 3" ] && ok "replies flatten to one level" || bad "replies" "$r"
r=$(post /api/apps/cratescrape/videos '{"url":"https://evil.com/x"}'); echo "$r" | grep -q 'YouTube, Vimeo' && ok "non-video link rejected" || bad "video validate" "$r"
r=$(post /api/apps/cratescrape/videos '{"url":"https://www.youtube.com/watch?v=jNQXAC9IVRw"}'); echo "$r" | grep -q '"ok":true' && ok "YouTube link added" || bad "video" "$r"
r=$(curl -s -b $J "$B/api/apps/cratescrape" | python3 -c "import json,sys;v=json.load(sys.stdin)['app']['videos'][0];print(v['title'],'|',bool(v['thumb']),'|',v['pinned'])"); echo "  video: $r"
VID=$(curl -s -b $J "$B/api/apps/cratescrape" | python3 -c "import json,sys;print(json.load(sys.stdin)['app']['videos'][0]['id'])")
VREV=$(revs cratescrape | cut -d' ' -f2)
r=$(curl -s -b $J -X DELETE -H "$O" "$B/api/videos/$VID"); echo "$r" | grep -q ok && ok "wiki: walkthrough taken off" || bad "video off" "$r"
r=$(postrev /api/apps/cratescrape/revert "{\"rev_id\":$VREV}"); echo "$r" | grep -q videos && ok "walkthrough restored from history" || bad "video restore" "$r"
r=$(curl -s "$B/api/apps/cratescrape" | python3 -c "import json,sys;print(len(json.load(sys.stdin)['app']['videos']))"); [ "$r" = 1 ] && ok "video visible again" || bad "video back" "$r"
r=$(post /api/report "{\"type\":\"comment\",\"id\":$CID,\"reason\":\"spam\"}"); echo "$r" | grep -q ok && ok "report sent" || bad "report" "$r"
r=$(post /api/apps/cratescrape/claim '{}'); echo "$r" | grep -q 'already claimed' && ok "claimed app can't be claimed again" || bad "claim" "$r"
# --- wiki: anyone signed in edits; builder lock on a claimed page; history; restore ---
R0=$(revs cratescrape); BASE=$(echo $R0 | cut -d' ' -f3); LATEST=$(echo $R0 | cut -d' ' -f2)
r=$(put /api/apps/cratescrape "{\"tagline\":\"Vandal was here\",\"summary\":\"test edit\",\"base_rev\":$LATEST}"); echo "$r" | grep -q '"changed":\["tagline"\]' && ok "wiki: stranger edited the one-liner" || bad "wiki edit" "$r"
r=$(put /api/apps/cratescrape "{\"tagline\":\"again\",\"base_rev\":$LATEST}"); echo "$r" | grep -q 'Someone just edited' && ok "wiki: stale edit blocked (409)" || bad "stale edit" "$r"
r=$(put /api/apps/cratescrape '{"website_url":"https://evil.example.com"}'); echo "$r" | grep -q 'builder claimed' && ok "builder lock: download link" || bad "lock link" "$r"
r=$(put /api/apps/cratescrape '{"builder_line":"pwned"}'); echo "$r" | grep -q 'builder claimed' && ok "builder lock: Built by box" || bad "lock builder" "$r"
r=$(put /api/apps/cratescrape '{"tagline":"Vandal was here"}'); echo "$r" | grep -q 'Nothing changed' && ok "no-op edit refused" || bad "noop" "$r"
r=$(put /api/apps/cratescrape '{"pricing":[]}'); echo "$r" | grep -q 'Pick at least one' && ok "edit still validated" || bad "edit validate" "$r"
r=$(curl -s -b $J "$B/api/apps/cratescrape" | python3 -c "import json,sys;a=json.load(sys.stdin)['app'];print(a['tagline'],'|',[c['who'] for c in a['contributors']],'|',a['edits'],'|',a['locked'])"); echo "$r" | grep -q "Vandal was here | \['test.dj'\] | 4 |" && ok "contributors + edit count: $r" || bad "contributors" "$r"
L=$(revs cratescrape | cut -d' ' -f2)
r=$(post /api/apps/cratescrape/revert "{\"rev_id\":$LATEST,\"base_rev\":$L}"); echo "$r" | grep -q '"changed":\["tagline"\]' && ok "restore earlier version" || bad "revert" "$r"
r=$(curl -s "$B/api/apps/cratescrape" | python3 -c "import json,sys;print(json.load(sys.stdin)['app']['tagline'])"); echo "$r" | grep -qv Vandal && ok "one-liner back: $r" || bad "revert result" "$r"
r=$(curl -s "$B/api/apps/cratescrape/history" | python3 -c "import json,sys;d=json.load(sys.stdin);r=d['revisions'][0];print(r['revert_of'],r['fields'],len(d['revisions']))"); [ "${r% *}" = "$LATEST ['tagline']" ] && ok "history shows restore ($r)" || bad "history" "$r"
r=$(postrev /api/apps/cratescrape/revert "{\"rev_id\":$LATEST}"); echo "$r" | grep -q 'already looks like' && ok "restore to same state refused" || bad "revert noop" "$r"
r=$(curl -s -b $J -X DELETE -H "$O" "$B/api/apps/cratescrape"); echo "$r" | grep -q 'Only Danny or the builder' && ok "stranger can't remove a page" || bad "delete authz" "$r"
code=$(curl -s -o /dev/null -w '%{http_code}' "$B/app/cratescrape/history"); [ "$code" = 200 ] && ok "history page serves" || bad "history page" $code
r=$(curl -s "$B/api/apps/cratescrape/history" -X POST -H "$O"); echo "$r" | grep -q 'Not found' && ok "history is read-only" || bad "history post" "$r"
r=$(curl -s -H "$O" -H 'content-type: application/json' -X PUT "$B/api/apps/cratescrape" -d '{"tagline":"anon"}'); echo "$r" | grep -q 'Sign in' && ok "signed-out edit refused" || bad "anon edit" "$r"
r=$(curl -s -b $J "$B/api/admin/queue"); echo "$r" | grep -q 'Moderators only' && ok "admin queue locked" || bad "admin" "$r"
r=$(curl -s -b $J "$B/api/github?repo=github.com/h5bp/html5-boilerplate"); echo "$r" | python3 -c "
import json,sys;d=json.load(sys.stdin)
if 'error' in d: print('FAIL github fetch:',d['error'])
else: print('PASS github fetch:',d['name'],'|',d['stars'],'stars |',d['license'],'|',d['release_tag'],'|',len(d['shots']),'shots |',d['builder']['login'],'| about',len(d['about']),'chars')"
r=$(curl -s -b $J "$B/api/github?repo=github.com/seattledanny/cratescrape"); echo "$r" | grep -q 'error' && ok "private repo refused ($(echo $r | cut -c1-60))" || bad "private" "$r"
r=$(post /api/apps '{"source":"github","repo":"github.com/h5bp/html5-boilerplate","name":"HTML5 Boilerplate","tagline":"Test","category":"Other","pricing":[],"platforms":["Web"]}'); echo "$r" | grep -q 'Pick at least one' && ok "required pricing enforced" || bad "required" "$r"
r=$(post /api/apps '{"source":"github","repo":"github.com/h5bp/html5-boilerplate","name":"HTML5 Boilerplate","tagline":"Test listing","category":"Other","pricing":["Free","Open source"],"platforms":["Web"],"tags":["a","b","c","d","e","f"],"shots":["javascript:alert(1)","https://evil.com/x.png"]}')
SLUG=$(echo "$r" | python3 -c "import json,sys;print(json.load(sys.stdin).get('slug',''))"); [ -n "$SLUG" ] && ok "GitHub app posted: $SLUG" || bad "post github app" "$r"
r=$(curl -s -b $J "$B/api/apps/$SLUG" | python3 -c "import json,sys;a=json.load(sys.stdin)['app'];print(len(a['tags']),a['shots'],a['claimed'],a['can_remove'],a['builder']['login'],a['stars'] is not None)"); echo "  posted app: $r (expect 5 [] False True h5bp True)"
r=$(put /api/apps/$SLUG '{"builder_links":[{"kind":"github","url":"https://github.com/evil"},{"kind":"site","url":"https://h5bp.org"}]}'); r=$(curl -s "$B/api/apps/$SLUG" | python3 -c "import json,sys;print([l['url'] for l in json.load(sys.stdin)['app']['builder']['links'] if l['kind']=='github'])"); [ "$r" = "['https://github.com/h5bp']" ] && ok "GitHub link can't be faked" || bad "gh link" "$r"
r=$(put /api/apps/$SLUG '{"website_url":"https://evil.example.com"}'); echo "$r" | grep -q 'New accounts' && ok "new accounts can't change links" || bad "new acct link" "$r"
r=$(post /api/apps '{"source":"github","repo":"github.com/h5bp/html5-boilerplate","name":"x","tagline":"x","category":"Other","pricing":["Free"],"platforms":["Web"]}'); echo "$r" | grep -q 'already shared' && ok "duplicate repo blocked" || bad "dupe" "$r"
r=$(curl -s -b $J -X DELETE -H "$O" "$B/api/apps/$SLUG"); echo "$r" | grep -q ok && ok "sharer removed own app" || bad "remove own" "$r"
code=$(curl -s -o /dev/null -w '%{http_code}' "$B/app/$SLUG"); [ "$code" = 404 ] && ok "removed app page 404" || bad "removed page" $code
H=$(curl -sI "$B/app/cratescrape"); echo "$H" | grep -qi "content-security-policy" && ok "CSP on app page" || bad "csp" ""
H=$(curl -sI "$B/"); echo "$H" | grep -qi "content-security-policy" && ok "CSP on home" || bad "csp home" ""
curl -s "$B/app/cratescrape" | grep -q '<script>alert' && bad "XSS in inline data" "" || ok "no raw <script> from comments in page"
for N in '/%09/evil.com' '//evil.com' '/\\evil.com' 'https://evil.com'; do
  rr=$(curl -s -H "$O" -H 'content-type: application/json' -X POST "$B/api/auth/email" -d "{\"email\":\"redir$RANDOM@example.com\",\"next\":\"$(python3 -c "import urllib.parse,sys;print(urllib.parse.unquote(sys.argv[1]).replace(chr(9),'\\\\t'))" "$N")\"}")
  TT=$(echo "$rr" | python3 -c "import json,sys;print(json.load(sys.stdin)['dev'].split('t=')[1])")
  L=$(curl -s -H "$O" -o /dev/null -w '%{redirect_url}' -X POST "$B/api/auth/verify" -d "t=$TT")
  echo "$L" | grep -q 'evil' && bad "open redirect $N" "$L" || ok "next=$N stays on site ($L)"
done
rm -f $J

# --- website path: upload + post + edit + remove ---
J=$(mktemp)
r=$(post /api/auth/email '{"email":"web-tester@example.com"}'); T=$(echo "$r" | python3 -c "import json,sys;print(json.load(sys.stdin)['dev'].split('t=')[1])")
curl -s -b $J -c $J -H "$O" -o /dev/null -X POST "$B/api/auth/verify" -d "t=$T"; post /api/me/name '{"name":"web.tester"}' >/dev/null
r=$(curl -s -b $J -H "$O" -F "file=@$ROOT/public/favicon.svg;type=image/png" "$B/api/upload"); echo "$r" | grep -q 'PNG, JPG' && ok "fake image (svg as png) refused" || bad "sniff" "$r"
r=$(curl -s -b $J -H "$O" -F "file=@$ROOT/seed/fxlab.png" "$B/api/upload"); U=$(echo "$r" | python3 -c "import json,sys;print(json.load(sys.stdin).get('url',''))"); [ -n "$U" ] && ok "png uploaded $U" || bad "upload" "$r"
ct=$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "$B$U"); [ "$ct" = "200 image/png" ] && ok "uploaded image served" || bad "serve" "$ct"
r=$(post /api/apps "{\"source\":\"website\",\"website_url\":\"example.org\",\"name\":\"Test Site App\",\"tagline\":\"Just a test\",\"category\":\"Other\",\"pricing\":[\"Paid\"],\"platforms\":[\"Windows\"],\"shots\":[\"$U\"],\"builder_name\":\"Someone Else\"}")
S2=$(echo "$r" | python3 -c "import json,sys;print(json.load(sys.stdin).get('slug',''))"); [ -n "$S2" ] && ok "website app posted" || bad "web post" "$r"
r=$(curl -s -b $J "$B/api/apps/$S2" | python3 -c "import json,sys;a=json.load(sys.stdin)['app'];print(a['website_url'],a['builder']['name'],a['claimed'],a['shots'])"); echo "  web app: $r"
r=$(put /api/apps/$S2 "{\"name\":\"Test Site App 2\",\"tagline\":\"Edited\",\"website_url\":\"https://example.org\",\"category\":\"Video\",\"pricing\":[\"Paid\"],\"platforms\":[\"Windows\"],\"shots\":[\"$U\"]}"); echo "$r" | grep -q ok && ok "sharer edited" || bad "edit" "$r"
J1=$J; J=$(mktemp)
r=$(post /api/auth/email '{"email":"third@example.com"}'); T=$(echo "$r" | python3 -c "import json,sys;print(json.load(sys.stdin)['dev'].split('t=')[1])")
curl -s -b $J -c $J -H "$O" -o /dev/null -X POST "$B/api/auth/verify" -d "t=$T"; post /api/me/name '{"name":"third.dj"}' >/dev/null
r=$(put /api/apps/$S2 '{"builder_line":"Makes things","about":"Line one\n\n- a\n- b"}'); echo "$r" | grep -q ok && ok "wiki: unclaimed Built by box open to all" || bad "open builder" "$r"
rm -f $J; J=$J1
r=$(curl -s -b $J -X DELETE -H "$O" "$B/api/apps/$S2"); echo "$r" | grep -q 'Only Danny' && ok "starter can't remove after others edit" || bad "remove after edits" "$r"
rm -f $J
