#!/bin/bash
# GitHub pictures test (12/18): see scripts/pictures-test.mjs. Run them all: scripts/test-all.sh
exec node "$(dirname "$0")/pictures-test.mjs" "$@"
