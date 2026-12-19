// apex -> www redirect on every path, and www pages/files served without a sign-in lookup. Run: node scripts/apex-test.mjs
// plain Node has no HTMLRewriter (the share tags use it): a pass-through stand-in; the share tags are tested in share-test.sh
globalThis.HTMLRewriter ??= class { on() { return this; } transform(r) { return r; } };
const { default: w } = await import('../src/worker.js');   // after the stand-in above
let bad = 0;
const assets = { fetch: async r => new Response('<p>asset ' + new URL(r.url).pathname + '</p>', { headers: { 'content-type': new URL(r.url).pathname.endsWith('.css') ? 'text/css' : 'text/html' } }) };
const DB = { prepare() { throw new Error('D1 should not be touched for static files'); } };
const env = { APEX_HOST: 'djappshare.org', SITE_URL: 'https://www.djappshare.org', ASSETS: assets, DB };
for (const path of ['/', '/about', '/style.css', '/js/app.js', '/app/cratescrape?x=1', '/admin', '/api/me']) {
  const r = await w.fetch(new Request('https://djappshare.org' + path), env);
  const ok = r.status === 301 && r.headers.get('location') === 'https://www.djappshare.org' + path;
  if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', 'apex', path, r.status, r.headers.get('location'));
}
for (const path of ['/', '/about', '/style.css', '/js/app.js']) {
  const r = await w.fetch(new Request('https://www.djappshare.org' + path), env);
  const ok = r.status === 200 && r.headers.get('x-content-type-options') === 'nosniff' && (!path.endsWith('.css') && !path.startsWith('/js/') || r.headers.get('cache-control'));
  if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', 'www', path, r.status, r.headers.get('cache-control') || '');
}
for (const u of ['http://www.djappshare.org/about?x=1', 'http://djappshare.org/']) {
  const r = await w.fetch(new Request(u), env), want = 'https://www.djappshare.org' + new URL(u).pathname + new URL(u).search;
  const ok = r.status === 301 && r.headers.get('location') === want;
  if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', 'http', u, r.status, r.headers.get('location'));
}
{ const r = await w.fetch(new Request('http://localhost:8787/about'), { ...env, SITE_URL: 'http://localhost:8787', APEX_HOST: '' });
  const ok = r.status === 200; if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', 'local http dev not redirected', r.status); }
{ const r = await w.fetch(new Request('https://djappshare.org/api/auth/email', { method: 'POST', body: '{}' }), env);
  const ok = r.status === 308; if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', 'apex POST keeps method (308)', r.status); }
{ const r = await w.fetch(new Request('http://other.example/about'), env);
  const ok = r.status === 200; if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', 'http on another host not sent to the site', r.status); }
{ const r = await w.fetch(new Request('https://www.djappshare.org/about'), env);
  const ok = /max-age/.test(r.headers.get('strict-transport-security') || '') && /frame-ancestors/.test(r.headers.get('content-security-policy') || '');
  if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', 'static page has HSTS + CSP'); }
// Worker paths on www still reach the Worker, not the plain static file of the same path
for (const path of ['/api/me', '/admin', '/app/cratescrape']) {
  const r = await w.fetch(new Request('https://www.djappshare.org' + path), env);
  const ok = (await r.text()) !== '<p>asset ' + path + '</p>' && r.status !== 200 || path === '/api/me' && /json/.test(r.headers.get('content-type')); if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', 'www', path, 'reaches the Worker', r.status);
}
console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
