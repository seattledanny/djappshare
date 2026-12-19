#!/usr/bin/env node
// Fake Google token endpoint + fake Gravatar, for local tests only (scripts/test-all.sh). Never the real services.
// Usage: node scripts/fake-google.mjs <port>
//
// POST /token  (like https://oauth2.googleapis.com/token)
//   The test makes the "code" itself: base64url(JSON { sub, email, email_verified, nonce, challenge, picture, aud?, iss?, exp? }).
//   We check PKCE like Google does (base64url(sha256(code_verifier)) must equal the challenge in the code), the grant
//   type and the client secret, then send back an id_token whose claims are the code's (aud = client_id unless the code
//   overrides it, to test a wrong audience). Bad PKCE / secret = 400 invalid_grant.
// GET /avatar/<sha256 of email>?s=256&d=404&r=g  (like Gravatar)
//   A 96 x 96 PNG for emails turned on with POST /__gravatar/on/<email>, else 404. Without d=404 it sends a
//   "default" picture (so a missing d=404 shows up in the tests). GET /__hits/<email> = how many times it was asked.
import http from 'node:http';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const PORT = Number(process.argv[2] || 18790);
const SECRET = 'fake-secret';
const b64url = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
function png(w, h, rgb) {
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const row = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
const gravatars = new Map();   // email hash -> color
const hits = new Map();        // email hash -> count
const read = req => new Promise(ok => { let s = ''; req.on('data', d => { s += d; }); req.on('end', () => ok(s)); });
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let m;
  if (req.method === 'POST' && u.pathname === '/token') {
    const f = new URLSearchParams(await read(req));
    let c;
    try { c = JSON.parse(Buffer.from(f.get('code') || '', 'base64url').toString()); } catch { return send(res, 400, { error: 'invalid_grant' }); }
    if (f.get('grant_type') !== 'authorization_code' || f.get('client_secret') !== SECRET || !f.get('redirect_uri')) return send(res, 400, { error: 'invalid_request' });
    if (b64url(crypto.createHash('sha256').update(f.get('code_verifier') || '').digest()) !== c.challenge) return send(res, 400, { error: 'invalid_grant', error_description: 'PKCE' });
    const claims = { iss: c.iss || 'https://accounts.google.com', aud: c.aud || f.get('client_id'), sub: c.sub, email: c.email, email_verified: c.email_verified,
      nonce: c.nonce, picture: c.picture, iat: Math.floor(Date.now() / 1000), exp: c.exp ?? Math.floor(Date.now() / 1000) + 3600 };
    const tok = [b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })), b64url(JSON.stringify(claims)), b64url('fake-signature')].join('.');
    return send(res, 200, { access_token: 'fake-access', id_token: tok, token_type: 'Bearer', expires_in: 3599 });
  }
  if (req.method === 'POST' && (m = u.pathname.match(/^\/__gravatar\/(on|off)\/(.+)$/))) {
    const h = sha(decodeURIComponent(m[2]).trim().toLowerCase());
    if (m[1] === 'on') gravatars.set(h, [Number(u.searchParams.get('r') || 40), 120, 200]); else gravatars.delete(h);
    return send(res, 200, { ok: true, hash: h });
  }
  if (req.method === 'GET' && (m = u.pathname.match(/^\/__hits\/(.+)$/))) return send(res, 200, { hits: hits.get(sha(decodeURIComponent(m[1]).trim().toLowerCase())) || 0 });
  if (req.method === 'GET' && (m = u.pathname.match(/^\/avatar\/([a-f0-9]{64})$/))) {
    hits.set(m[1], (hits.get(m[1]) || 0) + 1);
    if (u.searchParams.get('d') !== '404') return send(res, 200, png(96, 96, [128, 128, 128]), 'image/png');   // Gravatar's default picture
    const col = gravatars.get(m[1]);
    return col ? send(res, 200, png(96, 96, col), 'image/png') : send(res, 404, 'Not Found', 'text/plain');
  }
  send(res, 404, { error: 'not here' });
}).listen(PORT, '127.0.0.1', () => console.log('fake google + gravatar on', PORT));
