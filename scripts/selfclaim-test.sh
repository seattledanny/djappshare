#!/bin/bash
# Self-claim test (Danny 12/20): anyone can say they built an app, with no email and no Danny step.
#   Share form "I am the builder": website = claimed on trust; GitHub = only the repo owner's GitHub sign-in.
#   Claim on the page for unclaimed apps (same rules). Remove builder: the builder or a moderator (an admin's claim: admin only).
#   The builder badge then shows on the app page, cards, the builders board, People and the person page.
# LOCAL ONLY: run with the others, each on its own fresh database: scripts/test-all.sh
# Usage: DEV_SQL_KEY=... scripts/selfclaim-test.sh [base]
B="${1:-http://localhost:8787}"; O="Origin: $B"; P=0; F=0
ROOT="${ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
ok() { echo "PASS $1"; P=$((P+1)); }; bad() { echo "FAIL $1: $2"; F=$((F+1)); }
jar() { echo "/tmp/djas-sc-$1.jar"; }
# LOCAL test hook only (/api/dev/sql: needs DEV_SQL_KEY, DEV_LINKS=1 and a local SITE_URL; scripts/test-all.sh sets them)
sqlq() { curl -s -H "$O" -H 'content-type: application/json' -H "x-dev-sql: ${DEV_SQL_KEY:-}" -X POST "$B/api/dev/sql" -d "$(python3 -c 'import json,sys;print(json.dumps({"sql":sys.argv[1]}))' "$1")"; }
sqlx() { local r; r=$(sqlq "$1"); echo "$r" | grep -q '"ok":true' || echo "  (test setup SQL failed: $r)" >&2; }
sqlv() { sqlq "$1" | python3 -c "import json,sys;print(json.load(sys.stdin)['results'][0][0]['v'])"; }
tip() { local c; c=$(printf %s "$1" | cksum | cut -d' ' -f1); echo "10.$((c % 250)).$((c / 250 % 250)).$((c / 62500 % 250))"; }   # own address per test user (sign-in limit)
signin() { local J; J=$(jar $1); : > $J
  local L; L=$(curl -s -c $J -H "$O" -H 'content-type: application/json' -H "cf-connecting-ip: $(tip $1)" -X POST "$B/api/auth/email" -d "{\"email\":\"$1@example.com\"}" | python3 -c "import json,sys;print(json.load(sys.stdin).get('dev',''))")
  curl -s -b $J -c $J -H "$O" -o /dev/null -X POST "$B/api/auth/verify" -d "t=${L##*t=}"
  curl -s -b $J -c $J -H "$O" -H 'content-type: application/json' -X POST "$B/api/me/name" -d "{\"name\":\"$2\"}" >/dev/null; }
as() { local who=$1 m=$2 path=$3 data=${4:-}
  if [ "$who" = anon ]; then curl -s -H "$O" -H 'content-type: application/json' -X $m "$B$path" ${data:+-d "$data"}; return; fi
  local J; J=$(jar $who)
  if [ -n "$data" ]; then curl -s -b $J -H "$O" -H 'content-type: application/json' -X $m "$B$path" -d "$data"; else curl -s -b $J -H "$O" -X $m "$B$path"; fi; }
uid() { sqlv "SELECT id AS v FROM users WHERE email = '$1@example.com'"; }
rev() { curl -s "$B/api/apps/$1/history" | python3 -c "import json,sys;print(json.load(sys.stdin)['revisions'][0]['id'])"; }
# app <who> <slug> <python expression on a>
app() { as $1 GET /api/apps/$2 | python3 -c "import json,sys;a=json.load(sys.stdin)['app'];print($3)"; }
web() { python3 -c "import json,sys;print(json.dumps({'source':'website','website_url':sys.argv[1],'name':sys.argv[2],'tagline':'A test app','category':'Other','pricing':['Free'],'platforms':['Mac'],'i_built':sys.argv[3]=='1'}))" "$@"; }
gh() { python3 -c "import json,sys;print(json.dumps({'source':'github','repo':sys.argv[1],'name':sys.argv[2],'tagline':'A test app','category':'Other','pricing':['Free'],'platforms':['Mac'],'i_built':sys.argv[3]=='1'}))" "$@"; }
slug() { python3 -c "import json,sys;print(json.load(sys.stdin).get('slug',''))"; }
top() { curl -s "$B/api/apps/$1/history" | python3 -c "import json,sys;r=json.load(sys.stdin)['revisions'][0];print(r['who'],'|',r['summary'],'|',','.join(r['fields']))"; }

echo "Step 1 of 6: people"
for u in scana:'Ana Ruiz' scben:'Ben Park' sccal:'Cal Diaz' scdee:'Dee Fox' scgho:'Gho Owner' scghx:'Ghx Other' scgh5:'H Five' scmod:'Mo Derator' boss:'Boss'; do signin "${u%%:*}" "${u#*:}"; done
# old enough not to hit the new-account share limit (3 a day); scdee stays new for the claim limit test
sqlx "UPDATE users SET created_at = created_at - 30*86400 WHERE email GLOB 'sc*@example.com' AND email != 'scdee@example.com'"
sqlx "UPDATE users SET github_id = 424242, github_login = 'djtest' WHERE email = 'scgho@example.com'"
sqlx "UPDATE users SET github_id = 555, github_login = 'someone-else' WHERE email = 'scghx@example.com'"
sqlx "UPDATE users SET github_id = 999, github_login = 'H5BP' WHERE email = 'scgh5@example.com'"
sqlx "UPDATE users SET role = 'moderator' WHERE email = 'scmod@example.com'"
ANA=$(uid scana); BEN=$(uid scben); CAL=$(uid sccal); GHO=$(uid scgho); BOSS=$(uid boss)
[ -n "$ANA" ] && [ -n "$BOSS" ] && ok "test people signed in" || { bad "sign-in" "no ids"; exit 1; }

echo "Step 2 of 6: Share form, I am the builder"
r=$(as scana POST /api/apps "$(web https://ana-app.example.com/ 'Ana Tool' 1)"); S_ANA=$(echo "$r" | slug)
[ -n "$S_ANA" ] && ok "website app shared with I am the builder" || bad "share ana" "$r"
r=$(app scana $S_ANA "a['claimed'], a['is_builder'], a['builder_profile']['id'], a['builder']['name']")
[ "$r" = "True True $ANA Ana Ruiz" ] && ok "website + ticked: claimed by the sharer right away, badge in the Built by box ($r)" || bad "ana claimed" "$r"
r=$(as scben POST /api/apps "$(web https://ben-find.example.com/ 'Ben Find' 0)"); S_BEN=$(echo "$r" | slug)
r=$(app scben $S_BEN "a['claimed'], a['can_claim']"); [ "$r" = "False True" ] && ok "website, not ticked: shared unclaimed, Claim shows" || bad "ben unclaimed" "$r"
r=$(as scghx POST /api/apps "$(gh github.com/djtest/rich-app 'Rich App' 1)")
echo "$r" | grep -q 'Only the GitHub account djtest can say they built this. Sign in with GitHub as djtest' && ok "GitHub + ticked by a non-owner: told plainly to sign in as the owner" || bad "ghx ticked" "$r"
r=$(sqlv "SELECT COUNT(*) AS v FROM apps WHERE lower(repo) = 'djtest/rich-app'"); [ "$r" = 0 ] && ok "...and nothing posted, nothing claimed" || bad "ghx posted" "$r"
r=$(as scben POST /api/apps "$(gh github.com/djtest/rich-app 'Rich App' 1)"); echo "$r" | grep -q 'Only the GitHub account djtest' && ok "GitHub + ticked, no GitHub sign-in: same plain message" || bad "ben gh ticked" "$r"
r=$(as scgho POST /api/apps "$(gh github.com/djtest/rich-app 'Rich App' 0)"); S_RICH=$(echo "$r" | slug)
r=$(app scgho $S_RICH "a['claimed'], a['builder_profile']['id']"); [ "$r" = "True $GHO" ] && ok "GitHub repo owner signed in with GitHub: auto-claimed (as before)" || bad "owner auto" "$r"
r=$(as scghx POST /api/apps "$(gh github.com/h5bp/html5-boilerplate 'HTML5 BP' 0)"); S_H5=$(echo "$r" | slug)
r=$(app scghx $S_H5 "a['claimed'], a['can_claim'], a['is_owner']"); [ "$r" = "False True False" ] && ok "GitHub, not ticked, not the owner: shared unclaimed" || bad "h5 share" "$r"

echo "Step 3 of 6: Claim on the page"
r=$(as anon POST /api/apps/$S_BEN/claim '{}'); echo "$r" | grep -q 'Sign in first' && ok "signed out: can't claim" || bad "anon claim" "$r"
sqlx "UPDATE apps SET builder_name = NULL WHERE slug = '$S_BEN'"
r=$(as sccal POST /api/apps/$S_BEN/claim '{}'); echo "$r" | grep -q '"ok":true' && ok "website app: any signed-in person can claim (trust)" || bad "cal claim" "$r"
r=$(app scben $S_BEN "a['claimed'], a['builder_profile']['name'], a['builder']['name'], a['can_claim']"); [ "$r" = "True Cal Diaz Cal Diaz False" ] && ok "claimed: badge + their name fills an empty Built by ($r)" || bad "after claim" "$r"
r=$(top $S_BEN); [ "$r" = "Cal Diaz | Claimed the page as the builder | builder_name" ] && ok "claim is a line in the page history ($r)" || bad "history" "$r"
r=$(app scben $S_BEN "[c['who'] for c in a.get('contributors') or []]"); echo "$r" | grep -q 'Cal' && bad "claimer listed as a contributor" "$r" || ok "claiming isn't counted as an edit (not a contributor)"
r=$(as scana POST /api/apps/$S_BEN/claim '{}'); echo "$r" | grep -q 'already claimed' && ok "a claimed app can't be claimed again" || bad "reclaim" "$r"
r=$(as scben POST /api/apps/$S_H5/claim '{}'); echo "$r" | grep -q 'Sign in with GitHub as h5bp' && ok "GitHub app, no GitHub sign-in: blocked" || bad "h5 ben" "$r"
r=$(as scghx POST /api/apps/$S_H5/claim '{}'); echo "$r" | grep -q 'Only the GitHub account h5bp can claim' && ok "GitHub app, wrong GitHub account: blocked" || bad "h5 ghx" "$r"
r=$(as scgh5 POST /api/apps/$S_H5/claim '{}'); echo "$r" | grep -q 'Only the GitHub account h5bp' && ok "same login but a different GitHub id: blocked" || bad "h5 id" "$r"
sqlx "UPDATE apps SET builder_github_id = NULL WHERE slug = '$S_H5'"
r=$(as scgh5 POST /api/apps/$S_H5/claim '{}'); echo "$r" | grep -q 'Only the GitHub account h5bp' && ok "page with no GitHub id yet: a matching login alone isn't proof (GitHub is asked)" || bad "h5 login" "$r"
r=$(sqlv "SELECT builder_github_id AS v FROM apps WHERE slug = '$S_H5'"); [ "$r" = 1136800 ] && ok "...the real owner id from GitHub is kept for next time" || bad "h5 id kept" "$r"
sqlx "UPDATE users SET github_id = 1136800 WHERE email = 'scgh5@example.com'"
r=$(as scgh5 POST /api/apps/$S_H5/claim '{}'); echo "$r" | grep -q '"ok":true' && ok "the repo owner's GitHub id claims it" || bad "h5 owner" "$r"
sqlx "UPDATE apps SET claimed_by = NULL, locked = 1 WHERE slug = 'music-guide'"
r=$(app scana music-guide "a['can_claim']"); [ "$r" = False ] && ok "locked page: no Claim button" || bad "locked button" "$r"
r=$(as scana POST /api/apps/music-guide/claim '{}'); echo "$r" | grep -q 'locked' && ok "a moderator's page lock also stops claims" || bad "locked" "$r"
sqlx "UPDATE apps SET locked = 0, hidden = 1 WHERE slug = 'music-guide'"
r=$(as scana POST /api/apps/music-guide/claim '{}'); echo "$r" | grep -q 'Not found' && ok "hidden page: can't claim" || bad "hidden" "$r"
sqlx "UPDATE apps SET hidden = 0 WHERE slug = 'music-guide'"
sqlx "UPDATE users SET banned_at = 1 WHERE email = 'scben@example.com'"
r=$(as scben POST /api/apps/music-guide/claim '{}'); echo "$r" | grep -q "can't post or edit" && ok "banned account: can't claim" || bad "banned" "$r"
sqlx "UPDATE users SET banned_at = NULL WHERE email = 'scben@example.com'"
sqlx "UPDATE apps SET claimed_by = NULL WHERE slug IN ('sw1tcher', 'mf3d-control', 'mf3d-fx-lab')"
r1=$(as scdee POST /api/apps/sw1tcher/claim '{}'); r2=$(as scdee POST /api/apps/mf3d-control/claim '{}'); r3=$(as scdee POST /api/apps/mf3d-fx-lab/claim '{}')
[ "$(printf '%s\n%s\n' "$r1" "$r2" | grep -c '"ok":true')" = 2 ] && echo "$r3" | grep -q 'most apps you can claim in a day' && ok "spam brake: a new account claims 2 a day, then waits" || bad "claim limit" "$r1 / $r2 / $r3"
r=$(sqlv "SELECT IFNULL(claimed_by, 0) AS v FROM apps WHERE slug = 'mf3d-fx-lab'"); [ "$r" = 0 ] && ok "...the 3rd stays unclaimed" || bad "3rd claimed" "$r"

echo "Step 4 of 6: the badge shows everywhere"
as scana POST /api/apps/$S_BEN/vote >/dev/null
r=$(curl -s "$B/api/apps" | python3 -c "import json,sys;a=[x for x in json.load(sys.stdin)['apps'] if x['slug']=='$S_BEN'][0];print(a['claimed'], a['builder']['name'])"); [ "$r" = "True Cal Diaz" ] && ok "cards: claimed, 'by Cal Diaz'" || bad "cards" "$r"
r=$(curl -s "$B/api/people" | python3 -c "import json,sys;print([p['built'] for p in json.load(sys.stdin)['people'] if p['id']==$CAL])"); [ "$r" = "[['Ben Find']]" ] && ok "People: Cal is a builder of Ben Find" || bad "people" "$r"
r=$(curl -s "$B/api/people/$CAL" | python3 -c "import json,sys;d=json.load(sys.stdin)['person'];print(d['counts']['built'], [a['slug'] for a in d['built']])"); [ "$r" = "1 ['$S_BEN']" ] && ok "person page: built list has the app" || bad "person" "$r"
code=$(curl -s -o /dev/null -w '%{http_code}' -L "$B/u/$CAL"); [ "$code" = 200 ] && ok "person page /u/<id> answers (200)" || bad "/u/id" "$code"
r=$(curl -s "$B/api/leaderboard/builders?period=week" | python3 -c "import json,sys;d=json.load(sys.stdin);print([(b['name'], b['apps']) for b in d['rows'] if b['id']==$CAL], d['claimed_any'])"); [ "$r" = "[('Cal Diaz', ['Ben Find'])] True" ] && ok "builders board: Cal with Ben Find" || bad "board" "$r"
r=$(curl -s "$B/api/people" | python3 -c "import json,sys;print([p['built'] for p in json.load(sys.stdin)['people'] if p['id']==$ANA])"); echo "$r" | grep -q 'Ana Tool' && ok "People: a share-form claim counts too (Ana Tool)" || bad "people ana" "$r"

echo "Step 5 of 6: Remove builder"
r=$(app scben $S_BEN "a['can_unclaim']"); [ "$r" = False ] && ok "others don't see Remove builder" || bad "ben sees" "$r"
r=$(app sccal $S_BEN "a['can_unclaim']"); [ "$r" = True ] && ok "the builder can take themself off" || bad "cal sees" "$r"
r=$(app scmod $S_BEN "a['can_unclaim']"); [ "$r" = True ] && ok "moderators see Remove builder" || bad "mod sees" "$r"
r=$(app boss $S_BEN "a['can_unclaim']"); [ "$r" = True ] && ok "admin sees Remove builder" || bad "boss sees" "$r"
r=$(as scben POST /api/apps/$S_BEN/unclaim '{}'); echo "$r" | grep -q 'Only the builder or a moderator' && ok "others can't remove the builder" || bad "ben unclaim" "$r"
r=$(as sccal PUT /api/apps/$S_BEN "{\"support_url\":\"https://ko-fi.com/caldiaz\",\"base_rev\":$(rev $S_BEN)}"); echo "$r" | grep -q '"ok":true' && ok "builder adds a Support link" || bad "support" "$r"
r=$(as sccal POST /api/apps/$S_BEN/videos '{"url":"https://youtu.be/scclaim01"}'); echo "$r" | grep -q '"ok":true' && ok "builder adds a walkthrough (pinned)" || bad "video" "$r"
r=$(sqlv "SELECT pinned AS v FROM videos WHERE url LIKE '%scclaim01%'"); [ "$r" = 1 ] && ok "...it is pinned" || bad "pinned" "$r"
r=$(as scmod POST /api/apps/$S_BEN/unclaim '{}'); echo "$r" | grep -q '"ok":true' && ok "moderator removes the builder" || bad "mod unclaim" "$r"
r=$(app scben $S_BEN "a['claimed'], a['support_url'], a['can_claim'], [v['pinned'] for v in a['videos']]"); [ "$r" = "False None True [0]" ] && ok "unclaimed again: Support link off, video unpinned, Claim shows ($r)" || bad "after unclaim" "$r"
r=$(app scben $S_BEN "a['builder']['name']"); [ "$r" = None ] && ok "the name their claim filled in goes too (cards stop saying by Cal)" || bad "name cleared" "$r"
r=$(top $S_BEN); echo "$r" | grep -q '^Mo Derator | Removed the builder | builder_name,support_url' && ok "in the page history ($r)" || bad "unclaim history" "$r"
r=$(as boss GET /api/admin/log | python3 -c "import json,sys;print([l['detail'] for l in json.load(sys.stdin)['log'] if l['action']=='unclaim'])"); [ "$r" = "['Ben Find: Cal Diaz']" ] && ok "in the moderator log ($r)" || bad "mod log" "$r"
r=$(curl -s "$B/api/people/$CAL" | python3 -c "import json,sys;d=json.load(sys.stdin).get('person') or {'counts':{'built':0}};print(d['counts']['built'])"); [ "$r" = 0 ] && ok "badge gone from the person page" || bad "person after" "$r"
r=$(curl -s "$B/api/people" | python3 -c "import json,sys;print([p['built'] for p in json.load(sys.stdin)['people'] if p['id']==$CAL])"); echo "$r" | grep -q 'Ben Find' && bad "still a builder in People" "$r" || ok "badge gone from People"
r=$(as scana POST /api/apps/$S_BEN/claim '{}'); echo "$r" | grep -q '"ok":true' && ok "someone else can claim it now" || bad "ana reclaim" "$r"
r=$(as scana POST /api/apps/$S_BEN/unclaim '{}'); echo "$r" | grep -q '"ok":true' && ok "builder takes themself off" || bad "self unclaim" "$r"
r=$(top $S_BEN); echo "$r" | grep -q '^Ana Ruiz | Gave up the builder claim' && ok "self removal in the history ($r)" || bad "self history" "$r"
r=$(as scmod POST /api/apps/$S_BEN/unclaim '{}'); echo "$r" | grep -q 'Nobody has claimed' && ok "nothing to remove on an unclaimed app" || bad "double unclaim" "$r"
r=$(as boss POST /api/apps/$S_BEN/claim '{}'); echo "$r" | grep -q '"ok":true' && ok "admin claims one" || bad "boss claim" "$r"
r=$(app scmod $S_BEN "a['can_unclaim']"); [ "$r" = False ] && ok "a moderator doesn't see Remove builder on the admin's claim" || bad "mod sees admin" "$r"
r=$(as scmod POST /api/apps/$S_BEN/unclaim '{}'); echo "$r" | grep -q 'Only Danny' && ok "...and can't take the admin's claim off" || bad "mod vs admin" "$r"
r=$(as boss POST /api/apps/$S_H5/unclaim '{}'); echo "$r" | grep -q '"ok":true' && ok "admin removes another builder" || bad "boss unclaim" "$r"

echo "Step 6 of 6: hand-set claims stay, no email-Danny path left"
r=$(sqlv "SELECT IFNULL(claimed_by, 0) AS v FROM apps WHERE slug = 'cratescrape'"); [ "$r" != 0 ] && ok "a hand-set claim (cratescrape) is untouched" || bad "cratescrape" "$r"
hits=$(grep -rniE 'email danny to claim|danny will hand it over|to claim a website app|claim .* on DJ AppShare' "$ROOT/src" "$ROOT/public" "$ROOT/README.md" "$ROOT/CONTRIBUTING.md" 2>/dev/null)
[ -z "$hits" ] && ok "no email-Danny-to-claim text in the code, pages or docs" || bad "email path left" "$hits"
grep -q 'id="ibuilt"' "$ROOT/public/submit.html" && ok "Share form has the I am the builder box" || bad "checkbox" "missing"

echo; echo "$P passed, $F failed"
[ $F = 0 ]
