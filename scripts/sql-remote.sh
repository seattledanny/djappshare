#!/bin/bash
# Run a SQL file against the REMOTE (live) database. Usage: scripts/sql-remote.sh file.sql
P="$(cd "$(dirname "$0")/.." && pwd)"
WRANGLER_HIDE_BANNER=true "$P/node_modules/.bin/wrangler" d1 execute "${DB_NAME:-app-sharing}" --remote --file "$1" --cwd "$P" -y 2>&1 | tail -3
