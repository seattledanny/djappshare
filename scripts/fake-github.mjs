#!/usr/bin/env node
// Fake GitHub API for local tests (scripts/test-all.sh). Serves one public repo, h5bp/html5-boilerplate,
// with the same shape GitHub sends; everything else is 404 (that's also what GitHub says for a private repo).
// Usage: node scripts/fake-github.mjs <port>
import http from 'node:http';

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
const routes = {
  '/repos/h5bp/html5-boilerplate': repo,
  '/repos/h5bp/html5-boilerplate/readme': { path: 'README.md', content: Buffer.from(README).toString('base64') },
  '/repos/h5bp/html5-boilerplate/releases/latest': release,
  '/repos/h5bp/html5-boilerplate/license': { content: Buffer.from('MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy').toString('base64') },
  '/users/h5bp': { login: 'h5bp', name: 'H5BP', blog: 'https://h5bp.org', bio: 'Front-end templates.' },
};
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let body = routes[u.pathname.replace(/\/+$/, '')];
  if (!body && /^\/repos\/h5bp\/html5-boilerplate\/releases$/i.test(u.pathname)) body = u.searchParams.get('page') === '1' || !u.searchParams.get('page') ? [release] : [];
  res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body || { message: 'Not Found' }));
}).listen(PORT, '127.0.0.1', () => console.log('fake GitHub on', PORT));
