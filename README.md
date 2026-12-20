# DJ AppShare

A public wiki of apps DJs build: crate tools, MIDI controllers, lights, business apps, anything.
Live at **https://www.djappshare.org**.

- Anyone signed in can add an app or edit a page. Every edit is kept; any version can be restored.
- Apps are not hosted here. Each page links out to the maker's GitHub or website.
- Up-votes, comments, videos, reports. Three reports hide a page until a moderator looks.
- Builders claim their own page, no email needed: tick "I am the builder" when sharing, or tap Claim on the page.
  GitHub apps need the repo owner's GitHub sign-in; website apps are claimed on trust, and moderators can take a wrong claim off.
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

## Quick start: run your own copy

Everything runs on your computer. No Cloudflare account, no keys, no real email.

You need: **Node 20+**, **git**, and (for the tests) `bash`, `curl`, `python3` and `openssl`. Mac and Linux work; on Windows use WSL.

```bash
git clone https://github.com/<you>/djappshare.git   # your fork
cd djappshare
npm install
cp wrangler.example.jsonc wrangler.jsonc   # the placeholder ids are fine for local dev
cp .dev.vars.example .dev.vars             # local settings: sign-in links on screen, you@example.com is admin
npm run seed                               # local database + sample apps + screenshots
npm run dev                                # http://localhost:8787
```

Open http://localhost:8787. You should see the sample apps.

- **Sign in:** press Sign in, type any email. With `DEV_LINKS=1` (already in `.dev.vars`) the sign-in link shows on screen instead of being emailed. Sign in as `you@example.com` to be admin (change `ADMIN_EMAILS` in `.dev.vars` to use another email).
- **GitHub and Google sign-in:** off unless you add keys. Their buttons just don't show. Email sign-in is all you need for local work. To try them, see `.dev.vars.example` and [GOOGLE-SETUP.md](GOOGLE-SETUP.md).
- **Start over:** `scripts/sql-local.sh seed/reset-local.sql` then `npm run seed`. Or delete the `.wrangler` folder.
- `npm install` may print an "install-scripts" warning on newer npm. It's safe to ignore: the dev server still runs.

## Tests

```bash
npm test                         # every suite, ~12 min
ONLY=api npm test                # one suite (api, roles, status, addons, pictures, leaderboard, profile, ...)
npm run check                    # quick: does src/worker.js parse
```

`npm test` runs `scripts/test-all.sh`. You don't start anything yourself: for each suite it starts its own dev server on a free port with an empty database in a temp folder, loads the sample data, runs the suite and stops the server. GitHub, Google, Gravatar and outside websites are faked on 127.0.0.1, so nothing leaves your computer. It ends with `DONE: all green` when everything passes. Output goes to `.test-results/` (git-ignored).

Want to help? Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the [starter ideas](GOOD-FIRST-ISSUES.md).

## Deploy (your own copy)

Only if you want your own live site. You don't need this to send a pull request.

1. Make a D1 database and an R2 bucket. In `wrangler.jsonc` put your account id, their ids, and **your own domain** in `routes`, `SITE_URL`, `APEX_HOST` and `FROM_EMAIL`.
2. Turn on Cloudflare Email Sending for your domain and set `FROM_EMAIL`.
3. `scripts/sql-remote.sh schema.sql` (fresh database).
4. Secrets: `npx wrangler secret put ADMIN_EMAILS` (and `ADMIN_GITHUB_IDS`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` if you use GitHub sign-in; `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` for Google, see GOOGLE-SETUP.md).
5. `npx wrangler deploy`.

Upgrading an older database: run the `seed/migrate-*.sql` files you haven't run yet, in order.

## Roles

`admin` (one person) > `moderator` > `user`. The admin is set by the `ADMIN_EMAILS` / `ADMIN_GITHUB_IDS` secrets or `users.role = 'admin'`. Only the admin adds or removes moderators. Every `/api/admin/*` route checks the role on the server.

## Contributing

Fork it, run it, make it better, send a pull request. See [CONTRIBUTING.md](CONTRIBUTING.md) and [GOOD-FIRST-ISSUES.md](GOOD-FIRST-ISSUES.md). Danny reviews every pull request; nothing goes live without him. Questions: danny@wasound.com.

## License

MIT. See [LICENSE](LICENSE).
