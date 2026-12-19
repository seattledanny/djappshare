#!/usr/bin/env node
// One-time (12/19): give every existing account a username, with the same rules the Worker uses (src/usernames.js).
// Reads the users as JSON on stdin, prints SQL on stdout. Nothing here touches a database by itself.
//   input: [{ id, name, github_login, username, role, merged_into, old_usernames (comma list) }, ...]  (wrangler d1 execute --json output works too)
// Rules: the GitHub login first (it's public already), else the name they picked; first free one wins (case ignored).
// Accounts with neither (email sign-ups that never picked a name) get none: the site asks them on their next action.
// A name that was only ever the GitHub login (set automatically at GitHub sign-up) is cleared, so it isn't shown twice.
// Every UPDATE only fills an empty username, so running the output twice changes nothing.
import { usernameCandidates } from '../src/usernames.js';

const raw = JSON.parse(await new Promise(ok => { let s = ''; process.stdin.on('data', d => { s += d; }); process.stdin.on('end', () => ok(s)); }));
// wrangler --json gives [{ results: [...] }]; the test hook gives { results: [[...]] }; plain arrays work too
const rows = Array.isArray(raw) && raw[0] && Array.isArray(raw[0].results) ? raw[0].results
  : raw && Array.isArray(raw.results) ? (Array.isArray(raw.results[0]) ? raw.results[0] : raw.results) : raw;
if (!Array.isArray(rows)) { console.error('backfill: input is not a list of users'); process.exit(1); }

const taken = new Set(rows.filter(r => r.username).map(r => String(r.username).toLowerCase()));
for (const r of rows) for (const o of r.old_usernames ? String(r.old_usernames).split(',') : []) taken.add(o.toLowerCase());
const out = ['-- usernames backfill (scripts/backfill-usernames.mjs)'];
let given = 0, cleared = 0;
for (const r of [...rows].sort((a, b) => a.id - b.id)) {
  if (!Number.isInteger(r.id) || r.merged_into || r.role === 'seed') continue;
  const loginName = r.name && r.github_login && String(r.name).toLowerCase() === String(r.github_login).toLowerCase();
  const clearName = () => { out.push(`UPDATE users SET name = NULL WHERE id = ${r.id} AND lower(name) = lower(github_login) AND username IS NOT NULL;`); cleared++; };
  if (r.username) { if (loginName) clearName(); continue; }
  const src = r.github_login || r.name;
  if (!src) continue;
  const pick = usernameCandidates(src, String(r.id)).find(c => !taken.has(c.toLowerCase()));
  if (!pick) { console.error(`backfill: no free username for user ${r.id}`); continue; }   // keeps their name; the site asks them
  taken.add(pick.toLowerCase());
  // usernames are [A-Za-z0-9_-] only: no quoting needed. The NOT EXISTS checks keep it safe if the live site gave that
  // name to someone else after the export (no error, no duplicate; the Worker gives that account one on its next visit).
  out.push(`UPDATE users SET username = '${pick}' WHERE id = ${r.id} AND username IS NULL`
    + ` AND NOT EXISTS (SELECT 1 FROM users o WHERE o.username = '${pick}' COLLATE NOCASE)`
    + ` AND NOT EXISTS (SELECT 1 FROM old_usernames o WHERE o.username = '${pick}' COLLATE NOCASE AND o.user_id != ${r.id});`); given++;
  if (loginName) clearName();
}
console.log(out.join('\n'));
console.error(`backfill: ${given} usernames, ${cleared} names cleared (they were only the GitHub login)`);
