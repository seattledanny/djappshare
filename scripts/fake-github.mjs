#!/usr/bin/env node
// Fake GitHub API for local tests (scripts/test-all.sh). Serves one public repo, h5bp/html5-boilerplate,
// with the same shape GitHub sends; everything else is 404 (that's also what GitHub says for a private repo).
// Usage: node scripts/fake-github.mjs <port>
import http from 'node:http';
import zlib from 'node:zlib';

const PORT = Number(process.argv[2] || 18780);
const README = `# HTML5 Boilerplate

HTML5 Boilerplate is a professional front-end template for building fast, robust, and adaptable web apps or sites.

${'This project is the product of over 10 years of iterative development and community knowledge. It does not impose a specific development philosophy or framework, so you are free to architect your code in the way that you want. '.repeat(5)}

## About

- Lightweight and fast
- Works everywhere
- Free and open source
`;
const repo = {
  id: 123, name: 'html5-boilerplate', full_name: 'h5bp/html5-boilerplate', private: false, archived: false, fork: false,
  html_url: 'https://github.com/h5bp/html5-boilerplate', description: 'A professional front-end template for building fast, robust, and adaptable web apps or sites.',
  homepage: 'https://html5boilerplate.com/', stargazers_count: 57717, forks_count: 12345, topics: ['html5', 'boilerplate'],
  license: { key: 'mit', name: 'MIT License', spdx_id: 'MIT' }, pushed_at: '2026-12-01T10:00:00Z', default_branch: 'main',
  owner: { login: 'h5bp', id: 1136800, avatar_url: 'https://avatars.githubusercontent.com/u/1136800?v=4', type: 'Organization' },
};
const release = { tag_name: 'v9.0.1', published_at: '2026-10-01T10:00:00Z', html_url: 'https://github.com/h5bp/html5-boilerplate/releases/tag/v9.0.1', prerelease: false,
  assets: [{ download_count: 1200 }, { download_count: 34 }] };
// ---- a second repo full of pictures (12/18): every kind of image GitHub can show, plus the junk we must skip ----
// Solid-color PNGs (real headers, real sizes). Same color + size = same bytes (to test repeat removal).
function png(w, h, rgb) {
  const crc = b => zlib.crc32(b);
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const row = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const gif = (w, h) => Buffer.concat([Buffer.from('GIF89a'), Buffer.from([w & 255, w >> 8, h & 255, h >> 8, 0x80, 0, 0, 200, 40, 40, 0, 0, 0, 0x2c, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0, 2, 2, 0x44, 1, 0, 0x3b])]);
// a JPEG header with a real SOF0 (the browser can't draw it, but the size reader must)
const jpg = (w, h) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from('JFIF\0'), Buffer.alloc(9), Buffer.from([0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3]), Buffer.alloc(15), Buffer.from([0xff, 0xd9])]);
const R = 'https://raw.githubusercontent.com/djtest/rich-app/main';
const IMAGES = {   // host + path -> bytes (or [status, headers] for redirects)
  'raw.githubusercontent.com/djtest/rich-app/main/docs/hero.png': png(1280, 800, [230, 80, 40]),         // README 1 (relative, in docs/ too = repeat)
  'raw.githubusercontent.com/djtest/rich-app/main/screens/one.png': png(900, 600, [40, 120, 230]),        // README 2 (./ relative)
  'raw.githubusercontent.com/djtest/rich-app/main/screens/two.png': png(900, 600, [40, 200, 90]),         // README 3 (blob link)
  'raw.githubusercontent.com/djtest/rich-app/main/screens/copy-of-one.png': png(900, 600, [40, 120, 230]), // same bytes as one.png
  'raw.githubusercontent.com/djtest/rich-app/main/assets/logo.png': png(64, 64, [0, 0, 0]),             // tiny logo: skip
  'raw.githubusercontent.com/djtest/rich-app/main/assets/strip.png': png(1200, 60, [9, 9, 9]),          // thin strip: skip
  'raw.githubusercontent.com/djtest/rich-app/main/assets/notanimage.png': Buffer.from('<html>nope</html>'), // not a picture: skip
  'raw.githubusercontent.com/djtest/rich-app/main/assets/huge.png': 'HUGE',                              // over 5 MB: skip
  'raw.githubusercontent.com/djtest/rich-app/main/demo.gif': gif(640, 400),                               // README 4 (html img)
  'raw.githubusercontent.com/djtest/rich-app/main/photo.jpg': jpg(1024, 768),                             // README 5
  'github.com/user-attachments/assets/1111aaaa-2222-3333-4444-555566667777': [302, { location: 'https://private-user-images.githubusercontent.com/1/att.png?jwt=x' }],
  'private-user-images.githubusercontent.com/1/att.png': png(800, 500, [200, 40, 200]),                  // README 6 (attachment, via redirect)
  'repository-images.githubusercontent.com/99/social.png': png(1280, 640, [250, 200, 30]),               // social preview
  'github.com/djtest/rich-app/releases/download/v2.0/screenshot.png': [302, { location: 'https://release-assets.githubusercontent.com/r/42/screenshot.png' }],
  'release-assets.githubusercontent.com/r/42/screenshot.png': png(1440, 900, [30, 30, 120]),              // release image
  'github.com/djtest/rich-app/releases/download/v2.0/evil.png': [302, { location: 'https://evil.example.com/steal.png' }], // off-GitHub redirect: never followed
  'raw.githubusercontent.com/djtest/rich-app/main/screenshots/a-main.png': png(1000, 700, [120, 60, 20]),  // folder images
  'raw.githubusercontent.com/djtest/rich-app/main/screenshots/b-settings.png': png(1000, 700, [20, 60, 120]),
  'raw.githubusercontent.com/djtest/rich-app/main/screenshots/c-extra.png': png(1000, 700, [60, 120, 20]),
  'raw.githubusercontent.com/djtest/rich-app/main/docs/hero-copy.png': png(1280, 800, [230, 80, 40]),       // = hero.png bytes
};
const RICH_README = `# Rich App

[![build](https://img.shields.io/badge/build-passing-green.svg)](https://ci.example)
![CI](https://github.com/djtest/rich-app/actions/workflows/ci.yml/badge.svg)

Rich App shows every kind of picture a README can have, so the fetch test can see which ones get kept.

![Hero](docs/hero.png)
![One](./screens/one.png "first screen")
<img src="assets/logo.png" width="40" alt="logo">
<p align="center"><img src="${R}/demo.gif" alt="demo"></p>
![Two](https://github.com/djtest/rich-app/blob/main/screens/two.png)
![Hero again](${R}/docs/hero.png)
![Off site](https://i.imgur.com/abc.png)
![svg](docs/diagram.svg)
![copy](screens/copy-of-one.png)
![photo](/photo.jpg)
![attachment](https://github.com/user-attachments/assets/1111aaaa-2222-3333-4444-555566667777)
![logo2](assets/logo.png)
![strip](assets/strip.png)
![not](assets/notanimage.png)
![huge](assets/huge.png)
![local](http://127.0.0.1:9/x.png)
![js](javascript:alert(1))
`;
const richRepo = { ...repo, id: 777, name: 'rich-app', full_name: 'djtest/rich-app', html_url: 'https://github.com/djtest/rich-app', description: 'A test app with lots of pictures.',
  homepage: null, stargazers_count: 12, forks_count: 1, topics: [], default_branch: 'main',
  owner: { login: 'djtest', id: 424242, avatar_url: 'https://avatars.githubusercontent.com/u/424242?v=4', type: 'User' } };
const richRelease = { tag_name: 'v2.0', published_at: '2026-12-01T10:00:00Z', html_url: 'https://github.com/djtest/rich-app/releases/tag/v2.0', prerelease: false,
  assets: [
    { name: 'RichApp.zip', size: 900000, download_count: 5, browser_download_url: 'https://github.com/djtest/rich-app/releases/download/v2.0/RichApp.zip' },
    { name: 'screenshot.png', size: 50000, download_count: 1, browser_download_url: 'https://github.com/djtest/rich-app/releases/download/v2.0/screenshot.png' },
    { name: 'evil.png', size: 50000, download_count: 1, browser_download_url: 'https://github.com/djtest/rich-app/releases/download/v2.0/evil.png' },
  ] };
const T = (path, type = 'blob', size = 50000, sha) => ({ path, type, size, sha: sha || path });
const trees = {
  '/repos/djtest/rich-app/git/trees/main': { tree: [T('README.md', 'blob', 2000), T('demo.gif'), T('screenshots', 'tree'), T('docs', 'tree'), T('assets', 'tree'), T('src', 'tree')] },
  '/repos/djtest/rich-app/git/trees/screenshots': { tree: [T('a-main.png'), T('b-settings.png'), T('c-extra.png')] },
  '/repos/djtest/rich-app/git/trees/docs': { tree: [T('hero-copy.png'), T('diagram.svg'), T('favicon.png')] },
  '/repos/djtest/rich-app/git/trees/assets': { tree: [T('logo.png', 'blob', 900), T('icon-512.png')] },
};
const HITS = [];   // every picture request, so the test can prove nothing off-GitHub was asked for

const routes = {
  '/repos/djtest/rich-app': richRepo,
  '/repos/djtest/rich-app/readme': { path: 'README.md', content: Buffer.from(RICH_README).toString('base64') },
  '/repos/djtest/rich-app/releases/latest': richRelease,
  '/users/djtest': { login: 'djtest', name: 'DJ Test', blog: '', bio: 'Makes test apps.' },
  ...trees,
  '/repos/h5bp/html5-boilerplate': repo,
  '/repos/h5bp/html5-boilerplate/readme': { path: 'README.md', content: Buffer.from(README).toString('base64') },
  '/repos/h5bp/html5-boilerplate/releases/latest': release,
  '/repos/h5bp/html5-boilerplate/license': { content: Buffer.from('MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy').toString('base64') },
  '/users/h5bp': { login: 'h5bp', name: 'H5BP', blog: 'https://h5bp.org', bio: 'Front-end templates.' },
};
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/__hits') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(HITS)); }
  if (u.pathname.startsWith('/__host/')) {
    const key = u.pathname.slice(8);
    HITS.push(key);
    if (key === 'github.com/djtest/rich-app') {   // the repo's web page: only its og:image matters
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<html><head><meta property="og:image" content="https://repository-images.githubusercontent.com/99/social.png"></head><body>' + 'x'.repeat(5000) + '</body></html>');
    }
    if (key === 'github.com/h5bp/html5-boilerplate') {   // auto-made card: must be skipped
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<meta property="og:image" content="https://opengraph.githubassets.com/abc/h5bp/html5-boilerplate">');
    }
    const v = IMAGES[key];
    if (v === 'HUGE') { res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(6 * 1024 * 1024) }); res.write(png(800, 600, [1, 2, 3])); return res.end(Buffer.alloc(6 * 1024 * 1024 - png(800, 600, [1, 2, 3]).length)); }
    if (Array.isArray(v)) { res.writeHead(v[0], v[1]); return res.end(); }
    if (v) { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(v); }
    res.writeHead(404); return res.end('nope');
  }
  let body = routes[u.pathname.replace(/\/+$/, '')];
  if (!body && /^\/repos\/h5bp\/html5-boilerplate\/releases$/i.test(u.pathname)) body = u.searchParams.get('page') === '1' || !u.searchParams.get('page') ? [release] : [];
  res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body || { message: 'Not Found' }));
}).listen(PORT, '127.0.0.1', () => console.log('fake GitHub on', PORT));
