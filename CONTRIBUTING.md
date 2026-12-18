# Contributing to DJ AppShare

Thanks for helping. Small, focused pull requests are easiest to review.

## Before you open a PR

1. Run it locally (see the README) and click through what you changed, in light and dark mode, on a phone-width window too.
2. Run the tests on a fresh local database: `scripts/api-test.sh` and `scripts/roles-test.sh`. All should pass.
3. `node --check src/worker.js`.

## House rules

- Plain JS, no framework, no build step. Keep pages fast.
- Every write route checks the user and role **on the server**. Never trust the page.
- Anything a moderator does gets a row in `mod_log`.
- Database changes: update `schema.sql` **and** add a new `seed/migrate-00N.sql`.
- Keep the look: the "Index card" style in `public/style.css`. No low-contrast text.
- Never commit secrets, `wrangler.jsonc` or `.dev.vars`.

## Found a security problem?

Please email danny@wasound.com instead of opening a public issue.

## Adding your app?

You don't need a PR for that: sign in at https://www.djappshare.org and press Share.
