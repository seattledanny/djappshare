# DJ AppShare

A public wiki of apps DJs build: crate tools, MIDI controllers, lights, business apps, anything.
Live at **https://www.djappshare.org**.

- Anyone signed in can add an app or edit a page. Every edit is kept; any version can be restored.
- Apps are not hosted here. Each page links out to the maker's GitHub or website.
- Up-votes, comments, videos, reports. Three reports hide a page until a moderator looks.
- Builders can claim their page (GitHub apps by repo owner) and lock their own links.
- Moderators handle reports, hide pages, lock pages, revert edits and ban accounts. Every action is logged.

## Stack

One Cloudflare Worker with static assets. No framework, no build step.

| Part | What |
|---|---|
| `src/worker.js` | API, sign-in, roles, `/app/<slug>` pages (HTMLRewriter), `/admin` back end, daily link-check cron |
| `public/` | HTML pages, `style.css`, plain JS in `public/js/` |
| D1 (SQLite) | `schema.sql` for a fresh database; `seed/migrate-*.sql` for upgrades |
| R2 | screenshots |
| Email | Cloudflare Email Sending (`send_email` binding) for magic-link sign-in |
| GitHub OAuth | optional second sign-in |

## Local dev

Needs Node 20+.

```bash
npm install
cp wrangler.example.jsonc wrangler.jsonc     # local dev works with the placeholder ids
cp .dev.vars.example .dev.vars               # DEV_LINKS=1 shows sign-in links on screen
scripts/seed.sh --local                      # schema + sample apps + screenshots
npx wrangler dev --local                     # http://localhost:8787
```

Sign in with any email; the link shows on screen (local only). To be admin locally, put your email in `ADMIN_EMAILS` in `.dev.vars`.

## Tests

Run against a local server on a freshly seeded database (`scripts/sql-local.sh seed/reset-local.sql` then `scripts/seed.sh --local`):

```bash
scripts/api-test.sh http://localhost:8787            # sign-in, wiki edits, votes, uploads, abuse limits
scripts/roles-test.sh http://localhost:8787          # roles + moderation (start the server with ADMIN_EMAILS=boss@example.com)
node scripts/apex-test.mjs                            # bare domain redirects to www
```

## Deploy (your own copy)

1. Make a D1 database and an R2 bucket, put their ids and your domain in `wrangler.jsonc`.
2. Turn on Cloudflare Email Sending for your domain and set `FROM_EMAIL`.
3. `scripts/sql-remote.sh schema.sql` (fresh database).
4. Secrets: `npx wrangler secret put ADMIN_EMAILS` (and `ADMIN_GITHUB_IDS`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` if you use GitHub sign-in).
5. `npx wrangler deploy`.

Upgrading an older database: run the `seed/migrate-*.sql` files you haven't run yet, in order.

## Roles

`admin` (one person) > `moderator` > `user`. The admin is set by the `ADMIN_EMAILS` / `ADMIN_GITHUB_IDS` secrets or `users.role = 'admin'`. Only the admin adds or removes moderators. Every `/api/admin/*` route checks the role on the server.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Questions: danny@wasound.com.

## License

MIT. See [LICENSE](LICENSE).
