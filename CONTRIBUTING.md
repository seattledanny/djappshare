# Contributing to DJ AppShare

Thanks for helping. This site is built by DJs for DJs, and anyone can make it better.

**How it works:** fork the repo, run it on your computer, make one change, open a pull request. Danny reviews every pull request himself. Nothing goes live on www.djappshare.org without him.

Not sure what to build? See [GOOD-FIRST-ISSUES.md](GOOD-FIRST-ISSUES.md). Have an idea but don't code? Open an issue (Feature idea or Bug).

## 1. Run it

Follow the quick start in the [README](README.md#quick-start-run-your-own-copy). It takes a few minutes and needs no accounts or keys.

## 2. Make your change

- **Small pull requests.** One feature or one fix each. Small ones get reviewed fast; big ones wait.
- **Talk first on big ideas.** Open an issue before you start anything large, so you don't build something we can't merge.
- Database changes: update `schema.sql` **and** add the next `seed/migrate-0NN.sql` for live databases.
- New API route or behavior? Add tests to the right `scripts/*-test.sh` (or a new suite in `scripts/test-all.sh`).

## 3. Before you open the pull request

1. `npm test` ends with `DONE: all green`. A pull request with red tests won't be merged.
2. Click through what you changed: light, dark and rain themes, and a phone-width window.
3. Fill in the pull request template: what changed, why, how you tested, and screenshots for anything you can see.

## House style

- Plain JavaScript, no framework, no build step. Keep pages fast.
- Every write route checks the user and role **on the server**. Never trust the page.
- Anything a moderator does gets a row in `mod_log`.
- Keep the look: the "Index card" style in `public/style.css`. Use the color variables; no low-contrast text.
- Plain, short words on the page. Most of our readers are DJs, not developers.
- Never commit secrets, `wrangler.jsonc` or `.dev.vars` (they're git-ignored).

## What we won't merge

- Ads, trackers, analytics scripts, or anything that follows people around.
- Scraping other sites, or copying apps' files onto this site. Apps live on their builder's own site or GitHub.
- Paid features, paywalls, or anything that charges DJs.
- Hosting downloads.
- Big rewrites, new frameworks or build steps.
- Anything that weakens sign-in, moderation, rate limits or privacy.

## Found a security problem?

Please use the private **Report a vulnerability** button on the repo's Security tab instead of opening a public issue.

## Adding your app?

You don't need a pull request for that: sign in at https://www.djappshare.org and press Share.

## License

By sending a pull request you agree your change is released under the [MIT License](LICENSE), like the rest of the code.
