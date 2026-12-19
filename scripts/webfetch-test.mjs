#!/usr/bin/env node
// Website Fetch test (Danny 12/19). LOCAL ONLY: a fake web (scripts/fake-web.mjs: fake sites, fake DNS, fake App Store),
// never a real site.   node scripts/webfetch-test.mjs [base]
// Part 1 (no server): runs the Worker's own Website Fetch code in Node against its own fake web.
// Part 2 (needs base = a local wrangler dev started by scripts/test-all.sh with WEB_FAKE set): sign-in, origin, Fetch,
// pictures served from our storage, never-fetched private hosts, Post, "already shared", rate limit.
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

const dir = mkdtempSync(join(tmpdir(), 'djas-web-'));
writeFileSync(join(dir, 'usernames.js'), readFileSync(join(ROOT, 'src/usernames.js'), 'utf8'));
writeFileSync(join(dir, 'w.mjs'), readFileSync(join(ROOT, 'src/worker.js'), 'utf8')
  + '\nexport { websiteInfo, ipv4Bad, ipv6Bad, webUrlOk, cleanName, trimTo, guessFrom, dropBlocks, dropComments, pagePictures, webFake, webTarget, aboutFrom, attrsOf };\n');
const W = await import(pathToFileURL(join(dir, 'w.mjs')).href);
rmSync(dir, { recursive: true, force: true });

// our own fake web for part 1 (part 2's server talks to the one test-all.sh started: FAKE_WEB)
const port = await new Promise(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const fake = spawn(process.execPath, [join(ROOT, 'scripts/fake-web.mjs'), String(port)], { stdio: 'ignore' });
process.on('exit', () => fake.kill());
const FW = `http://127.0.0.1:${port}`;
for (let i = 0; i < 40; i++) { try { await fetch(FW + '/__hits'); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
const env = { DEV_LINKS: '1', SITE_URL: 'http://127.0.0.1:1', WEB_FAKE: FW };
const stored = new Map();
const store = async (k, b, t) => { stored.set(k, { b, t }); };
const info = async (u, e = env) => { try { return await W.websiteInfo(e, u, { store }); } catch (x) { return { error: x.message, status: x.status }; } };

console.log('Step 1 of 2: Website Fetch code (no server)');
{
  const v4bad = ['10.1.2.3', '127.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1', '1.2.3'];
  const v4ok = ['93.184.216.34', '8.8.8.8', '172.32.0.1', '100.128.0.1', '104.16.0.1'];
  check(v4bad.every(W.ipv4Bad) && !v4ok.some(W.ipv4Bad), 'IPv4: private, loopback, link-local (cloud metadata), CGNAT, multicast refused; public allowed',
    JSON.stringify([v4bad.filter(x => !W.ipv4Bad(x)), v4ok.filter(W.ipv4Bad)]));
  const v6bad = ['::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:c0a8:101::1', '2001:db8::1', '[::1]', 'zz::1', '1:2:3'];
  const v6ok = ['2606:4700::6810:84e5', '2001:4860:4860::8888', '::ffff:93.184.216.34'];
  check(v6bad.every(W.ipv6Bad) && !v6ok.some(W.ipv6Bad), 'IPv6: loopback, link-local, unique-local, multicast, mapped/NAT64/6to4 private v4 refused; public allowed',
    JSON.stringify([v6bad.filter(x => !W.ipv6Bad(x)), v6ok.filter(W.ipv6Bad)]));
  const u = s => { try { return W.webUrlOk(new URL(s)); } catch { return false; } };
  check(u('https://cratescrape.com/') && u('https://www.app.dj/x?y=1') && u('https://example.co.uk:443/'), 'link check: normal https sites pass');
  check(!u('http://cratescrape.com/') && !u('https://127.0.0.1/') && !u('https://2130706433/') && !u('https://0x7f.1/') && !u('https://[::1]/') && !u('https://localhost/')
    && !u('https://intranet/') && !u('https://router.local/') && !u('https://x.internal/') && !u('https://a.b:8443/') && !u('https://u:p' + '@a.com/') && !u('ftp://a.com/') && !u('https://a.com./') && !u('file:///etc/passwd'),
    'link check: http, IP hosts (also decimal/hex forms), local names, other ports, logins, other schemes refused');
  check(W.webFake(env) === FW && W.webFake({ ...env, DEV_LINKS: '' }) === null && W.webFake({ ...env, SITE_URL: 'https://www.djappshare.org' }) === null
    && W.webFake({ ...env, WEB_FAKE: 'https://evil.com' }) === null && W.webTarget({ WEB_FAKE: FW }, new URL('https://a.com/x?y')) === 'https://a.com/x?y',
    'the test fake only works with all three test locks (never on the live site)');

  check(W.cleanName('CrateScrape - Find your next record | Home', 'cratescrape.com') === 'CrateScrape' && W.cleanName('Home | Serato DJ Pro', 'serato.com') === 'Serato DJ Pro'
    && W.cleanName('Welcome to Loopmaster: the free looper', 'x.com') === 'Loopmaster' && W.cleanName('The best tool - BeatGrid', 'beatgrid.io') === 'BeatGrid'
    && W.cleanName('A'.repeat(30) + ' ' + 'B'.repeat(30), 'z.com').length <= 40 && W.cleanName('Home', 'a.com') === '',
    'name cleaning: drops " - Home", taglines and "Welcome to", prefers the part matching the site address, max 40',
    JSON.stringify([W.cleanName('CrateScrape - Find your next record | Home', 'cratescrape.com'), W.cleanName('Home | Serato DJ Pro', 'serato.com'), W.cleanName('Welcome to Loopmaster: the free looper', 'x.com'), W.cleanName('The best tool - BeatGrid', 'beatgrid.io')]));
  const long = 'This app does one thing well, and it does it fast. ' + 'It keeps going and going with more words '.repeat(5);
  const t1 = W.trimTo(long, 120), t2 = W.trimTo('word '.repeat(60), 120);
  check(t1 === 'This app does one thing well, and it does it fast.' && t2.length <= 120 && t2.endsWith('…') && W.trimTo('short', 120) === 'short', 'one line: cut at a sentence end, else at a word with …, never over 120', JSON.stringify([t1, t2.length]));
  check(W.dropBlocks('a<script>x</script>b<SCRIPT src=1>y</script >c<script>never closed', ['script']) === 'abc' && W.dropComments('a<!-- x -->b<!-- open') === 'ab', 'scripts, styles and comments dropped (even unclosed ones)');
  const g = W.guessFrom('Runs on macOS and Windows 11. Also Linux (AppImage). $19.99 once. iPhone app soon. Android too.', ['https://x.gumroad.com/l/a'], []);
  check(JSON.stringify(g.platforms) === '["Mac","Windows","Linux","iOS"]' && JSON.stringify(g.pricing) === '["Paid"]' && g.also.includes('Android') && g.hints.length === 5,
    'guesses: platforms from the words, Paid from a price, Android noted (not a choice here)', JSON.stringify(g));
  const g2 = W.guessFrom('A free and open source DJ tool that runs in your browser. Browser windows stay open.', ['https://github.com/a/b'], []);
  check(JSON.stringify(g2.platforms) === '["Web"]' && JSON.stringify(g2.pricing) === '["Free","Open source"]', 'guesses: Web + Free + Open source; the word "windows" alone is not Windows', JSON.stringify(g2));
  const g3 = W.guessFrom('Mixing tracks and soundtracks.', [], [{ operatingSystem: 'iOS', offers: { price: '2.99' } }]);
  check(JSON.stringify(g3.platforms) === '["iOS"]' && JSON.stringify(g3.pricing) === '["Paid"]', 'guesses: the page\'s app data (JSON-LD) counts', JSON.stringify(g3));
  check(JSON.stringify(W.guessFrom('A cool DJ tool.', [], []).platforms) === '[]', 'no hints = no guesses (nothing ticked)');

  // the full fake site
  const t0 = Date.now();
  const r = await info('https://www.beatgrid-demo.com/old-page');
  check(!r.error && r.kind === 'site' && r.name === 'BeatGrid' && r.name_from === 'site name', 'site: name from og:site_name (redirect followed)', JSON.stringify(r).slice(0, 300));
  check(r.tagline && r.tagline.length <= 120 && r.tagline.startsWith('BeatGrid fixes the beat grids') && r.tagline.includes('&') && !r.tagline.includes('&amp;'), 'site: one line from og:description, trimmed to 120, entities decoded', r.tagline);
  check(r.about && r.about.startsWith('BeatGrid reads every track') && r.about.includes('Serato, rekordbox') && !/cookie|navigation|script text|style text|Copyright|<|Short line/i.test(r.about),
    'site: about = the real paragraphs, plain text (no nav, footer, cookie note, script, style or HTML)', JSON.stringify(r.about));
  check(r.website === 'https://www.beatgrid-demo.com/', 'site: website = the canonical link', r.website);
  check(JSON.stringify(r.platforms) === '["Mac","Windows"]' && JSON.stringify(r.pricing) === '["Paid"]' && r.also.includes('Android'), 'site: guessed Mac + Windows, Paid; Android noted', JSON.stringify([r.platforms, r.pricing, r.hints]));
  check(r.shots.length === 5 && r.shots.every(s => IMG.test(s)) && r.shot_meta.map(x => x.from).join() === 'social,social,page,page,page',
    'site pictures: og:image + twitter:image first, then the big page pictures; all our own copies', JSON.stringify(r.shot_meta));
  const sizes = r.shot_meta.map(x => `${x.w}x${x.h}`).join();
  check(sizes === '1200x630,1200x600,1280x800,1600x1000,900x600', 'site pictures: the widest srcset one; logo, icon, tiny, tracking pixel, svg, inline, broken and repeats dropped; http picture upgraded to https', sizes);
  const hits = await (await fetch(FW + '/__hits')).json();
  check(!hits.some(h => /^internal\.djbad\.com\/|^loopback\.djbad\.com\//.test(h)) && hits.includes('dns:internal.djbad.com') && hits.includes('dns:loopback.djbad.com'),
    'pictures on (or redirecting to) private addresses are looked up, refused, and never downloaded', JSON.stringify(hits.filter(h => /djbad/.test(h))));
  check(!hits.some(h => /facebook|diagram\.svg|commented-out/.test(h)), 'tracking pixels, svg and commented-out tags are never downloaded');
  check(Date.now() - t0 < 8000, 'a full fetch with pictures is quick', `${Date.now() - t0} ms`);

  const lm = await info('loopmaster-demo.net');
  check(lm.name === 'Loopmaster' && lm.website === 'https://loopmaster-demo.net/' && JSON.stringify(lm.pricing) === '["Free"]' && JSON.stringify(lm.platforms) === '["Mac","Windows"]' && lm.shots.length === 1,
    'no og tags: name from app data, https added, Free + Mac/Windows from JSON-LD, its screenshot copied; canonical on another site ignored', JSON.stringify(lm).slice(0, 400));
  const js = await info('spinr-demo.io');
  check(!js.error && js.name === 'Spinr' && js.tagline && /JavaScript/.test(js.note || '') && JSON.stringify(js.platforms) === '["Web"]', 'JavaScript-only site: fills the basics and says so', JSON.stringify(js).slice(0, 300));
  const big = await info('big-demo.com');
  check(!big.error && big.name === 'Big Page' && !/FAR AWAY/.test(big.about), 'huge page: only the first 1 MB is read', JSON.stringify(big).slice(0, 200));
  const bc = await info('https://www.bigco-demo.com/en/products/beatpad/');
  check(bc.name === 'BeatPad Pro' && bc.name_from === 'page title', 'a product page deep in a company site: the app name from the title, not the company', JSON.stringify([bc.name, bc.name_from]));
  check(bc.tagline.startsWith('BeatPad Pro turns any MIDI pad') && bc.tagline_from === 'page text' && !bc.about.startsWith('BeatPad Pro turns'), 'a run-together description loses to the first real paragraph', JSON.stringify([bc.tagline, bc.about]));
  check(JSON.stringify(bc.pricing) === '["Free"]' && JSON.stringify(bc.platforms) === '["Windows"]', '"$0" is not a price; "free forever" = Free; "Windows PC" = Windows', JSON.stringify([bc.pricing, bc.platforms, bc.hints]));
  check(bc.shots.length === 1 && bc.shot_meta[0].w === 1400, 'small web pictures (a 408x128 banner) are dropped', JSON.stringify(bc.shot_meta));
  const fw = await info('formwrap-demo.com');
  check(fw.tagline.startsWith('WrapDJ records every set') && fw.tagline_from === 'page text' && fw.about === '' && !fw.note && fw.shots.length === 1, 'a page inside one big <form> and an unclosed <nav> still reads; the <noscript> lazy picture is found', JSON.stringify([fw.tagline, fw.about, fw.note, fw.shot_meta]));
  const ldcat = W.guessFrom('A DJ tool.', [], [{ applicationCategory: 'Machine Learning, Multimedia', operatingSystem: 'Windows' }]);
  check(JSON.stringify(ldcat.platforms) === '["Windows"]', 'app data: only operatingSystem counts ("Machine Learning" is not Mac)', JSON.stringify(ldcat.platforms));
  const t1h = Date.now(); const ho = await info('hostile-demo.com');
  check(Date.now() - t1h < 3000 && !ho.error, 'hostile page (1 MB of half-open tags) is read fast', `${Date.now() - t1h} ms ${ho.error || ''}`);

  const as = await info('https://apps.apple.com/us/app/mixpad-pro/id1234567890');
  check(as.kind === 'appstore' && as.name === 'MixPad Pro' && as.tagline === 'Mix two decks anywhere' && as.tagline_from === 'App Store subtitle', 'App Store: name (before " - "), the app\'s own subtitle (not a holiday event or another app\'s)', JSON.stringify(as).slice(0, 300));
  check(as.about.startsWith('MixPad Pro turns your iPhone') && as.about.includes('• Two decks') && as.builder_name === 'Pad Labs', 'App Store: about from the description, builder name', JSON.stringify(as.about));
  check(JSON.stringify(as.platforms) === '["iOS"]' && JSON.stringify(as.pricing) === '["Paid"]' && as.website === 'https://apps.apple.com/us/app/mixpad-pro/id1234567890', 'App Store: iOS, Paid ($4.99), clean store link', JSON.stringify([as.platforms, as.pricing, as.website]));
  check(as.shots.length === 3 && as.shot_meta.every(x => x.from === 'appstore'), 'App Store: screenshots copied (iPhone + iPad), the repeat dropped', JSON.stringify(as.shot_meta));
  const mac = await info('https://apps.apple.com/gb/app/cuesheet/id999000?mt=12');
  check(JSON.stringify(mac.platforms) === '["Mac"]' && JSON.stringify(mac.pricing) === '["Free"]' && mac.about === '', 'Mac App Store app: Mac, Free, no about that just repeats the one line', JSON.stringify(mac).slice(0, 300));
  const none = await info('https://apps.apple.com/us/app/x/id5550000');
  check(none.status === 404, 'App Store: an app that isn\'t there = clear 404', JSON.stringify(none));

  const errs = {
    'blocked-demo.com': [422, /blocked our fetch \(HTTP 403\)/], 'gone-demo.com': [404, /wasn't found/], 'file-demo.com/app.zip': [400, /is a file/],
    'loop-demo.com': [502, /redirects too many/], 'to-private-demo.com': [400, /local address/], 'to-http-demo.com': [400, /don't open/], 'https://to-ip-demo.com/': [400, /don't open/],
    'internal.djbad.com': [400, /public https/], 'meta.djbad.com': [400, /public https/], 'mapped.djbad.com': [400, /public https/], 'v6local.djbad.com': [400, /public https/],
    'nohost.djbad.com': [400, /Can't find/], 'https://10.0.0.1/': [400, /public https/], 'http://localhost:8787/': [400, /public https/], '': [400, /Paste a website/], 'not a link at all': [400, /look right|public https/],
  };
  const got = {};
  for (const [k, [st, re]] of Object.entries(errs)) { const x = await info(k); if (x.status !== st || !re.test(x.error || '')) got[k] = `${x.status} ${x.error}`; }
  check(!Object.keys(got).length, `clear messages: blocked, 404, a file, redirect loops, private/IP/local hosts and hops, no such host, empty (${Object.keys(errs).length} cases)`, JSON.stringify(got));
  const gh = await info('https://github.com/djtest/rich-app/tree/main');
  check(gh.github === 'https://github.com/djtest/rich-app', 'a GitHub repo link is handed to the GitHub form', JSON.stringify(gh));
  const ts = Date.now(); const slow = await info('slow-demo.com');
  check(slow.status === 504 && /too long/.test(slow.error) && Date.now() - ts < 10000, 'a slow site times out with a clear message', `${slow.status} ${slow.error} ${Date.now() - ts} ms`);
  check([...stored.values()].every(v => /^image\/(png|jpeg|gif|webp)$/.test(v.t)), 'only real pictures were stored', [...stored.values()].map(v => v.t).join());
}

if (!B) { console.log(`DONE ${P} pass, ${F} fail (part 2 skipped: no server)`); process.exit(F ? 1 : 0); }

// ---------- part 2: the local Worker ----------
console.log('Step 2 of 2: local site (sign-in, Fetch, pictures, Post, already shared, rate limit)');
const jars = {};
const ipOf = n => `10.88.${n.length}.${n.charCodeAt(0) % 250}`;
async function call(who, method, path, body, origin = B) {
  const headers = { origin, 'cf-connecting-ip': ipOf(who || 'anon') };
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
  return d.results && d.results[0];
}
const FAKE = process.env.FAKE_WEB || '';
for (const w of ['webber', 'webby2']) await signin(w);
const me = (await call('webber', 'GET', '/api/me')).data.user;
check(!!(me && me.username), 'signed in (local test account with a username)');

let r = await call(null, 'POST', '/api/website', { url: 'https://www.beatgrid-demo.com/' });
check(r.status === 401, 'Website Fetch needs a sign-in', r.status);
r = await call('webber', 'POST', '/api/website', { url: 'https://www.beatgrid-demo.com/' }, 'https://evil.example.com');
check(r.status === 403, 'Website Fetch from another site is refused (origin check)', r.status);
r = await call('webber', 'GET', '/api/website?url=' + encodeURIComponent('https://www.beatgrid-demo.com/'));
check(r.status === 404, 'GET does nothing (POST only)', r.status);

r = await call('webber', 'POST', '/api/website', { url: 'www.beatgrid-demo.com' });
const shots = (r.data && r.data.shots) || [];
check(r.status === 200 && r.data.name === 'BeatGrid' && shots.length === 5 && shots.every(s => IMG.test(s)) && !r.data.already, 'Fetch through the site: filled + 5 pictures copied', `${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
const img = await fetch(B + shots[0]);
const ib = new Uint8Array(await img.arrayBuffer());
check(img.status === 200 && img.headers.get('content-type') === 'image/png' && ib[0] === 0x89, 'a copied picture is served from our own storage', `${img.status} ${img.headers.get('content-type')}`);
const up = await sql(`SELECT COUNT(*) AS n FROM uploads WHERE user_id = 0 AND key IN (${shots.map(s => `'${s.slice(5)}'`).join(',')})`);
check(up && up[0] && up[0].n === 5, 'copies are listed like GitHub copies (user 0: swept after 7 days if never posted)', JSON.stringify(up));
if (FAKE) {
  const hits = await (await fetch(FAKE + '/__hits')).json();
  check(!hits.some(h => /^(internal|loopback)\.djbad\.com\//.test(h)), 'the local site never downloaded from a private address', JSON.stringify(hits.filter(h => /djbad/.test(h))));
}
r = await call('webber', 'POST', '/api/website', { url: 'https://to-private-demo.com/' });
check(r.status === 400 && /local address/.test(r.data.error), 'a redirect to a private address: clear 400', JSON.stringify(r));
r = await call('webber', 'POST', '/api/website', { url: 'https://blocked-demo.com/' });
check(r.status === 422 && /blocked our fetch/.test(r.data.error), 'a site that blocks us: clear message', JSON.stringify(r));
r = await call('webber', 'POST', '/api/website', { url: 'https://apps.apple.com/us/app/mixpad-pro/id1234567890' });
check(r.status === 200 && r.data.kind === 'appstore' && r.data.shots.length === 3, 'App Store link through the site', JSON.stringify(r.data).slice(0, 200));

// Post what Fetch filled (the person picked the category), then a second Fetch says it's already here
const f = (await call('webber', 'POST', '/api/website', { url: 'https://www.beatgrid-demo.com/' })).data;
r = await call('webber', 'POST', '/api/apps', { source: 'website', website_url: f.website, name: f.name, tagline: f.tagline, about: f.about, shots: f.shots.slice(0, 3), category: 'Library & prep', pricing: f.pricing, platforms: f.platforms });
const slug = r.data && r.data.slug;
check(r.status === 201 && !!slug, 'posted the filled form', JSON.stringify(r.data));
const a = (await call('webber', 'GET', `/api/apps/${slug}`)).data.app;
check(a.name === 'BeatGrid' && JSON.stringify(a.shots) === JSON.stringify(f.shots.slice(0, 3)) && a.website_url === 'https://www.beatgrid-demo.com/' && a.about.startsWith('BeatGrid reads'), 'the page has what was filled (and kept)', JSON.stringify(a).slice(0, 300));
r = await call('webby2', 'POST', '/api/website', { url: 'https://www.beatgrid-demo.com/old-page' });
check(r.status === 200 && r.data.already === slug, 'Fetch on an app that is already shared says so (with its page)', JSON.stringify(r.data && r.data.already));

// rate limit: 20 an hour per person
await sql(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20) INSERT INTO rate (key, ts) SELECT 'web:${me.id}', strftime('%s','now') FROM n`);
r = await call('webber', 'POST', '/api/website', { url: 'https://loopmaster-demo.net/' });
check(r.status === 429 && /Too many fetches/.test(r.data.error), 'rate limit: the 21st fetch in an hour is refused', JSON.stringify(r));
r = await call('webby2', 'POST', '/api/website', { url: 'https://loopmaster-demo.net/' });
check(r.status === 200, 'another person still can', r.status);
const pg = await (await fetch(B + '/submit')).text();
check(/id="wfetch"/.test(pg) && /id="wurl"/.test(pg) && /submit\.js\?v=/.test(pg), 'the Share form has the Website Fetch row');

console.log(`DONE ${P} pass, ${F} fail`);
process.exit(F ? 1 : 0);
