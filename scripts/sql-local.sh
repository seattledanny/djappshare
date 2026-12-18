#!/bin/bash
# Run a SQL file against the LOCAL dev database only. Usage: scripts/sql-local.sh file.sql
P="$(cd "$(dirname "$0")/.." && pwd)"
"$P/node_modules/.bin/wrangler" d1 execute "${DB_NAME:-app-sharing}" --local --file "$1" --cwd "$P" -y 2>&1 | tail -3
