# Good first issues

Starter ideas for your first pull request. Each one is real: we'd merge a clean version. Pick one, say so on its issue (or open one) so two people don't build the same thing, then read [CONTRIBUTING.md](CONTRIBUTING.md).

## 1. Android as a platform
"Runs on" offers Mac, Windows, Linux, Web and iOS. Add Android.
- Where: `PLATFORMS` in `src/worker.js` and `public/js/edit.js`, the Share form (`public/submit.html`, `public/js/submit.js`).
- Bonus: Website Fetch already notices Android (Google Play links). Make it tick the new box.
- Done when: you can pick Android on Share and Edit, the home filter shows it, tests pass.

## 2. Light and dark screenshot pairs
Many apps have a light and a dark look. Let a screenshot have a dark twin, and show the one that matches the site's theme.
- Where: screenshots in `src/worker.js` (upload + `shots`), the app page (`public/js/app.js`), the edit dialog (`public/js/edit.js`).
- Talk first in an issue: this one touches the database.

## 3. RSS feed of new apps
`/feed.xml` (RSS 2.0 or Atom) with the newest 30 apps: name, one line, link to the app page, date added.
- Where: a new route in `src/worker.js`. Hidden apps must never show. Add a `<link rel="alternate">` to the home page.
- Done when: the feed checks out in a feed validator and has a test.

## 4. Keyboard shortcuts
`/` jumps to search, `j` / `k` move through the app list, `Enter` opens the app, `?` shows a small help box.
- Where: `public/js/home.js` and `public/js/common.js`.
- Must not fire while typing in a box, and must work with a screen reader.

## 5. Sitemap
`/sitemap.xml` listing the home page, About, the leaderboards, People, and every visible app and person page. Point `public/robots.txt` at it.
- Where: a new route in `src/worker.js`. Hidden, banned and empty (noindex) pages stay out.

## 6. Tag pages
Today a tag is a filter (`/?tag=midi`). Give each tag its own page, `/tag/midi`, with a real title and description so search engines can find "DJ MIDI apps".
- Where: `src/worker.js` (route + page tags, like `/app/<slug>`), reuse the home page list.

## 7. "Copy link" on app pages
A small button that copies the app page link and says "Copied". Uses the Clipboard API, with a fallback.
- Where: `public/js/app.js`, styles in `public/style.css`.

## 8. Show the last edit date on cards
"Updated 3 days ago" on each app card, so people can see what's active.
- Where: `public/js/home.js` (cards), the data is already in `/api/apps` (`updated_at`).
