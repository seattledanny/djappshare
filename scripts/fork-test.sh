#!/bin/bash
# Fork invite test (Danny 12/19): the footer on every page invites people to fork the site, and About has a
# "Help build this site" section. Against a LOCAL server. Run it with the others: scripts/test-all.sh  (or ONLY=fork)
# Usage: scripts/fork-test.sh [base]
B="${1:-http://localhost:8787}"; P=0; F=0
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPO='https://github.com/seattledanny/djappshare'
ok() { echo "PASS $1"; P=$((P+1)); }; bad() { echo "FAIL $1: $2"; F=$((F+1)); }
get() { curl -s -m 10 "$@"; }
has() { case "$1" in *"$2"*) ok "$3";; *) bad "$3" "missing: $2";; esac; }

# footer: built in public/js/common.js, filled on every page that has <footer class="foot"></footer>
V=$(grep -o 'common.js?v=[0-9a-z]*' "$ROOT/public/js/page.js" | head -1 | cut -d= -f2)
JS=$(get "$B/js/common.js?v=$V")
has "$JS" 'class="forkline"' "footer has the fork line"
has "$JS" "This site is open source. <a href=\"$REPO\">Fork it and add a feature</a>" "fork line wording + repo link"
has "$JS" 'href="/about#build"' "fork line links to the About section"
# every page with a footer loads common.js (directly or through its page script), so every page shows the line
for f in "$ROOT"/public/*.html; do
  n=$(basename "$f")
  grep -q '<footer class="foot"></footer>' "$f" || continue
  s=$(grep 'type="module"' "$f" | grep -o 'src="/js/[^"?]*\.js' | head -1 | sed 's|src="||')
  if [ -n "$s" ] && grep -q "from './common.js" "$ROOT/public$s"; then ok "$n footer gets the fork line ($s)"; else bad "$n" "page script $s doesn't load common.js"; fi
done

# one cache-bust version everywhere, so no browser keeps an old common.js without the fork line
VERS=$(grep -rhoE '\.(js|css)\?v=[0-9a-z]+' "$ROOT/public" | cut -d= -f2 | sort -u)
[ "$(printf '%s\n' "$VERS" | wc -l | tr -d ' ')" = 1 ] && ok "one ?v= version in every page and script ($VERS)" || bad "cache-bust" "versions differ: $(echo $VERS)"

# About page section, as served
A=$(get "$B/about")
has "$A" 'id="build"' "About has the build section anchor"
has "$A" 'Help build this site' "About section heading"
has "$A" "href=\"$REPO\"" "About links the repo"
has "$A" "$REPO/blob/main/CONTRIBUTING.md" "About links CONTRIBUTING.md"
has "$A" "$REPO/blob/main/GOOD-FIRST-ISSUES.md" "About links the starter ideas"
has "$A" "$REPO/issues" "About links the issues list"
has "$A" 'Nothing goes live on this site without him' "About says Danny reviews every PR"
c=$(curl -s -m 10 -o /dev/null -w '%{http_code}' "$B/about"); [ "$c" = 200 ] && ok "About answers 200" || bad "About" "HTTP $c"

# the files those links point to ship in the repo
for f in CONTRIBUTING.md GOOD-FIRST-ISSUES.md README.md LICENSE .github/pull_request_template.md .github/ISSUE_TEMPLATE/feature.yml .github/ISSUE_TEMPLATE/bug.yml; do
  [ -s "$ROOT/$f" ] && ok "$f is there" || bad "$f" "missing"
done
echo; echo "fork: $P pass, $F fail"; [ "$F" = 0 ]
