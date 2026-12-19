#!/usr/bin/env node
// Fake outside web for the Website Fetch tests (scripts/webfetch-test.mjs, scripts/test-all.sh). LOCAL ONLY.
// The Worker sends every outside call here when WEB_FAKE is set (tests only, see webFake in src/worker.js):
//   /dns-query?name=<host>&type=A|AAAA   fake DNS-over-HTTPS (a few hosts point at private addresses)
//   /__host/<host>/<path>                 the page or picture that https://<host>/<path> would give
//   /__hits                               every host + path asked for so far (so tests can prove what was NEVER fetched)
// Usage: node scripts/fake-web.mjs <port>
import http from 'node:http';
import zlib from 'node:zlib';

const PORT = Number(process.argv[2] || 18790);
function png(w, h, rgb) {
  const crc = b => zlib.crc32(b);
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const row = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const DNS = {   // host -> [A list, AAAA list]; missing = a normal public address; null = no such host
  'internal.djbad.com': [['10.0.0.5'], []],
  'loopback.djbad.com': [['127.0.0.1'], []],
  'v6local.djbad.com': [[], ['::1']],
  'mapped.djbad.com': [['93.184.216.34'], ['::ffff:192.168.1.10']],   // one bad address is enough to refuse
  'meta.djbad.com': [['169.254.169.254'], []],
  'nohost.djbad.com': null,
};
const BG = 'www.beatgrid-demo.com';
const HERO = png(1200, 630, [230, 80, 40]);
const PAGE = `<!doctype html><html lang="en"><head>
<meta charset="utf-8">
<title>BeatGrid - Home</title>
<meta property="og:site_name" content="BeatGrid">
<meta property="og:title" content="BeatGrid &ndash; beat grids you can trust">
<meta property="og:description" content="BeatGrid fixes the beat grids in your DJ library in one click, so every track locks to the tempo &amp; your sync just works. Made by a working DJ for working DJs, on Mac and Windows.">
<meta name="description" content="Fix beat grids fast.">
<meta property="og:image" content="/img/og-card.png">
<meta name="twitter:image" content="https://cdn.beatgrid-demo.com/social/twitter-card.png">
<link rel="canonical" href="https://www.beatgrid-demo.com/">
<link rel="icon" href="/favicon.ico">
<!-- <meta property="og:image" content="https://cdn.beatgrid-demo.com/commented-out.png"> -->
</head><body>
<nav><ul><li><a href="/">Home</a></li><li><a href="/pricing">Pricing</a></li><li>A menu item that is long enough to look like a feature line</li></ul><p>This navigation paragraph is long enough to pass the length test but sits in the nav, so skip it.</p></nav>
<header class="hero"><img class="site-logo" src="/img/logo-wide.png" alt="BeatGrid logo"><h1>BeatGrid</h1>
<p>BeatGrid reads every track in your crates, finds the real downbeat and fixes the grid, so sync and loops stay tight all night long.</p>
<img src="/img/screen-main.png" alt="The main window" width="1280" height="800"></header>
<main>
<p>Short line.</p>
<p>It works with Serato, rekordbox and Traktor libraries, and it never touches your audio files: it only rewrites the grid data, and you can undo any change with one click.</p>
<p>We use cookies to make this site work. Read our privacy policy to learn more about the cookies we use here.</p>
<img srcset="/img/screen-small.png 400w, /img/screen-big.png 1600w" src="/img/screen-small.png" alt="Library view">
<img src="/img/screen-main.png" alt="the same picture again">
<img src="/img/hero-copy.png" alt="same bytes as the og card">
<img src="http://cdn.beatgrid-demo.com/shots/settings.png" alt="settings (http link, upgraded)">
<img src="/img/icon.png" width="32" height="32" alt="tiny">
<img src="/img/tiny-unmarked.png" alt="no size in the tag">
<img src="https://www.facebook.com/tr?id=1&ev=PageView" width="1" height="1">
<img src="/img/diagram.svg" alt="svg">
<img src="https://internal.djbad.com/secret.png" alt="private host">
<img src="/img/bounce-local.png" alt="redirects to a local address">
<img src="data:image/png;base64,iVBORw0KGgo=" alt="inline">
<img src="/img/broken.png" alt="not a picture">
<p>Pricing: $29 one-time purchase, with a free trial. <a href="https://beatgrid.gumroad.com/l/beatgrid">Buy on Gumroad</a>. A phone version for Android is coming later this year.</p>
<a href="https://downloads.beatgrid-demo.com/BeatGrid-2.1.dmg">Download for Mac</a>
<script>document.write('<p>script text that must never show up in the about box at all, really</p>')</script>
<style>p { color: red } /* style text that must not show up in the about text either */</style>
</main>
<footer><p>Copyright 2026 BeatGrid Labs. All rights reserved. Made with care in Seattle, Washington, by a DJ.</p></footer>
</body></html>`;
const LOOP_LD = { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'Loopmaster', operatingSystem: 'Windows, macOS', applicationCategory: 'MultimediaApplication',
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, screenshot: 'https://loopmaster-demo.net/shots/ld-shot.png' };
const LOOP = `<html><head><title>Welcome to Loopmaster | The free DJ looper</title>
<meta name="description" content="${'Loopmaster is a free looper for DJs that keeps every loop on the beat. '.repeat(5).trim()}">
<script type="application/ld+json">${JSON.stringify(LOOP_LD)}</script>
<link rel="canonical" href="https://evil-other-site.com/steal">
</head><body><div class="wrap"><p>${'Loop any part of a track and keep it locked to the grid while you mix. '.repeat(2)}</p></div></body></html>`;
const JSONLY = `<!doctype html><html><head><title>Spinr</title><meta name="description" content="Spinr is a web app for DJs that runs in your browser."></head>
<body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div><script src="/static/app.js"></script></body></html>`;
const BIG = `<html><head><title>Big Page</title><meta property="og:description" content="A huge page whose head comes first, so we can still read it."></head><body>
<p>This first paragraph is long enough to count as real text about the big page app for DJs.</p>${'<div>' + 'x'.repeat(1000) + '</div>\n'.repeat(1)}`.padEnd(1100 * 1024, ' ') + '<p>FAR AWAY TEXT that sits after the one megabyte cap and must never be read by the fetch.</p></body></html>';
// a product page deep in a company site, with a run-together description, "$0" and a small banner
const BIGCO = `<html><head><title>BeatPad Pro | BigCo</title><meta property="og:site_name" content="BigCo">
<meta property="og:description" content="Holiday SaleSave up to 77%DJ tools for everyone.Shop now"></head><body>
<p>BeatPad Pro turns any MIDI pad into a sampler that stays on the beat, with loops that follow your decks.</p>
<p>Starts at $0 for the basic version and stays free forever, no account needed, on any Windows PC you own.</p>
<img src="/banner.png" alt="banner"><img src="/main.png" alt="main"></body></html>`;
// the whole page inside one <form> (some site builders do this), a <nav that never closes, and a lazy-load picture in <noscript>
const FORMWRAP = `<html><head><title>WrapDJ</title></head><body><form id="page"><nav class="top"><a href="/">Home</a>
<p>WrapDJ records every set you play and splits it into tracks for you, ready to share after the gig.</p>
<img class="lazy" data-src="" src="data:image/gif;base64,R0lGOD"><noscript><img src="/lazy-shot.png" alt="app"></noscript>
</form></body></html>`;
// a hostile page: half-open tags everywhere, to prove the reader stays fast (every pattern is bounded)
const HOSTILE = '<html><head><title>x</title>' + '<meta <p <img <!-- <script <a <li <link '.repeat(25000) + '<p ' + 'a'.repeat(200000);
const AS_LOOKUP = { resultCount: 1, results: [{ kind: 'software', wrapperType: 'software', trackId: 1234567890, bundleId: 'com.padlabs.mixpad', trackName: 'MixPad Pro - DJ Mixer', artistName: 'Pad Labs',
  description: 'MixPad Pro turns your iPhone into a two-deck DJ mixer.\n\nFEATURES\n• Two decks with sync\n• Effects and loops\n\nMade for weddings and parties.',
  screenshotUrls: ['https://is1-ssl.mzstatic.com/image/thumb/a/392x696bb.png', 'https://is1-ssl.mzstatic.com/image/thumb/b/392x696bb.png', 'https://is1-ssl.mzstatic.com/image/thumb/a-copy/392x696bb.png'],
  ipadScreenshotUrls: ['https://is1-ssl.mzstatic.com/image/thumb/c/1024x768bb.png'], price: 4.99, formattedPrice: '$4.99', trackViewUrl: 'https://apps.apple.com/us/app/mixpad-pro/id1234567890?uo=4' }] };
const AS_MAC = { resultCount: 1, results: [{ kind: 'mac-software', trackName: 'CueSheet', artistName: 'Cue Co', description: 'CueSheet keeps your cue points in one place.', screenshotUrls: [], price: 0, formattedPrice: 'Free' }] };

const ROUTES = {   // host + path -> body | [status, headers, body] | async fn
  [`${BG}/`]: [200, { 'content-type': 'text/html; charset=utf-8' }, PAGE],
  [`${BG}/old-page`]: [301, { location: '/' }, ''],
  [`${BG}/img/og-card.png`]: HERO,
  [`${BG}/img/hero-copy.png`]: HERO,
  [`${BG}/img/logo-wide.png`]: png(600, 150, [10, 10, 10]),
  [`${BG}/img/screen-main.png`]: png(1280, 800, [40, 120, 230]),
  [`${BG}/img/screen-big.png`]: png(1600, 1000, [40, 200, 90]),
  [`${BG}/img/screen-small.png`]: png(400, 250, [99, 99, 99]),
  [`${BG}/img/icon.png`]: png(32, 32, [1, 2, 3]),
  [`${BG}/img/tiny-unmarked.png`]: png(64, 64, [4, 5, 6]),
  [`${BG}/img/broken.png`]: Buffer.from('<html>not a picture</html>'),
  [`${BG}/img/bounce-local.png`]: [302, { location: 'https://loopback.djbad.com/x.png' }, ''],
  ['cdn.beatgrid-demo.com/social/twitter-card.png']: png(1200, 600, [200, 40, 200]),
  ['cdn.beatgrid-demo.com/shots/settings.png']: png(900, 600, [30, 30, 120]),
  ['internal.djbad.com/secret.png']: png(900, 600, [0, 0, 0]),
  ['loopback.djbad.com/x.png']: png(900, 600, [0, 0, 1]),
  ['loopmaster-demo.net/']: [200, { 'content-type': 'text/html; charset=utf-8' }, LOOP],
  ['loopmaster-demo.net/shots/ld-shot.png']: png(1000, 700, [120, 60, 20]),
  ['spinr-demo.io/']: [200, { 'content-type': 'text/html' }, JSONLY],
  ['big-demo.com/']: [200, { 'content-type': 'text/html' }, BIG],
  ['www.bigco-demo.com/en/products/beatpad/']: [200, { 'content-type': 'text/html' }, BIGCO],
  ['www.bigco-demo.com/banner.png']: png(408, 128, [5, 5, 5]),
  ['www.bigco-demo.com/main.png']: png(1400, 800, [7, 77, 177]),
  ['formwrap-demo.com/']: [200, { 'content-type': 'text/html' }, FORMWRAP],
  ['formwrap-demo.com/lazy-shot.png']: png(1100, 700, [150, 30, 90]),
  ['hostile-demo.com/']: [200, { 'content-type': 'text/html' }, HOSTILE],
  ['blocked-demo.com/']: [403, { 'content-type': 'text/html', 'cf-mitigated': 'challenge' }, '<html>Just a moment...</html>'],
  ['gone-demo.com/']: [404, { 'content-type': 'text/html' }, 'not here'],
  ['file-demo.com/app.zip']: [200, { 'content-type': 'application/zip' }, Buffer.alloc(2048)],
  ['loop-demo.com/']: [302, { location: 'https://loop-demo.com/' }, ''],
  ['to-private-demo.com/']: [302, { location: 'https://internal.djbad.com/admin' }, ''],
  ['to-http-demo.com/']: [302, { location: 'http://127.0.0.1:9/' }, ''],
  ['to-ip-demo.com/']: [302, { location: 'https://169.254.169.254/latest/meta-data/' }, ''],
  ['slow-demo.com/']: async res => { await new Promise(r => setTimeout(r, 10000)); res.writeHead(200, { 'content-type': 'text/html' }); res.end('<title>late</title>'); },
  ['itunes.apple.com/lookup?id=1234567890&country=us']: [200, { 'content-type': 'text/javascript; charset=utf-8' }, JSON.stringify(AS_LOOKUP)],
  ['itunes.apple.com/lookup?id=999000&country=gb']: [200, { 'content-type': 'text/javascript' }, JSON.stringify(AS_MAC)],
  ['itunes.apple.com/lookup?id=5550000&country=us']: [200, { 'content-type': 'text/javascript' }, JSON.stringify({ resultCount: 0, results: [] })],
  ['apps.apple.com/us/app/id1234567890']: [301, { location: 'https://apps.apple.com/us/app/mixpad-pro/id1234567890' }, ''],
  ['apps.apple.com/us/app/mixpad-pro/id1234567890']: [200, { 'content-type': 'text/html' }, '<html><body><script type="application/json">{"events":[{"title":"Happy Holidays","subtitle":"Tis the season, holiday event"}],"app":{"bundleId":"com.padlabs.mixpad","isEditorsChoice":false,"subtitle":"Mix two decks anywhere"},"more":[{"bundleId":"com.other.app","subtitle":"Someone else\'s app"}]}</script></body></html>'],
  ['is1-ssl.mzstatic.com/image/thumb/a/1290x0w.jpg']: png(392, 696, [10, 100, 200]),
  ['is1-ssl.mzstatic.com/image/thumb/b/1290x0w.jpg']: png(392, 696, [200, 100, 10]),
  ['is1-ssl.mzstatic.com/image/thumb/a-copy/1290x0w.jpg']: png(392, 696, [10, 100, 200]),
  ['is1-ssl.mzstatic.com/image/thumb/c/1290x0w.jpg']: png(1024, 768, [50, 150, 50]),
};
const hits = [];
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/__hits') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(hits)); }
  if (u.pathname === '/dns-query') {
    const name = (u.searchParams.get('name') || '').toLowerCase(), type = u.searchParams.get('type');
    hits.push('dns:' + name);
    const d = DNS[name];
    const body = d === null ? { Status: 3 } : { Status: 0, Answer: (d ? (type === 'AAAA' ? d[1] : d[0]) : (type === 'AAAA' ? [] : ['93.184.216.34'])).map(ip => ({ name, type: type === 'AAAA' ? 28 : 1, data: ip })) };
    res.writeHead(200, { 'content-type': 'application/dns-json' }); return res.end(JSON.stringify(body));
  }
  if (!u.pathname.startsWith('/__host/')) { res.writeHead(404); return res.end(); }
  const key = u.pathname.slice('/__host/'.length) + u.search;
  hits.push(key);
  const r = ROUTES[key];
  if (!r) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('nope'); }
  if (typeof r === 'function') return r(res);
  if (Buffer.isBuffer(r)) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(r); }
  res.writeHead(r[0], r[1]); res.end(r[2]);
}).listen(PORT, '127.0.0.1', () => console.log('fake web on', PORT));
