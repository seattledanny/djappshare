#!/bin/bash
# Website Fetch test (12/19): see scripts/webfetch-test.mjs. Run them all: scripts/test-all.sh
exec node "$(dirname "$0")/webfetch-test.mjs" "$@"
