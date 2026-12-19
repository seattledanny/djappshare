#!/usr/bin/env node
// DJ AppShare: build seed/import-github.sql from a list of GitHub apps (12/18).
// Reads GitHub only (public data). Writes SQL; it never touches a database. DEPLOY-ADDONS.sh runs the SQL.
//
//   node scripts/import-github.mjs <candidates.json> [--live https://www.djappshare.org|none] [--out seed/import-github.sql] [--limit N] [--anon]
//
// Token: GITHUB_TOKEN, else `gh auth token`. Without one GitHub allows 60 calls an hour (not enough).
// The SQL is idempotent: a repo that's already on the site is left alone (only its stats are refreshed),
// a taken slug is left alone (the count check in DEPLOY-ADDONS.sh catches it), and the seed account is made once.
// Reuses the Worker's own Share auto-fill + field checks, so imported pages look like shared ones.
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const VALUE_FLAGS = ['--live', '--out', '--limit'];
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const input = args.find((a, i) => !a.startsWith('--') && !(i > 0 && VALUE_FLAGS.includes(args[i - 1])));
if (!input) { console.error('usage: import-github.mjs <candidates.json> [--live URL] [--out FILE]'); process.exit(2); }
const OUT = opt('--out', join(ROOT, 'seed/import-github.sql'));
// Pictures (12/18): copied, never hotlinked. Saved here as <content hash>.<ext>; scripts/put-import-shots.sh puts them
// in R2 (deploy time, with Danny's OK) BEFORE the SQL runs, so no page ever shows a missing picture.
const SHOTDIR = OUT.replace(/\.sql$/, '') + '-shots';
mkdirSync(SHOTDIR, { recursive: true });
const TYPES = {};
const store = async (key, bytes, type) => { const f = join(SHOTDIR, key); if (!existsSync(f)) writeFileSync(f, bytes); TYPES[key] = type; };
const LIVE = opt('--live', 'https://www.djappshare.org');

let token = process.env.GITHUB_TOKEN || '';
if (!token) { try { token = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { } }
if (!token && !args.includes('--anon')) { console.error('No GitHub token (set GITHUB_TOKEN or sign in with gh). --anon = 60 calls an hour, tests only.'); process.exit(1); }
const env = token ? { GITHUB_TOKEN: token } : {};

// load the Worker's helpers (same code the site runs)
const dir = mkdtempSync(join(tmpdir(), 'appshare-import-'));
const lib = join(dir, 'worker-lib.mjs');
writeFileSync(lib, readFileSync(join(ROOT, 'src/worker.js'), 'utf8')
  + '\nexport { githubInfo, gh, b64utf8, releaseDownloads, slugify, shotList, WIKI_CHECK, CATEGORIES, PLATFORMS, HttpError };\n');
const W = await import(pathToFileURL(lib).href);
rmSync(dir, { recursive: true, force: true });

// OSI-approved licenses GitHub reports (SPDX ids). Anything else = Free, not Open source.
const OSI = new Set(['MIT', 'Apache-2.0', 'GPL-2.0', 'GPL-3.0', 'LGPL-2.1', 'LGPL-3.0', 'AGPL-3.0', 'BSD-2-Clause', 'BSD-3-Clause',
  'BSD-3-Clause-Clear', 'MPL-2.0', 'EPL-1.0', 'EPL-2.0', 'ISC', 'Unlicense', 'Zlib', '0BSD', 'Artistic-2.0', 'BSL-1.0',
  'CDDL-1.0', 'EUPL-1.1', 'EUPL-1.2', 'MS-PL', 'MS-RL', 'OSL-3.0', 'NCSA', 'UPL-1.0', 'ECL-2.0', 'MulanPSL-2.0']);

// GitHub says NOASSERTION when it can't name the license file. Read the file and name it only on a clear match.
const SNIFF = [[/GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3/i, 'AGPL-3.0'], [/GNU LESSER GENERAL PUBLIC LICENSE\s+Version 3/i, 'LGPL-3.0'],
  [/GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1/i, 'LGPL-2.1'], [/GNU GENERAL PUBLIC LICENSE\s+Version 3/i, 'GPL-3.0'],
  [/GNU GENERAL PUBLIC LICENSE\s+Version 2/i, 'GPL-2.0'], [/Apache License\s+Version 2\.0/i, 'Apache-2.0'],
  [/Mozilla Public License,? (version|v\.?) ?2\.0/i, 'MPL-2.0'], [/^\s*MIT License/i, 'MIT'],
  [/Permission is hereby granted, free of charge, to any person obtaining a copy/i, 'MIT']];
async function sniffLicense(full) {
  const f = await W.gh(env, `/repos/${full}/license`).catch(() => null);
  if (!f || !f.content) return null;
  const text = W.b64utf8(f.content).slice(0, 4000);
  const hit = SNIFF.find(([re]) => re.test(text));
  return hit ? hit[1] : null;
}

const q = v => v == null || (typeof v === 'number' && !Number.isFinite(v)) ? 'NULL' : typeof v === 'number' ? String(Math.trunc(v)) : `'${String(v).replace(/'/g, "''")}'`;
const cell = s => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
// one line for the card: the first sentence if it fits, else cut at a word (the full text goes in About)
function shortLine(s) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  if (s.length <= 120) return s;
  const first = s.match(/^(.{20,119}?[.!?])\s/);
  if (first) return first[1];
  return s.slice(0, 117).replace(/\s+\S*$/, '') + '…';
}
const thin = s => !s || s.trim().length < 20;
const BETA_WORDS = /\b(beta|alpha|pre-?release|work in progress|wip|experimental)\b/i;

function betaWhy(info, dl) {
  if (!dl.count) return 'no releases';
  if (info.prerelease) return 'latest release is a pre-release';
  if (info.release_tag && /^v?0\./i.test(info.release_tag)) return `pre-1.0 (${info.release_tag})`;
  if (info.release_tag && BETA_WORDS.test(info.release_tag)) return `release ${info.release_tag}`;
  if (info.topics.some(t => /^(beta|alpha|wip|work-in-progress|experimental)$/i.test(t))) return 'repo topic';
  if (BETA_WORDS.test(info.tagline || '')) return 'repo says beta/alpha';
  return null;
}

const list = JSON.parse(readFileSync(input, 'utf8'));
const all = (Array.isArray(list) ? list : list.apps || []).filter(Boolean);
const sites = all.filter(x => !x.github).slice(0, Number(opt('--limit', 1e9)));
const items = all.filter(x => x.github).slice(0, Number(opt('--limit', 1e9)));

// what's live now (public list): repo -> slug, plus every slug in use
let live = [];
if (LIVE !== 'none') try {
  const r = await fetch(`${LIVE}/api/apps`, { headers: { 'user-agent': 'djappshare-import' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  live = (await r.json()).apps || [];
  if (!live.length) throw new Error('empty list');
} catch (e) { console.error(`Can't read the live app list (${e.message}), so repeats can't be checked. Stopping; nothing written.`); process.exit(1); }
const liveRepo = new Map(live.filter(a => a.repo).map(a => [a.repo.toLowerCase(), a.slug]));
const slugs = new Set(live.map(a => a.slug));

const loaded = [], skipped = [], already = [], stats = [];
const T = Math.floor(Date.now() / 1000);
const inserts = [];

for (const c of items) {
  const tag = c.github.replace(/^https?:\/\/github\.com\//i, '');
  let info;
  try {
    // a fork listed by mistake -> the project it came from (Larry's notes flag these)
    const raw = await W.gh(env, `/repos/${tag.replace(/\/+$/, '')}`);
    const src = raw && raw.fork && raw.parent && !raw.parent.private ? raw.parent.full_name : null;
    if (src) console.error(`${tag} is a fork; using ${src}`);
    info = await W.githubInfo(env, src || c.github, { store });
    if (src) info.fork_of = tag;
    if (!info.license || info.license === 'NOASSERTION' || !OSI.has(info.license)) {
      const sniffed = await sniffLicense(info.repo);
      if (sniffed) info.license = sniffed;
    }
  }
  catch (e) { skipped.push({ repo: tag, name: c.name, why: e.status === 404 ? 'repo not found (404)' : e.message, hard: e.status !== 404 && e.status !== 400 }); continue; }
  if (info.archived) { skipped.push({ repo: info.repo, name: c.name, why: 'archived' }); continue; }
  let dl;
  try { dl = await W.releaseDownloads(env, info.repo); }
  catch (e) { skipped.push({ repo: info.repo, name: c.name, why: 'releases: ' + e.message, hard: true }); continue; }
  const st = { repo: info.repo, stars: info.stars, forks: info.forks, downloads: dl.total, release_tag: info.release_tag, release_date: info.release_date, pushed: info.updated };
  stats.push(st);
  if (liveRepo.has(info.repo.toLowerCase())) { already.push({ repo: info.repo, slug: liveRepo.get(info.repo.toLowerCase()) }); continue; }
  try {
    const why = betaWhy(info, dl);
    const osi = info.license && OSI.has(info.license);
    const desc = (info.tagline || '').trim();
    const f = {
      name: W.WIKI_CHECK.name(c.name || info.name),
      tagline: W.WIKI_CHECK.tagline(shortLine(thin(desc) ? (c.one_line || desc) : desc)),
      about: W.WIKI_CHECK.about(info.about || c.one_line || ''),
      category: W.WIKI_CHECK.category(W.CATEGORIES.includes(c.category) ? c.category : 'Other'),
      pricing: W.WIKI_CHECK.pricing([osi ? 'Open source' : 'Free']),
      // unknown platforms stay empty ("Runs on: Not set", the wiki fills it)
      platforms: (pl => pl.length ? W.WIKI_CHECK.platforms(pl) : [])((c.platforms || []).filter(p => W.PLATFORMS.includes(p))),
      shots: W.shotList(info.shots),
      status: why ? 'beta' : 'released',
    };
    let slug = W.slugify(f.name);
    if (slugs.has(slug)) slug = W.slugify(`${f.name}-${info.builder.login}`);
    if (slugs.has(slug)) { skipped.push({ repo: info.repo, name: c.name, why: `slug ${slug} taken` }); continue; }
    slugs.add(slug);
    const b = info.builder;
    inserts.push(`INSERT INTO apps (slug, name, tagline, about, source, repo, website_url, download_url, stars, forks, downloads, release_tag, release_date, license, repo_updated,
  category, tags, pricing, platforms, shots, builder_name, builder_login, builder_avatar, builder_line, builder_links, builder_github_id, claimed_by, shared_by, status, stats_at, created_at, updated_at)
SELECT ${[slug, f.name, f.tagline, f.about, 'github', info.repo, info.website, info.release_url || info.repo_url, info.stars, info.forks, dl.total,
      info.release_tag, info.release_date, info.license, info.updated, f.category, '[]', JSON.stringify(f.pricing), JSON.stringify(f.platforms),
      JSON.stringify(f.shots), b.name, b.login, b.avatar, b.line || null, JSON.stringify(b.links), b.id].map(q).join(', ')},
  NULL, (SELECT id FROM users WHERE role = 'seed' ORDER BY id LIMIT 1), ${q(f.status)}, ${T}, ${T}, ${T}
WHERE NOT EXISTS (SELECT 1 FROM apps WHERE lower(repo) = lower(${q(info.repo)})) AND NOT EXISTS (SELECT 1 FROM apps WHERE slug = ${q(slug)});`);
    loaded.push({ slug, name: f.name, repo: info.repo + (info.fork_of ? ` (listed as fork ${info.fork_of})` : ''), status: f.status, why: why || '', price: f.pricing[0], license: info.license || 'none', downloads: dl.total, stars: info.stars, shots: f.shots.length });
  } catch (e) { skipped.push({ repo: info.repo, name: c.name, why: 'field check: ' + e.message }); }
}

// website apps (no GitHub repo): Larry's fields, no stats. Builder = the maker named on the list.
const normUrl = u => String(u || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '');
const liveSite = new Map(live.filter(a => a.website_url).map(a => [normUrl(a.website_url), a.slug]));
const PRICE = { 'Open source': 'Open source', Free: 'Free', Paid: 'Paid' };
const sqlNorm = col => `rtrim(replace(replace(replace(lower(${col}), 'https://', ''), 'http://', ''), 'www.', ''), '/')`;
for (const c of sites) {
  try {
    if (!c.url) { skipped.push({ repo: '-', name: c.name, why: 'no link on the list' }); continue; }
    const url = W.WIKI_CHECK.website_url(c.url);
    if (liveSite.has(normUrl(url))) { already.push({ repo: url, slug: liveSite.get(normUrl(url)) }); continue; }
    if (!PRICE[c.price]) { skipped.push({ repo: url, name: c.name, why: `price "${c.price}" isn't Free, Paid or Open source` }); continue; }
    // Beta only on plain words: the line itself says beta/alpha, or the notes say "still beta" or a 0.x version
    const why = /\b(beta|alpha)\b/i.test(c.one_line || '') || /\bstill beta\b/i.test(c.notes || '') ? 'list says beta' : /\bv0\.\d/i.test(c.notes || '') ? 'pre-1.0' : null;
    const f = {
      name: W.WIKI_CHECK.name(c.name),
      tagline: W.WIKI_CHECK.tagline(shortLine(c.one_line)),
      about: W.WIKI_CHECK.about(shortLine(c.one_line) === (c.one_line || '').trim() ? '' : c.one_line),   // no repeat of the tagline
      category: W.WIKI_CHECK.category(W.CATEGORIES.includes(c.category) ? c.category : 'Other'),
      pricing: W.WIKI_CHECK.pricing([PRICE[c.price]]),
      platforms: (pl => pl.length ? W.WIKI_CHECK.platforms(pl) : [])((c.platforms || []).filter(p => W.PLATFORMS.includes(p))),
      status: why ? 'beta' : 'released',
    };
    const maker = c.maker && !/not public|unknown/i.test(c.maker) ? W.WIKI_CHECK.builder_name(c.maker) : null;
    let slug = W.slugify(f.name);
    if (slugs.has(slug)) { skipped.push({ repo: url, name: c.name, why: `slug ${slug} taken` }); continue; }
    slugs.add(slug);
    liveSite.set(normUrl(url), slug);   // the same link twice on the list = one page
    inserts.push(`INSERT INTO apps (slug, name, tagline, about, source, website_url, download_url, category, tags, pricing, platforms, shots, builder_name, builder_links, claimed_by, shared_by, status, created_at, updated_at)
SELECT ${[slug, f.name, f.tagline, f.about, 'website', url, url, f.category, '[]', JSON.stringify(f.pricing), JSON.stringify(f.platforms), '[]', maker, '[]'].map(q).join(', ')},
  NULL, (SELECT id FROM users WHERE role = 'seed' ORDER BY id LIMIT 1), ${q(f.status)}, ${T}, ${T}
WHERE NOT EXISTS (SELECT 1 FROM apps WHERE ${sqlNorm('website_url')} = ${q(normUrl(url))}) AND NOT EXISTS (SELECT 1 FROM apps WHERE slug = ${q(slug)});`);
    loaded.push({ slug, name: f.name, repo: url, status: f.status, why: why || '', price: f.pricing[0], license: '-', downloads: '-', stars: '-', shots: 0 });
  } catch (e) { skipped.push({ repo: c.url, name: c.name, why: 'field check: ' + e.message }); }
}

// stats for every live GitHub app that isn't in the list (the first refresh; the daily cron keeps them fresh)
const known = new Set(stats.map(s => s.repo.toLowerCase()));
for (const a of live.filter(a => a.source === 'github' && a.repo && !known.has(a.repo.toLowerCase()))) {
  try {
    const info = await W.githubInfo(env, a.repo, { light: true });
    const dl = await W.releaseDownloads(env, info.repo);
    stats.push({ repo: a.repo, stars: info.stars, forks: info.forks, downloads: dl.total, release_tag: info.release_tag, release_date: info.release_date, pushed: info.updated });
  } catch (e) { console.error(`stats ${a.repo}: ${e.message}`); }
}

// a GitHub error (rate limit, 5xx, timeout) isn't a real skip: stop so nothing half-done goes live
const hard = skipped.filter(s => s.hard);
if (hard.length) { console.error(`GitHub errors on ${hard.length} repos, so nothing was written. Wait a bit and run again:\n` + hard.map(s => `- ${s.repo}: ${s.why}`).join('\n')); process.exit(1); }
writeFileSync(OUT.replace(/\.sql$/, '') + '.count', String(loaded.length) + '\n');

const sql = [
  `-- DJ AppShare GitHub import + first stats refresh. Made ${new Date(T * 1000).toISOString()} by scripts/import-github.mjs.`,
  '-- Needs migrate-007 (downloads, forks, stats_at). Safe to run twice.',
  `-- ${loaded.length} new apps, ${already.length} already listed, ${skipped.length} skipped; stats for ${stats.length} repos.`,
  "INSERT INTO users (name, role, created_at) SELECT 'DJ AppShare', 'seed', " + T + " WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'seed');",
  ...inserts,
  ...stats.map(s => `UPDATE apps SET stars = ${q(s.stars)}, forks = ${q(s.forks)}, downloads = ${q(s.downloads)}, release_tag = ${q(s.release_tag)}, release_date = ${q(s.release_date)}, repo_updated = ${q(s.pushed)}, stats_at = ${T} WHERE lower(repo) = lower(${q(s.repo)});`),
].join('\n') + '\n';
writeFileSync(OUT, sql);
// only the pictures the SQL uses go to R2
const used = [...new Set([...sql.matchAll(/\/img\/([a-f0-9]{32}\.(?:png|jpg|webp|gif))/g)].map(m => m[1]))].filter(k => TYPES[k]);   // copied in THIS run
writeFileSync(join(SHOTDIR, 'MANIFEST.tsv'), used.map(k => `${k}\t${TYPES[k] || ''}`).join('\n') + (used.length ? '\n' : ''));

const md = [
  `# GitHub import list (${new Date(T * 1000).toISOString().slice(0, 10)})`, '',
  `New: ${loaded.length} · already on the site: ${already.length} · skipped: ${skipped.length}`, '',
  '## Loaded', '', '| App | Repo or site | Status | Price | License | Downloads | Stars | Shots |', '|---|---|---|---|---|---|---|---|',
  ...loaded.map(l => `| ${cell(l.name)} | ${cell(l.repo)} | ${l.status === 'beta' ? `Beta (${cell(l.why)})` : 'Released'} | ${l.price} | ${cell(l.license)} | ${l.downloads} | ${l.stars} | ${l.shots} |`), '',
  '## Already on the site (stats only)', '', ...(already.length ? already.map(a => `- ${a.repo} → /app/${a.slug}`) : ['- none']), '',
  '## Skipped', '', ...(skipped.length ? skipped.map(s => `- ${s.name || ''} (${s.repo}): ${s.why}`) : ['- none']), '',
].join('\n');
writeFileSync(OUT.replace(/\.sql$/, '') + '.report.md', md);
console.log(md);
