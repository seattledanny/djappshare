#!/usr/bin/env node
// GitHub pictures test (12/18). LOCAL ONLY: a fake GitHub (scripts/fake-github.mjs), never the real one.
//   node scripts/pictures-test.mjs [base]
// Part 1 (no server): runs the Worker's own picture code in Node against its own fake GitHub.
// Part 2 (needs base = a local wrangler dev started by scripts/test-all.sh): Fetch, Share, edit, Claim, Refresh.
// Prints one PASS / FAIL line per check.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import net from 'node:net';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const B = process.argv[2] || '';
let P = 0, F = 0;
const ok = m => { console.log('PASS ' + m); P++; };
const bad = (m, why) => { console.log(`FAIL ${m}: ${why}`); F++; };
const check = (cond, m, why = '') => cond ? ok(m) : bad(m, why);
const IMG = /^\/img\/[a-f0-9]{32}\.(png|jpg|webp|gif)$/;

// ---------- part 1: the Worker's code in Node ----------
const dir = mkdtempSync(join(tmpdir(), 'djas-pics-'));
const lib = join(dir, 'w.mjs');
writeFileSync(join(dir, 'usernames.js'), readFileSync(join(ROOT, 'src/usernames.js'), 'utf8'));   // worker.js imports it
writeFileSync(lib, readFileSync(join(ROOT, 'src/worker.js'), 'utf8')
  + '\nexport { githubInfo, readmeImages, imageSize, imgUrlOk, bigEnough, releaseImages, folderImages, socialPreview, copyImages, shotList, sniff, fetchImage, readmeText };\n');
const W = await import(pathToFileURL(lib).href);
rmSync(dir, { recursive: true, force: true });

const port = await new Promise(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const fake = spawn(process.execPath, [join(ROOT, 'scripts/fake-github.mjs'), String(port)], { stdio: 'ignore' });
process.on('exit', () => fake.kill());
const FG = `http://127.0.0.1:${port}`;
for (let i = 0; i < 40; i++) { try { await fetch(FG + '/__hits'); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
const env = { DEV_LINKS: '1', SITE_URL: 'http://127.0.0.1:1', GITHUB_API: FG };

console.log('Step 1 of 2: picture code (no server)');
{
  const u = s => W.imgUrlOk(new URL(s));
  check(u('https://raw.githubusercontent.com/a/b/main/x.png') && u('https://github.com/a/b/releases/download/v1/x.png') && u('https://github.com/user-attachments/assets/1111aaaa-2222'),
    'GitHub picture hosts allowed');
  check(!u('http://raw.githubusercontent.com/a/b/x.png') && !u('https://evil.example.com/x.png') && !u('https://github.com/a/b/settings') && !u('https://raw.githubusercontent.com:8443/x.png')
    && !u('https://user:pw' + '@raw.githubusercontent.com/x.png') && !u('https://raw.githubusercontent.com.evil.io/x.png') && !u('https://avatars.githubusercontent.com/u/1'),
    'http, other hosts, look-alikes, ports, logins and plain github.com pages refused');

  const md = '![a](docs/a.png)\n<img src="i.png" width="32">\n![b](https://img.shields.io/x.svg)\n![c](../up.png)\n![d](/root.png)\n![e](https://github.com/o/r/blob/dev/e.png)\n<IMG SRC=\'h.png\' height="40">\n![f](docs/a.png)';
  const got = W.readmeImages(md, 'o', 'r', 'dev', 'sub').map(c => c.url);
  check(JSON.stringify(got) === JSON.stringify(['https://raw.githubusercontent.com/o/r/dev/sub/docs/a.png', 'https://raw.githubusercontent.com/o/r/dev/up.png',
    'https://raw.githubusercontent.com/o/r/dev/root.png', 'https://raw.githubusercontent.com/o/r/dev/e.png']),
    'README: relative paths from the README folder, root paths, blob links -> raw; badges, small <img> and repeats skipped', JSON.stringify(got));

  const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0x02, 0xd0, 0x05, 0x00, 3, 0, 0, 0, 0, 0, 0, 0, 0]);
  check(JSON.stringify(W.imageSize(jpg, 'jpg')) === '[1280,720]', 'JPEG size read from SOF', JSON.stringify(W.imageSize(jpg, 'jpg')));
  const vp8x = new Uint8Array(30); vp8x.set([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 88]); vp8x.set([0x3f, 0x06, 0, 0xc7, 0x02, 0], 24);
  check(JSON.stringify(W.imageSize(vp8x, 'webp')) === '[1600,712]', 'WebP (VP8X) size read', JSON.stringify(W.imageSize(vp8x, 'webp')));
  check(!W.bigEnough({ w: 64, h: 64 }, 'x.png') && !W.bigEnough({ w: 1200, h: 60 }, 'x.png') && !W.bigEnough({ w: 300, h: 300 }, 'logo.png') && W.bigEnough({ w: 800, h: 500 }, 'shot.png') && W.bigEnough({ w: 800, h: 500 }, 'logo-big.png'),
    'size rules: icons, thin strips and small logos out; screenshots in');

  const rel = W.releaseImages('o/r', { assets: [{ name: 'a.png', browser_download_url: 'https://github.com/o/r/releases/download/v1/a.png' }, { name: 'b.zip', browser_download_url: 'https://github.com/o/r/releases/download/v1/b.zip' },
    { name: 'c.png', browser_download_url: 'https://github.com/other/repo/releases/download/v1/c.png' }, { name: 'd.png', size: 9e6, browser_download_url: 'https://github.com/o/r/releases/download/v1/d.png' }, { name: 'sponsor.png', browser_download_url: 'https://github.com/o/r/releases/download/v1/sponsor.png' }] });
  check(rel.length === 1 && rel[0].url.endsWith('/a.png'), 'release: image files of this repo only (no zips, other repos, huge files, sponsor art)', JSON.stringify(rel));

  const folders = (await W.folderImages(env, 'djtest/rich-app', 'main')).map(c => c.url.split('/main/')[1]);
  check(JSON.stringify(folders) === JSON.stringify(['demo.gif', 'screenshots/a-main.png', 'screenshots/b-settings.png', 'screenshots/c-extra.png', 'docs/hero-copy.png']),
    'folders: screenshots first, svg/favicon/logo/icon skipped, src/ ignored', JSON.stringify(folders));
  check(await W.socialPreview(env, 'djtest/rich-app') === 'https://repository-images.githubusercontent.com/99/social.png', 'custom social preview found');
  check(await W.socialPreview(env, 'h5bp/html5-boilerplate') === null, 'GitHub\'s auto-made text card skipped');

  const store = new Map();
  const put = async (k, b, t) => { store.set(k, { b, t }); };
  const all = await W.copyImages(env, [...folders.map(p => ({ url: 'https://raw.githubusercontent.com/djtest/rich-app/main/' + p, from: 'folder' })),
    { url: 'https://raw.githubusercontent.com/djtest/rich-app/main/docs/hero.png', from: 'readme' }], put, 20);
  check(all.length === 5 && store.size === 5 && all.every(x => IMG.test(x.url)), 'copy: folder pictures stored, the repeat of hero.png (same bytes) dropped', JSON.stringify(all.map(x => x.url.slice(5, 12) + ' ' + x.w + 'x' + x.h)));
  check(all[0].url.endsWith('.gif') && all[0].w === 640, 'GIF kept with its size');

  const info = await W.githubInfo(env, 'djtest/rich-app', { store: put });
  const from = info.shot_meta.map(x => x.from).join(',');
  check(info.shots.length === 8 && info.shots.every(s => IMG.test(s)), 'full fetch: 8 pictures (the cap), all our own copies', info.shots.length);
  check(from === 'readme,readme,readme,readme,readme,readme,social,release', 'order: README first, then social preview, then release', from);
  check(JSON.stringify(info.shot_meta.slice(0, 6).map(x => `${x.w}x${x.h}`)) === JSON.stringify(['1280x800', '900x600', '640x400', '900x600', '1024x768', '800x500']),
    'README pictures in page order (hero, one, demo.gif, two, photo.jpg, attachment via redirect)', JSON.stringify(info.shot_meta.map(x => `${x.w}x${x.h}`)));
  const hits = await (await fetch(FG + '/__hits')).json();
  const offGh = hits.filter(h => !/^(github\.com|[a-z-]+\.githubusercontent\.com)\//.test(h));
  check(!offGh.length && hits.length > 5, 'only GitHub hosts were ever asked for anything (no imgur, badges, local)', offGh.join(' '));
  const evil = await W.fetchImage(env, 'https://github.com/djtest/rich-app/releases/download/v2.0/evil.png', Date.now() + 5000);
  const hits2 = await (await fetch(FG + '/__hits')).json();
  check(evil === null && hits2.includes('github.com/djtest/rich-app/releases/download/v2.0/evil.png') && !hits2.some(h => !/^(github\.com|[a-z-]+\.githubusercontent\.com)\//.test(h)),
    'release redirect to another site: first hop asked, the off-GitHub hop never followed');
  const many = Array.from({ length: 30 }, (_, i) => `![s${i}](s${i}.png)`).join('\n');
  check(W.readmeImages(many, 'o', 'r', 'main', '').length === 10, 'README candidates capped at 10 (releases + folders still get a turn)');
  const pct = W.readmeImages('<img src="a.png" width="100%">\n<img data-src="b.png" src="c.png" style="max-width:20px">\n<img src=d.png>', 'o', 'r', 'my#br', 'docs').map(c => c.url);
  check(JSON.stringify(pct) === JSON.stringify(['https://raw.githubusercontent.com/o/r/my%23br/docs/a.png', 'https://raw.githubusercontent.com/o/r/my%23br/docs/c.png', 'https://raw.githubusercontent.com/o/r/my%23br/docs/d.png']),
    '% widths kept, data-src / max-width not mistaken, unquoted src read, odd branch names encoded', JSON.stringify(pct));
  check(W.readmeImages('![x](https://raw.githubusercontent.com/me/badge-maker/main/shot.png)', 'me', 'badge-maker', 'main', '').length === 1, 'a repo NAMED like a badge still keeps its pictures');
  const t0 = Date.now(); W.readmeImages('![a]('.repeat(40000), 'o', 'r', 'm', ''); W.readmeText('![a]('.repeat(40000) + '[!['.repeat(20000), 'r');
  check(Date.now() - t0 < 1500, 'hostile README (no closing brackets) stays fast', `${Date.now() - t0} ms`);
  let calls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, o) => { if (String(url).includes('/__host/') || String(url).includes('/git/trees')) calls++; return realFetch(url, o); };
  const light = await W.githubInfo(env, 'djtest/rich-app', { light: true });
  const noStore = await W.githubInfo(env, 'djtest/rich-app');
  globalThis.fetch = realFetch;
  check(calls === 0 && light.shots.length === 0 && noStore.shots.length === 0, 'stats refresh (light) and Share save (no store) never touch pictures', `calls ${calls}`);

  const about = info.about;
  check(!/\]\(|\[\]|^\)$/m.test(about) && /every kind of picture/.test(about), 'About text: no leftover badge links or image bits', JSON.stringify(about.slice(0, 160)));
  check(JSON.stringify(W.shotList(['https://raw.githubusercontent.com/a/b/x.png', '/img/' + 'a'.repeat(32) + '.gif'])) === JSON.stringify(['/img/' + 'a'.repeat(32) + '.gif']),
    'new hotlinks refused; GIF copies allowed');
  check(W.shotList(['https://raw.githubusercontent.com/a/b/x.png'], ['https://raw.githubusercontent.com/a/b/x.png']).length === 1, 'a hotlink already on an old page is kept on edit');
}

if (!B) { console.log(`DONE ${P} pass, ${F} fail (part 2 skipped: no server)`); process.exit(F ? 1 : 0); }

// ---------- part 2: the local Worker ----------
console.log('Step 2 of 2: local site (Fetch, Share, edit, Claim, Refresh)');
const jars = {};
const ipOf = n => `10.77.${n.length}.${n.charCodeAt(0) % 250}`;
async function call(who, method, path, body) {
  const headers = { origin: B, 'cf-connecting-ip': ipOf(who || 'anon') };
  if (who && jars[who]) headers.cookie = jars[who];
  if (body !== undefined) headers['content-type'] = typeof body === 'string' ? 'application/x-www-form-urlencoded' : 'application/json';
  const r = await fetch(B + path, { method, headers, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)), redirect: 'manual' });
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  if (who && sc.length) jars[who] = [...(jars[who] ? jars[who].split('; ') : []).filter(c => !sc.some(s => s.split('=')[0] === c.split('=')[0])), ...sc.map(s => s.split(';')[0])].join('; ');
  let data = null; try { data = await r.json(); } catch { }
  return { status: r.status, data };
}
async function signin(who) {
  const r = await call(who, 'POST', '/api/auth/email', { email: `${who}@example.com` });
  const t = String(r.data && r.data.dev || '').split('t=')[1];
  await call(who, 'POST', '/api/auth/verify', `t=${t}`);
  await call(who, 'POST', '/api/me/name', { name: who });
}
async function sql(q) {
  const r = await fetch(B + '/api/dev/sql', { method: 'POST', headers: { origin: B, 'content-type': 'application/json', 'x-dev-sql': process.env.DEV_SQL_KEY || '' }, body: JSON.stringify({ sql: q }) });
  const d = await r.json().catch(() => ({}));
  if (!d.ok) console.log('  (test setup SQL failed: ' + JSON.stringify(d) + ')');
}
for (const w of ['sharer', 'bld', 'other', 'boss']) await signin(w);
check(!!(await call('sharer', 'GET', '/api/me')).data.user, 'signed in (local test accounts)');

let r = await call('sharer', 'GET', '/api/github?repo=' + encodeURIComponent('https://github.com/djtest/rich-app'));
const shots = r.data && r.data.shots || [];
check(r.status === 200 && shots.length === 8 && shots.every(s => IMG.test(s)), 'Share form Fetch: 8 pictures copied into our storage', `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
check(r.data && r.data.shot_meta && r.data.shot_meta[6].from === 'social' && r.data.shot_meta[7].from === 'release', 'social preview + release image included');
const img = await fetch(B + shots[0]);
const bytes = new Uint8Array(await img.arrayBuffer());
check(img.status === 200 && img.headers.get('content-type') === 'image/png' && bytes[1] === 0x50, 'copy is served from /img/ (not GitHub)', `${img.status} ${img.headers.get('content-type')}`);
const g = await fetch(B + shots[2]);
check(g.status === 200 && g.headers.get('content-type') === 'image/gif', 'GIF copy served as a GIF');
r = await call('sharer', 'GET', '/api/github?repo=github.com/h5bp/html5-boilerplate');
check(r.status === 200 && Array.isArray(r.data.shots) && r.data.shots.length === 0, 'repo with no pictures: empty list, fetch still works');
r = await call(null, 'GET', '/api/github?repo=github.com/djtest/rich-app');
check(r.status === 401 || r.status === 403, 'Fetch needs a sign-in', r.status);

// Share with a new order + a hotlink slipped in: order kept, hotlink dropped
const order = [shots[3], shots[0], shots[5]];
r = await call('sharer', 'POST', '/api/apps', { source: 'github', repo: 'github.com/djtest/rich-app', name: 'Rich App', tagline: 'Lots of pictures', category: 'Other', pricing: ['Free'], platforms: ['Mac'],
  shots: [...order, 'https://raw.githubusercontent.com/djtest/rich-app/main/screens/one.png'] });
const slug = r.data && r.data.slug;
check(r.status === 201 && !!slug, 'shared the app', JSON.stringify(r.data));
let a = (await call('sharer', 'GET', `/api/apps/${slug}`)).data.app;
check(JSON.stringify(a.shots) === JSON.stringify(order), 'saved pictures = what was kept, in the dragged order (first = cover); hotlink dropped', JSON.stringify(a.shots));

// edit: a new hotlink is refused (dropped), reorder saves
const rev = async s => (await call(null, 'GET', `/api/apps/${s}/history`)).data.revisions[0].id;
r = await call('other', 'PUT', `/api/apps/${slug}`, { shots: [order[1], order[0], 'https://raw.githubusercontent.com/djtest/rich-app/main/screens/two.png'], base_rev: await rev(slug) });
a = (await call('other', 'GET', `/api/apps/${slug}`)).data.app;
check(r.status === 200 && JSON.stringify(a.shots) === JSON.stringify([order[1], order[0]]), 'edit: reorder saved, new hotlink dropped', `${r.status} ${JSON.stringify(a.shots)}`);

// Refresh from GitHub: builder or moderator only
r = await call('other', 'POST', `/api/apps/${slug}/github-pictures`);
check(r.status === 403, 'Refresh from GitHub: a regular user is refused', r.status);
r = await call('boss', 'POST', `/api/apps/${slug}/github-pictures`);
check(r.status === 200 && r.data.shots.length === 8, 'Refresh from GitHub: a moderator gets the full list', `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
a = (await call('other', 'GET', `/api/apps/${slug}`)).data.app;
check(a.shots.length === 2, 'Refresh alone changes nothing on the page (Save does)');

// The daily sweep: copies nobody used (a Share-form fetch that was never posted) go after 7 days; used ones stay
await sql(`UPDATE uploads SET created_at = 1 WHERE user_id = 0`);
const unused = shots.find(s => !order.includes(s));
let swept = false;
for (let i = 0; i < 20 && !swept; i++) {
  if (i === 0) await fetch(B + '/__scheduled?cron=' + encodeURIComponent('17 4 * * *')).catch(() => null);
  swept = (await fetch(B + unused)).status === 404;
  if (!swept) await new Promise(r => setTimeout(r, 500));
}
check(swept, 'sweep: an unused copy older than 7 days is removed', unused);
check((await fetch(B + order[0])).status === 200 && (await fetch(B + order[2])).status === 200, 'sweep: copies on the page (or in its history) stay');

// Claim: an old page that still links GitHub pictures gets copies, old link first
await sql(`UPDATE users SET github_id = 424242, github_login = 'djtest' WHERE email = 'bld@example.com'`);
await sql(`UPDATE apps SET shots = '["https://raw.githubusercontent.com/djtest/rich-app/main/screenshots/b-settings.png"]' WHERE slug = '${slug}'`);
r = await call('bld', 'POST', `/api/apps/${slug}/claim`);
check(r.status === 200 && r.data.shots === 8, 'Claim: pictures copied in (8)', `${r.status} ${JSON.stringify(r.data)}`);
a = (await call('bld', 'GET', `/api/apps/${slug}`)).data.app;
check(a.shots.length === 8 && a.shots.every(s => IMG.test(s)), 'after Claim: no hotlinks left on the page', JSON.stringify(a.shots));
const first = await fetch(B + a.shots[0]); const fb = new Uint8Array(await first.arrayBuffer());
check((await fetch(B + unused)).status === 200, 'a swept copy comes back when it is pulled again');
check(fb[16] === 0 && ((fb[18] << 8) | fb[19]) === 1000, 'the old linked picture stays first (b-settings 1000x700)', (fb[18] << 8) | fb[19]);
const h = (await call(null, 'GET', `/api/apps/${slug}/history`)).data.revisions[0];
check(/Copied the screenshots from GitHub/.test(h.summary), 'Claim copy is a normal page edit in the history (can be undone)', h.summary);
r = await call('bld', 'POST', `/api/apps/${slug}/github-pictures`);
check(r.status === 200 && r.data.shots.length === 8, 'Refresh from GitHub: the builder can use it');
r = await call('bld', 'POST', `/api/apps/h5bp-nope/github-pictures`);
check(r.status === 404, 'Refresh on a missing page: 404', r.status);

console.log(`DONE ${P} pass, ${F} fail`);
process.exit(F ? 1 : 0);
