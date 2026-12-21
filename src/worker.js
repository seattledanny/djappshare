// DJ AppShare — Cloudflare Worker (API + app pages + weekly link check)
// Static pages live in ./public (Workers static assets). D1 = DB, R2 = SHOTS, Email = EMAIL.
import { usernameProblem, usernameCandidates, USERNAME_MAX } from './usernames.js';

const CATEGORIES = ['Library & prep', 'Performance', 'Controllers & MIDI', 'Lights & visuals', 'Business & CRM', 'Utilities', 'Other'];
const PRICING = ['Free', 'Paid', 'Open source'];
const PLATFORMS = ['Mac', 'Windows', 'Linux', 'Web', 'iOS', 'Android'];
const REPORT_REASONS = ['spam', 'broken', 'malware', 'other'];
const HIDE_AT = 3;
const DAY = 86400;
const SESSION_DAYS = 30;
const SHOT_HOSTS = ['raw.githubusercontent.com', 'github.com', 'user-images.githubusercontent.com', 'camo.githubusercontent.com', 'avatars.githubusercontent.com'];

const now = () => Math.floor(Date.now() / 1000);

// ---------- small helpers ----------
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const err = (status, message) => json({ error: message }, status);
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new HttpError(status, message); };

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function randomToken(bytes = 32) {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return [...a].map(b => b.toString(16).padStart(2, '0')).join('');
}
function cookie(req, name) {
  const raw = req.headers.get('cookie') || '';
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) { try { return decodeURIComponent(part.slice(i + 1)); } catch { return null; } }
  }
  return null;
}
const setCookie = (name, value, maxAge) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
function safeNext(n) {
  if (typeof n !== 'string' || n.length > 300 || !n.startsWith('/') || /[\s\\\u0000-\u001f\u007f]/.test(n)) return '/';
  try {
    const u = new URL(n, 'https://djappshare.invalid');
    return u.origin === 'https://djappshare.invalid' ? u.pathname + u.search + u.hash : '/';
  } catch { return '/'; }
}
const arr = s => { try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);

function httpUrl(s, { required = false } = {}) {
  s = clean(s, 500);
  if (!s) { if (required) fail(400, 'A link is required.'); return null; }
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { fail(400, 'That link doesn\'t look right.'); }
  if (!['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.')) fail(400, 'That link doesn\'t look right.');
  return u.toString();
}

// Support link (12/18): the builder's tip jar. Links only, three sites, no money ever goes through DJ AppShare.
const SUPPORT_SITES = 'Buy Me a Coffee, Ko-fi or GitHub Sponsors';
function supportUrl(v) {
  const u = httpUrl(v);
  if (!u) return null;
  const x = new URL(u);
  const h = x.hostname.toLowerCase().replace(/^www\./, '');
  const ok = ((h === 'buymeacoffee.com' || h === 'ko-fi.com') && /^\/[A-Za-z0-9_.-]{1,60}\/?$/.test(x.pathname))
    || (h === 'github.com' && /^\/sponsors\/[A-Za-z0-9-]{1,40}\/?$/.test(x.pathname));
  const first = x.pathname.split('/')[1].toLowerCase();
  const NOT_A_PAGE = ['home', 'login', 'signin', 'signup', 'register', 'explore', 'explore-creators', 'manage', 'account', 'settings', 'dashboard', 'about', 'faq', 'shop', 'search', 'pricing', 'terms', 'privacy'];
  if (ok && h !== 'github.com' && NOT_A_PAGE.includes(first)) fail(400, 'Paste the link to your own page on that site.');
  if (!ok || x.username || x.password || x.port) fail(400, `The Support link must be a ${SUPPORT_SITES} page.`);
  return `https://${h}${x.pathname.replace(/\/$/, '')}`; // https, no www, no query or #
}

function slugify(name) {
  return name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'app';
}

async function body(req) {
  const ct = req.headers.get('content-type') || '';
  if (!ct.includes('application/json')) fail(415, 'Send JSON.');
  let b;
  try { b = await req.json(); } catch { fail(400, 'Bad JSON.'); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) fail(400, 'Bad JSON.');
  return b;
}

// ---------- rate limit (D1 counter) ----------
async function rateLimit(env, key, max, windowSec, msg = 'Slow down a little and try again soon.') {
  const n = await env.DB.prepare('SELECT COUNT(*) n FROM rate WHERE key = ? AND ts > ?').bind(key, now() - windowSec).first('n');
  if (n >= max) fail(429, msg);
  await env.DB.prepare('INSERT INTO rate (key, ts) VALUES (?, ?)').bind(key, now()).run();
}
const ipOf = req => req.headers.get('cf-connecting-ip') || 'local';

// ---------- auth ----------
async function currentUser(req, env) {
  const tok = cookie(req, 'as_s');
  if (!tok) return null;
  const row = await env.DB.prepare(
    'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.merged_into IS NULL'
  ).bind(await sha256(tok), now()).first();
  if (!row) return null;
  // an account from before usernames (12/19) that has a name: give it a username now (the backfill missed it)
  // (one try per account per Worker instance: a failure falls back to the "Pick a username" box, no retry on every request)
  if (!row.username && (row.name || row.github_login) && !giveTried.has(row.id)) {
    giveTried.add(row.id);
    row.username = await giveUsername(env, row.id, row.github_login || row.name);
  }
  row.admin = isAdmin(row, env);
  row.mod = row.admin || row.role === 'moderator';   // moderators: reports, hide, delete comments, lock, revert, ban
  row.banned = !!row.banned_at;
  return row;
}
// Roles (12/18): 'admin' (Danny only: set in the DB, or by the ADMIN_EMAILS / ADMIN_GITHUB_IDS secrets),
// 'moderator' (only the admin adds or removes them), 'user'. No API can make anyone an admin.
function isAdmin(u, env) {
  if (!u) return false;
  if (u.is_admin || u.role === 'admin') return true;
  const emails = (env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  const ids = (env.ADMIN_GITHUB_IDS || '').split(',').map(s => Number(s.trim())).filter(Boolean);
  return !!((u.email && emails.includes(u.email.toLowerCase())) || (u.github_id && ids.includes(Number(u.github_id))));
}
// hidden (1) pages: moderators see them; removed (2) pages: the admin only
const canSeeHidden = (u, a) => !a.hidden || (a.hidden === 2 ? !!(u && u.admin) : !!(u && u.mod));
const needUser = u => { if (!u) fail(401, 'Sign in first.'); return u; };
const publicName = u => u ? (u.name || u.username || u.github_login || 'someone') : 'someone';

async function startSession(env, userId) {
  const tok = randomToken();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256(tok), userId, now() + SESSION_DAYS * DAY).run();
  return setCookie('as_s', tok, SESSION_DAYS * DAY);
}

const githubEnabled = env => !!(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);

async function emailSignIn(req, env) {
  const b = await body(req);
  const email = clean(b.email, 200).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'That email doesn\'t look right.');
  const ip = req.headers.get('cf-connecting-ip') || '';
  const hourAgo = now() - 3600;
  const byEmail = await env.DB.prepare('SELECT COUNT(*) n FROM login_tokens WHERE email = ? AND created_at > ?').bind(email, hourAgo).first('n');
  const byIp = await env.DB.prepare('SELECT COUNT(*) n FROM login_tokens WHERE ip = ? AND created_at > ?').bind(ip, hourAgo).first('n');
  if (byEmail >= 3 || byIp >= 10) fail(429, 'Too many sign-in emails. Try again in an hour.');
  const tok = randomToken();
  await env.DB.prepare('INSERT INTO login_tokens (token_hash, email, ip, next, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await sha256(tok), email, ip, safeNext(b.next), now() + 15 * 60, now()).run();
  const link = `${env.SITE_URL}/api/auth/verify?t=${tok}`;
  if (env.DEV_LINKS === '1' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.SITE_URL)) return json({ ok: true, dev: link }); // local dev only
  if (!env.EMAIL) fail(503, 'Email sign-in is down. Try GitHub.');
  try { await env.EMAIL.send({
    to: email,
    from: { email: env.FROM_EMAIL, name: 'DJ AppShare' },
    subject: 'Your DJ AppShare sign-in link',
    text: `Tap this link to sign in to DJ AppShare:\n\n${link}\n\nIt works once and runs out in 15 minutes. If you didn't ask for it, ignore this email.`,
    html: `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#17160f">
<p>Tap the button to sign in to DJ AppShare.</p>
<p><a href="${link}" style="display:inline-block;background:#c2381a;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">Sign in</a></p>
<p style="font-size:14px;color:#4a4840">It works once and runs out in 15 minutes. If you didn't ask for it, ignore this email.</p></div>`,
  }); } catch (e) {
    console.error('email send failed', e && e.message);
    await env.DB.prepare('DELETE FROM login_tokens WHERE token_hash = ?').bind(await sha256(tok)).run();
    fail(502, 'Couldn\'t send the email. Try again in a minute.');
  }
  return json({ ok: true });
}

// GET shows a confirm button (mail scanners prefetch links; a POST keeps the one-time link safe).
function verifyPage(req) {
  const t = new URL(req.url).searchParams.get('t') || '';
  const safe = t.replace(/[^a-f0-9]/g, '').slice(0, 64);
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign in — DJ AppShare</title><script src="/js/theme.js"></script><link rel="stylesheet" href="/style.css"></head>
<body><main class="wrap"><div class="scrim" style="position:static;min-height:80vh"><form class="dialog" method="post" action="/api/auth/verify">
<h2>Sign in</h2><p>One tap and you're in.</p><input type="hidden" name="t" value="${safe}">
<button class="btn primary big" style="width:100%" type="submit">Sign in to DJ AppShare</button></form></div></main></body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

async function verifyPost(req, env, ctx) {
  const form = await req.formData();
  const tok = String(form.get('t') || '');
  const h = await sha256(tok);
  const row = await env.DB.prepare('SELECT * FROM login_tokens WHERE token_hash = ?').bind(h).first();
  if (!row || row.used || row.expires_at < now()) {
    return new Response(null, { status: 303, headers: { location: '/?signin=expired' } });
  }
  const claimed = await env.DB.prepare('UPDATE login_tokens SET used = 1 WHERE token_hash = ? AND used = 0').bind(h).run();
  if (!claimed.meta.changes) return new Response(null, { status: 303, headers: { location: '/?signin=expired' } });
  let user = await env.DB.prepare('SELECT * FROM users WHERE email = ? AND merged_into IS NULL').bind(row.email).first();
  if (!user) {
    user = await env.DB.prepare('INSERT INTO users (email, created_at) VALUES (?, ?) RETURNING *').bind(row.email, now()).first();
  }
  const c = await startSession(env, user.id);
  later(ctx, checkGravatar(env, user));
  return new Response(null, { status: 303, headers: { location: safeNext(row.next), 'set-cookie': c } });
}

async function githubStart(req, env) {
  if (!githubEnabled(env)) return new Response(null, { status: 303, headers: { location: '/?signin=nogithub' } });
  await rateLimit(env, 'ghstart:' + ipOf(req), 20, 3600);
  const state = randomToken(16);
  const next = safeNext(new URL(req.url).searchParams.get('next'));
  await env.DB.prepare('INSERT INTO oauth_states (state, next, expires_at) VALUES (?, ?, ?)').bind(state, next, now() + 600).run();
  const u = new URL('https://github.com/login/oauth/authorize');
  u.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
  u.searchParams.set('redirect_uri', `${env.SITE_URL}/api/auth/github/callback`);
  u.searchParams.set('state', state);
  u.searchParams.set('allow_signup', 'true');
  return new Response(null, { status: 302, headers: { location: u.toString(), 'set-cookie': setCookie('as_st', state, 600) } });
}

async function githubCallback(req, env) {
  const url = new URL(req.url);
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code') || '';
  const back = loc => new Response(null, { status: 303, headers: { location: loc, 'set-cookie': setCookie('as_st', '', 0) } });
  if (!githubEnabled(env) || !code || !state || cookie(req, 'as_st') !== state) return back('/?signin=failed');
  const st = await env.DB.prepare('DELETE FROM oauth_states WHERE state = ? AND expires_at > ? AND verifier IS NULL RETURNING next').bind(state, now()).first();
  if (!st) return back('/?signin=failed');
  const tr = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'djappshare' },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: `${env.SITE_URL}/api/auth/github/callback` }),
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  if (!tr) return back('/?signin=failed');
  const tj = await tr.json().catch(() => ({}));
  if (!tj.access_token) return back('/?signin=failed');
  const ur = await fetch('https://api.github.com/user', { headers: { authorization: `Bearer ${tj.access_token}`, 'user-agent': 'djappshare', accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000) }).catch(() => null);
  if (!ur || !ur.ok) return back('/?signin=failed');
  const gh = await ur.json();
  let user = await env.DB.prepare('SELECT * FROM users WHERE github_id = ? AND merged_into IS NULL').bind(gh.id).first();
  if (user) {
    await env.DB.prepare('UPDATE users SET github_login = ?, avatar_url = ? WHERE id = ?').bind(gh.login, gh.avatar_url, user.id).run();
    if (!user.username) await giveUsername(env, user.id, gh.login);
  } else {
    // Already signed in (email or Google)? Attach GitHub to that account (lets them claim apps; one account, two ways in).
    const current = await currentUser(req, env);
    if (current && !current.github_id) {
      await env.DB.prepare('UPDATE users SET github_id = ?, github_login = ?, avatar_url = ? WHERE id = ?').bind(gh.id, gh.login, gh.avatar_url, current.id).run();
      if (!current.username) await giveUsername(env, current.id, gh.login);
      user = current;
    } else {
      // a new account: the GitHub login is public already, so it becomes the username (real name left empty)
      user = await env.DB.prepare('INSERT INTO users (github_id, github_login, avatar_url, created_at) VALUES (?, ?, ?, ?) RETURNING *')
        .bind(gh.id, gh.login, gh.avatar_url, now()).first();
      await giveUsername(env, user.id, gh.login);
    }
  }
  const c = await startSession(env, user.id);
  const h = new Headers({ location: safeNext(st.next) });
  h.append('set-cookie', c);
  h.append('set-cookie', setCookie('as_st', '', 0));
  return new Response(null, { status: 303, headers: h });
}


// ---------- Google sign-in (Danny 12/19) ----------
// OAuth 2.0 authorization code flow with PKCE (S256), a one-time state (in a cookie AND the database) and a nonce
// that must come back inside the id_token. Only accounts whose email Google has verified can sign in.
// Who you are after a Google sign-in, in order: the account already linked to this Google account; the account you
// are signed in to right now ("Connect Google"); the account with the same verified email (email or GitHub sign-up
// that added that email); else a new account. Hidden until both secrets are set (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET).
// The id_token comes straight from Google's token endpoint over HTTPS, so its claims are checked but not its signature
// (Google's own guidance for this flow).
const googleEnabled = env => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISS = ['accounts.google.com', 'https://accounts.google.com'];
// tests: token calls go to scripts/fake-google.mjs on 127.0.0.1 (same locks as the fake GitHub: DEV_LINKS=1 + a local site)
const fakeBase = (env, v) => env.DEV_LINKS === '1' && LOCAL_SITE.test(env.SITE_URL || '') && /^http:\/\/127\.0\.0\.1:\d+$/.test(v || '') ? v : null;
const googleTokenUrl = env => { const f = fakeBase(env, env.GOOGLE_API); return f ? f + '/token' : GOOGLE_TOKEN; };
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// WITH the trailing slash: that is the exact URI registered in Google Cloud (project dj-appshare, 12/19). Google matches it to the letter.
const googleRedirect = env => `${siteBase(env)}/api/auth/google/callback/`;

async function googleStart(req, env) {
  if (!googleEnabled(env)) return new Response(null, { status: 303, headers: { location: '/?signin=nogoogle' } });
  await rateLimit(env, 'gostart:' + ipOf(req), 20, 3600);
  const state = randomToken(16), nonce = randomToken(16);
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const next = safeNext(new URL(req.url).searchParams.get('next'));
  await env.DB.prepare('INSERT INTO oauth_states (state, next, verifier, nonce, expires_at) VALUES (?, ?, ?, ?, ?)').bind(state, next, verifier, nonce, now() + 600).run();
  const u = new URL(GOOGLE_AUTH);
  u.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  u.searchParams.set('redirect_uri', googleRedirect(env));
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', 'openid email profile');
  u.searchParams.set('state', state);
  u.searchParams.set('nonce', nonce);
  u.searchParams.set('code_challenge', challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('prompt', 'select_account');
  return new Response(null, { status: 302, headers: { location: u.toString(), 'set-cookie': setCookie('as_gst', state, 600) } });
}

function jwtClaims(t) {
  const part = String(t || '').split('.')[1];
  if (!part) return null;
  try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4)), c => c.charCodeAt(0)))); }
  catch { return null; }
}
// only Google's own photo host, https, asked at 256 px
function googlePicUrl(v) {
  try {
    const u = new URL(String(v || ''));
    if (u.protocol !== 'https:' || !u.hostname.endsWith('.googleusercontent.com') || u.username || u.port) return null;
    return u.href.replace(/=s\d+(-c)?$/, '=s256-c');
  } catch { return null; }
}

async function googleCallback(req, env, ctx) {
  const url = new URL(req.url);
  const state = url.searchParams.get('state') || '', code = url.searchParams.get('code') || '';
  const back = loc => new Response(null, { status: 303, headers: { location: loc, 'set-cookie': setCookie('as_gst', '', 0) } });
  if (!googleEnabled(env) || !code || !state || code.length > 2000 || cookie(req, 'as_gst') !== state) return back('/?signin=failed');
  const st = await env.DB.prepare('DELETE FROM oauth_states WHERE state = ? AND expires_at > ? AND verifier IS NOT NULL RETURNING next, verifier, nonce').bind(state, now()).first();
  if (!st) return back('/?signin=failed');
  const tr = await fetch(googleTokenUrl(env), {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: googleRedirect(env), grant_type: 'authorization_code', code_verifier: st.verifier }),
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  if (!tr || !tr.ok) return back('/?signin=failed');
  const tj = await tr.json().catch(() => ({}));
  const c = jwtClaims(tj.id_token);
  if (!c || !GOOGLE_ISS.includes(c.iss) || c.aud !== env.GOOGLE_CLIENT_ID || !(Number(c.exp) > now()) || c.nonce !== st.nonce
    || typeof c.sub !== 'string' || !/^[0-9A-Za-z_-]{1,255}$/.test(c.sub)) return back('/?signin=failed');
  const email = clean(c.email, 200).toLowerCase();
  if (c.email_verified !== true || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return back('/?signin=unverified');
  const pic = googlePicUrl(c.picture);
  let user = await env.DB.prepare('SELECT * FROM users WHERE google_sub = ? AND merged_into IS NULL').bind(c.sub).first();
  if (!user) {
    const current = await currentUser(req, env);
    if (current && !current.google_sub) user = current;                                                    // Connect Google
    else user = await env.DB.prepare('SELECT * FROM users WHERE email = ? AND merged_into IS NULL').bind(email).first();   // same verified email
    if (user) {
      let r;
      try { r = await env.DB.prepare('UPDATE users SET google_sub = ? WHERE id = ? AND google_sub IS NULL').bind(c.sub, user.id).run(); }
      catch { return back('/?signin=failed'); }   // another tab linked this Google account a moment ago
      if (!r.meta.changes) return back('/?signin=failed');
      // a GitHub-only account gets the verified email too (so email sign-in finds it), unless another account has it
      if (!user.email) await env.DB.prepare('UPDATE users SET email = ? WHERE id = ? AND email IS NULL AND NOT EXISTS (SELECT 1 FROM users WHERE email = ?)').bind(email, user.id, email).run();
    } else {
      try {
        user = await env.DB.prepare('INSERT INTO users (email, google_sub, google_pic, created_at) VALUES (?, ?, ?, ?) RETURNING *').bind(email, c.sub, pic, now()).first();
      } catch {   // two tabs at once: the other one made it
        user = await env.DB.prepare('SELECT * FROM users WHERE google_sub = ? OR email = ?').bind(c.sub, email).first();
        if (!user) return back('/?signin=failed');
      }
    }
  }
  if (pic !== user.google_pic) await env.DB.prepare('UPDATE users SET google_pic = ? WHERE id = ?').bind(pic, user.id).run();
  await dropPersonCache(env, user.id);
  const sc = await startSession(env, user.id);
  later(ctx, checkGravatar(env, { ...user, email: user.email || email }));
  const h = new Headers({ location: safeNext(st.next) });
  h.append('set-cookie', sc);
  h.append('set-cookie', setCookie('as_gst', '', 0));
  return new Response(null, { status: 303, headers: h });
}
// run after the response when the platform lets us (ctx), else right away
const later = (ctx, p) => { const q = Promise.resolve(p).catch(e => console.error('later', e && e.message)); if (ctx && ctx.waitUntil) ctx.waitUntil(q); return q; };

async function logout(req, env) {
  const tok = cookie(req, 'as_s');
  if (tok) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(tok)).run();
  return json({ ok: true }, 200, { 'set-cookie': setCookie('as_s', '', 0) });
}

// ---------- usernames + real names (Danny 12/19) ----------
// username = the unique handle (/people/<username>, see src/usernames.js). Real name = optional, shown on the boards
// and the person page with @username under it; everywhere a name shows it falls back to the username.
const REAL_NAME_MAX = 50;
function realName(v) {
  const n = oneLine(v, REAL_NAME_MAX + 1);
  if (!n) return null;
  if (n.length > REAL_NAME_MAX) fail(400, `Keep your real name to ${REAL_NAME_MAX} characters.`);
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'’&_-]*$/u.test(n)) fail(400, 'Your real name can have letters, numbers, spaces, dots, dashes and apostrophes.');
  if (/^dj\s*app\s*share$/i.test(n.replace(/[._-]/g, ' '))) fail(400, 'That name is taken. Pick another.'); // the seed account's name
  return n;
}
// is this username free for this user? (another account's current or old username = taken)
async function usernameFree(env, name, uid) {
  return !(await env.DB.prepare(`SELECT 1 FROM users WHERE username = ?1 COLLATE NOCASE AND id != ?2
      UNION ALL SELECT 1 FROM old_usernames WHERE username = ?1 COLLATE NOCASE AND user_id != ?2 LIMIT 1`).bind(name, uid).first());
}
// give an account without a username one made from `raw` (GitHub login or the name they typed). Never fails a sign-in.
const giveTried = new Set();
async function giveUsername(env, uid, raw) {
  try {
    for (const c of usernameCandidates(raw, randomToken(2))) {
      if (!(await usernameFree(env, c, uid))) continue;
      try {
        const r = await env.DB.prepare('UPDATE users SET username = ? WHERE id = ? AND username IS NULL').bind(c, uid).run();
        if (r.meta.changes) return c;
        // lost a race to another request: use the name that one gave
        const got = await env.DB.prepare('SELECT username FROM users WHERE id = ?').bind(uid).first('username');
        return got || null;
      } catch { /* taken a moment ago: next */ }
    }
  } catch (e) { console.error('giveUsername', e && e.message); }
  return null;
}
// rename: the old one keeps pointing here (301) and stays theirs. 5 renames in 30 days, at most.
// `extra` statements (the rest of a profile save) go in the same batch, so a failed save never spends a rename.
async function changeUsername(env, user, next, extra = []) {
  const bad = usernameProblem(next);
  if (bad) fail(400, bad);
  if (user.username === next) { if (extra.length) await env.DB.batch(extra); return next; }
  if (!(await usernameFree(env, next, user.id))) fail(409, 'That username is taken. Pick another.');
  if (user.username) await rateLimit(env, 'uname:' + user.id, 5, 30 * DAY, 'You changed your username a lot lately. Try again later.');   // picking the first one is free
  const st = [];
  if (user.username && user.username.toLowerCase() !== next.toLowerCase())
    st.push(env.DB.prepare('INSERT INTO old_usernames (username, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT(username) DO NOTHING').bind(user.username, user.id, now()));
  st.push(env.DB.prepare('DELETE FROM old_usernames WHERE username = ? COLLATE NOCASE AND user_id = ?').bind(next, user.id));
  st.push(env.DB.prepare('UPDATE users SET username = ? WHERE id = ?').bind(next, user.id), ...extra);
  try { await env.DB.batch(st); } catch { fail(409, 'That username is taken. Pick another.'); }
  return next;
}
// Old API (before 12/19, kept for open tabs and scripts): sets the real name, and a username from it if there is none yet.
async function setName(req, env, user) {
  needUser(user);
  const b = await body(req);
  const name = realName(b.name);
  if (!name) fail(400, 'Type a name.');
  await env.DB.prepare('UPDATE users SET name = ? WHERE id = ?').bind(name, user.id).run();
  const username = user.username || await giveUsername(env, user.id, name);
  await dropPersonCache(env, user.id);
  return json({ ok: true, name, username });
}

// "Hide me from People" (Danny 12/18): off the People list, no person page, "someone" on the boards. Takes up to 5 min (edge cache).
async function setHidden(req, env, user) {
  needUser(user);
  const b = await body(req);
  if (typeof b.hide !== 'boolean') fail(400, 'Send hide: true or false.');
  await env.DB.prepare('UPDATE users SET hide_people = ? WHERE id = ?').bind(b.hide ? 1 : 0, user.id).run();
  return json({ ok: true, hide: b.hide });
}

const meJson = (u, env) => ({
  user: u ? { id: u.id, name: nameOf(u), username: u.username || null, real_name: u.name || '', github_login: u.github_login || null, has_email: !!u.email, has_google: !!u.google_sub,
    admin: !!u.admin, mod: !!u.mod, banned: !!u.banned, hidden: !!u.hide_people, needs_name: !u.username, profile: myProfile(u), photo_locked: !!u.photo_locked } : null,
  github: githubEnabled(env),
  google: googleEnabled(env),
});

// ---------- GitHub auto-fill ----------
function parseRepo(input) {
  const s = clean(input, 300).replace(/\.git(?=$|[/?#])/, '');
  let m = s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})/i);
  if (!m) m = s.match(/^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/);
  if (!m || /^\.+$/.test(m[2])) fail(400, 'Paste a link like github.com/owner/repo.');
  return { owner: m[1], name: m[2] };
}

function ghHeaders(env, accept = 'application/vnd.github+json') {
  const h = { 'user-agent': 'djappshare (www.djappshare.org)', accept, 'x-github-api-version': '2022-11-28' };
  if (env.GITHUB_TOKEN) h.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  else if (githubEnabled(env)) h.authorization = 'Basic ' + btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`);
  return h;
}
// Local tests only: GITHUB_API points GitHub calls at scripts/fake-github.mjs on 127.0.0.1 (never on the live site:
// it needs DEV_LINKS=1 and a 127.0.0.1 address, and the live config sets neither).
const LOCAL_SITE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const GH_API = 'https://api.github.com';
const ghBase = env => env.DEV_LINKS === '1' && LOCAL_SITE.test(env.SITE_URL || '') && /^http:\/\/127\.0\.0\.1:\d+$/.test(env.GITHUB_API || '') ? env.GITHUB_API : GH_API;
async function gh(env, path) {
  let r;
  const base = ghBase(env);
  const headers = ghHeaders(env);
  if (base !== GH_API) delete headers.authorization;   // never send real keys to the fake
  try { r = await fetch(base + path, { headers, signal: AbortSignal.timeout(10000) }); }
  catch { fail(502, 'GitHub didn\'t answer. Try again.'); }
  if (r.status === 404) return null;
  if (r.status === 403 || r.status === 429) fail(503, 'GitHub is busy. Try again in a few minutes.');
  if (!r.ok) fail(502, 'GitHub didn\'t answer. Try again.');
  return r.json();
}

function b64utf8(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// README pictures, in page order: markdown ![](...) and HTML <img>. Relative paths resolve against the README's own
// folder at the default branch (raw.githubusercontent.com). Returns candidates; nothing is downloaded here.
const fileName = href => { try { return decodeURIComponent(new URL(href).pathname.split('/').pop() || ''); } catch { return ''; } };
const README_MAX = 200 * 1024;      // README text we look at (all regexes below are bounded too)
const README_PICS = 10;              // README candidates at most, so releases + folders still get a turn
const encPath = p => p.split('/').map(encodeURIComponent).join('/');
function readmeImages(md, owner, name, branch, dir) {
  md = md.slice(0, README_MAX);
  const found = [];
  const add = (raw, attrs = '') => {
    let src = raw.trim().replace(/^<|>$/g, '').replace(/&amp;/g, '&');
    if (!src || src.startsWith('data:') || src.startsWith('#')) return;
    try {
      let u;
      if (/^https?:\/\//i.test(src)) u = new URL(src);
      else if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(src)) return;
      else {
        const root = `https://raw.githubusercontent.com/${owner}/${name}/${encodeURIComponent(branch)}/`;
        u = new URL(src.replace(/^\/+/, ''), src.startsWith('/') || !dir ? root : `${root}${encPath(dir)}/`);
      }
      if (u.protocol === 'http:' && (u.hostname === 'github.com' || u.hostname.endsWith('.githubusercontent.com'))) u.protocol = 'https:';
      // github.com/o/r/blob/branch/path -> raw
      const bm = u.hostname === 'github.com' && u.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/);
      if (bm) u = new URL(`https://raw.githubusercontent.com/${bm[1]}/${bm[2]}/${bm[3]}`);
      u.hash = '';
      if (!imgUrlOk(u)) return;
      const href = u.toString();
      const file = fileName(href);
      if (/shields\.io|travis-ci|codecov|circleci|coveralls/i.test(href) || /\.svg$/i.test(u.pathname) || JUNK_NAME.test(file)) return;
      // <img width="40"> = an icon; skip it before downloading anything (a % width says nothing about pixels)
      const wa = attrs.match(/(?:^|\s)width\s*=\s*["']?(\d+)(%|px)?/i), ha = attrs.match(/(?:^|\s)height\s*=\s*["']?(\d+)(%|px)?/i);
      if ((wa && wa[2] !== '%' && +wa[1] < 200) || (ha && ha[2] !== '%' && +ha[1] < 100)) return;
      if (!found.some(c => c.url === href) && found.length < README_PICS) found.push({ url: href, from: 'readme' });
    } catch { /* skip */ }
  };
  const hits = [];
  for (const m of md.matchAll(/!\[[^\]\n]{0,300}\]\(\s{0,5}(<[^>\n]{1,2000}>|[^)\s]{1,2000})/g)) hits.push([m.index, m[1], '']);
  for (const m of md.matchAll(/<img\b([^>]{0,1000}?)(?:\s)src\s*=\s*(?:"([^"]{1,2000})"|'([^']{1,2000})'|([^\s>"']{1,2000}))([^>]{0,1000})>/gi)) hits.push([m.index, m[2] || m[3] || m[4], ' ' + m[1] + ' ' + m[5]]);
  hits.sort((x, y) => x[0] - y[0]).forEach(([, src, attrs]) => add(src, attrs));
  return found;
}

// ---------- GitHub pictures (Danny, 12/18) ----------
// On the Share form's Fetch, on Claim, and on the builder's / a moderator's "Refresh from GitHub" (never the daily
// stats refresh) we gather every picture a repo shows: README images, the repo's own social preview, image files on
// the latest release, and image files in the usual folders. Badges, icons, logos, tiny images and repeats are
// dropped, and up to MAX_SHOTS are COPIED into R2 as /img/<content hash>. Pages never hotlink GitHub.
const MAX_SHOTS = 8;
const IMG_MAX_BYTES = 5 * 1024 * 1024;
const IMG_TRIES = 16;               // downloads per fetch, at most
const IMG_DEADLINE_MS = 20000;      // stop starting new downloads after this
const IMG_FOLDERS = ['screenshots', 'screenshot', 'screens', 'docs', 'doc', 'assets', 'images', 'image', 'img', 'media', '.github'];
const IMG_EXT = /\.(png|jpe?g|webp|gif)$/i;
// We only ever download from GitHub's own hosts (every redirect hop is checked again). On github.com itself only
// release files, raw files and README attachments.
const IMG_HOSTS = ['raw.githubusercontent.com', 'user-images.githubusercontent.com', 'private-user-images.githubusercontent.com',
  'camo.githubusercontent.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'repository-images.githubusercontent.com'];
const GH_IMG_PATH = /^\/(?:user-attachments\/assets\/[A-Za-z0-9-]{8,64}|[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}\/(?:raw|releases\/download)\/[^?#]+)$/;
const JUNK_NAME = /badge|shields?\b|favicon|sponsor|donate|buymeacoffee|ko-?fi|paypal|patreon|made-?with|powered-?by/i;
const SMALL_NAME = /logo|icon|avatar|emoji/i;
function imgUrlOk(u) {
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  if (IMG_HOSTS.includes(u.hostname)) return true;
  return u.hostname === 'github.com' && GH_IMG_PATH.test(u.pathname);
}
// tests: every GitHub host is served by scripts/fake-github.mjs under /__host/<host>/<path> (same gate as ghBase)
const ghWebUrl = (env, u) => ghBase(env) === GH_API ? u.toString() : `${ghBase(env)}/__host/${u.hostname}${u.pathname}${u.search}`;
const GH_UA = 'djappshare (www.djappshare.org)';

async function readCapped(r, cap) {
  const len = Number(r.headers.get('content-length') || 0);
  if (len > cap || !r.body) { try { await r.body?.cancel(); } catch { } return null; }
  const reader = r.body.getReader();
  const parts = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > cap) { try { await reader.cancel(); } catch { } return null; }
    parts.push(value);
  }
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.byteLength; }
  return out;
}
// the first `cap` bytes only (for big HTML pages: the og:image tag is in the head)
async function readHead(r, cap) {
  if (!r.body) return new Uint8Array();
  const reader = r.body.getReader();
  const parts = []; let n = 0;
  while (n < cap) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); n += value.byteLength;
  }
  try { await reader.cancel(); } catch { }
  const out = new Uint8Array(Math.min(n, cap)); let o = 0;
  for (const p of parts) { const take = Math.min(p.byteLength, out.length - o); out.set(p.subarray(0, take), o); o += take; if (o >= out.length) break; }
  return out;
}
// width x height from the file header (PNG, GIF, WebP, JPEG). null = can't tell.
function imageSize(b, ext) {
  const u16 = i => (b[i] << 8) | b[i + 1], u32 = i => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  if (ext === 'png' && b.length >= 24) return [u32(16), u32(20)];
  if (ext === 'gif' && b.length >= 10) return [b[6] | (b[7] << 8), b[8] | (b[9] << 8)];
  if (ext === 'webp' && b.length >= 30) {
    const t = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (t === 'VP8 ') return [(b[26] | (b[27] << 8)) & 0x3fff, (b[28] | (b[29] << 8)) & 0x3fff];
    if (t === 'VP8L') return [1 + (((b[22] & 0x3f) << 8) | b[21]), 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6))];
    if (t === 'VP8X') return [1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16))];
    return null;
  }
  if (ext === 'jpg') {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [u16(i + 7), u16(i + 5)];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      i += 2 + u16(i + 2);
    }
  }
  return null;
}
// a screenshot, not a badge / icon / logo: at least 200 px on the long side and 100 on the short side
function bigEnough(img, name) {
  const long = Math.max(img.w, img.h), short = Math.min(img.w, img.h);
  if (long < 200 || short < 100) return false;
  return !(SMALL_NAME.test(name) && long < 400);
}
async function fetchImage(env, href, deadline) {
  let u;
  try { u = new URL(href); } catch { return null; }
  for (let hop = 0; hop < 4; hop++) {
    if (!imgUrlOk(u)) return null;
    const left = deadline - Date.now();
    if (left < 500) return null;
    let r;
    try { r = await fetch(ghWebUrl(env, u), { redirect: 'manual', headers: { 'user-agent': GH_UA, accept: 'image/*' }, signal: AbortSignal.timeout(Math.min(8000, left)) }); }
    catch { return null; }
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location');
      try { await r.body?.cancel(); } catch { }
      if (!loc) return null;
      try { u = new URL(loc, u); } catch { return null; }
      continue;
    }
    return imageFrom(r);
  }
  return null;
}
// a downloaded picture: real image bytes (sniffed, not trusted from headers), under the size cap, with a readable size
async function imageFrom(r) {
  if (!r.ok) { try { await r.body?.cancel(); } catch { } return null; }
  const bytes = await readCapped(r, IMG_MAX_BYTES).catch(() => null);
  if (!bytes) return null;
  const kind = sniff(bytes);
  if (!kind) return null;
  const dim = imageSize(bytes, kind[1]);
  if (!dim) return null;
  return { bytes, type: kind[0], ext: kind[1], w: dim[0], h: dim[1] };
}
async function sha256bytes(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
}
// Downloads candidates in order (4 at a time), keeps real screenshots, drops repeats by content, stores each kept one.
// Returns [{url:'/img/<hash>.<ext>', from, w, h}], at most `max`.
async function copyImages(env, cands, store, max = MAX_SHOTS, getter = fetchImage) {
  const deadline = Date.now() + IMG_DEADLINE_MS;
  const queue = cands.slice(0, IMG_TRIES);
  const kept = [], hashes = new Set();
  for (let i = 0; i < queue.length && kept.length < max && Date.now() < deadline; i += 4) {
    const batch = queue.slice(i, i + 4);
    const got = await Promise.all(batch.map(c => getter(env, c.url, deadline).catch(() => null)));
    for (let j = 0; j < batch.length && kept.length < max; j++) {
      const g = got[j];
      if (!g || !bigEnough(g, fileName(batch[j].url))) continue;
      const hash = await sha256bytes(g.bytes);
      if (hashes.has(hash)) continue;
      hashes.add(hash);
      const key = `${hash.slice(0, 32)}.${g.ext}`;
      try { await store(key, g.bytes, g.type); } catch (e) { console.error('picture store', key, e && e.message); continue; }
      kept.push({ url: `/img/${key}`, from: batch[j].from, w: g.w, h: g.h });
    }
  }
  return kept;
}
// Copies are listed in uploads with user_id 0 (so they don't count against anyone's daily upload limit). The cron
// removes copies no page or page version uses after PICTURE_KEEP_DAYS (Share-form fetches that were never posted).
const PICTURE_KEEP_DAYS = 7;
const NEW_COPIES_PER_DAY = 80;   // new pictures one person can copy in a day (moderators: no cap)
// The row goes in first, then the file, so the sweep never sees a file without a row (or removes one being re-used).
const r2Store = (env, user) => async (key, bytes, type) => {
  await env.DB.prepare('INSERT INTO uploads (key, user_id, content_type, created_at) VALUES (?, 0, ?, ?) ON CONFLICT(key) DO UPDATE SET created_at = excluded.created_at WHERE uploads.user_id = 0')
    .bind(key, type, now()).run();
  if (await env.SHOTS.head(key)) return;
  if (user && !user.mod) await rateLimit(env, 'ghcopy:' + user.id, NEW_COPIES_PER_DAY, DAY, 'That\'s enough new pictures for today.');
  await env.SHOTS.put(key, bytes, { httpMetadata: { contentType: type } });
};
async function sweepPictures(env) {
  let gone = 0, kept = 0, failed = 0;
  for (let round = 0; round < 10; round++) {   // up to 500 a day
    const { results } = await env.DB.prepare('SELECT key FROM uploads WHERE user_id = 0 AND created_at < ? ORDER BY created_at LIMIT 50').bind(now() - PICTURE_KEEP_DAYS * DAY).all();
    if (!results.length) break;
    for (const { key } of results) {
      try {
        const like = `%/img/${key}%`;
        const used = await env.DB.prepare('SELECT EXISTS(SELECT 1 FROM apps WHERE shots LIKE ?1) OR EXISTS(SELECT 1 FROM revisions WHERE data LIKE ?1) AS u').bind(like).first('u');
        if (used) { await env.DB.prepare('UPDATE uploads SET user_id = -1 WHERE key = ? AND user_id = 0').bind(key).run(); kept++; continue; }   // -1 = in use, kept for good
        const del = await env.DB.prepare('DELETE FROM uploads WHERE key = ? AND user_id = 0 AND created_at < ?').bind(key, now() - PICTURE_KEEP_DAYS * DAY).run();
        if (!del.meta.changes) continue;   // fetched again just now: keep it
        await env.SHOTS.delete(key);
        gone++;
      } catch (e) {
        failed++; console.error('sweep', key, e && e.message);
        // move it to the back of the line so one bad key can't block the rest
        await env.DB.prepare('UPDATE uploads SET created_at = ? WHERE key = ? AND user_id = 0').bind(now() - PICTURE_KEEP_DAYS * DAY + 3600, key).run().catch(() => { });
      }
    }
    if (results.length < 50) break;
  }
  if (gone || failed) console.log(`pictures: removed ${gone} unused GitHub copies, ${kept} in use, ${failed} failed`);
}
const rawUrl = (full, branch, path) => `https://raw.githubusercontent.com/${full}/${encodeURIComponent(branch)}/${path.split('/').map(encodeURIComponent).join('/')}`;
// The repo's own social preview (Settings > Social preview). GitHub's auto-made text card is skipped: it isn't a picture of the app.
async function socialPreview(env, full) {
  try {
    const r = await fetch(ghWebUrl(env, new URL(`https://github.com/${full}`)), { redirect: 'manual', headers: { 'user-agent': GH_UA, accept: 'text/html' }, signal: AbortSignal.timeout(8000) });
    if (r.status !== 200) { try { await r.body?.cancel(); } catch { } return null; }   // a renamed repo redirects: skip, never follow
    const html = new TextDecoder().decode(await readHead(r, 256 * 1024));
    const m = html.match(/<meta\b[^>]*\bproperty=["']og:image["'][^>]*\bcontent=["']([^"']+)["']/i) || html.match(/<meta\b[^>]*\bcontent=["']([^"']+)["'][^>]*\bproperty=["']og:image["']/i);
    if (!m) return null;
    const u = new URL(m[1].replace(/&amp;/g, '&'));
    return u.hostname === 'repository-images.githubusercontent.com' && imgUrlOk(u) ? u.toString() : null;
  } catch { return null; }
}
// image files in the usual folders (and root files named like screenshots), best names first
async function folderImages(env, full, branch) {
  const root = await gh(env, `/repos/${full}/git/trees/${encodeURIComponent(branch)}`).catch(() => null);
  if (!root || !Array.isArray(root.tree)) return [];
  const files = root.tree.filter(t => t.type === 'blob' && IMG_EXT.test(t.path) && /screen|shot|demo|preview/i.test(t.path)).map(t => ({ path: t.path, size: t.size }));
  const dirs = root.tree.filter(t => t.type === 'tree' && IMG_FOLDERS.includes(t.path.toLowerCase()))
    .sort((x, y) => IMG_FOLDERS.indexOf(x.path.toLowerCase()) - IMG_FOLDERS.indexOf(y.path.toLowerCase())).slice(0, 4);
  const subs = await Promise.all(dirs.map(d => gh(env, `/repos/${full}/git/trees/${d.sha}?recursive=1`).catch(() => null)));
  subs.forEach((t, i) => {
    if (!t || !Array.isArray(t.tree) || t.truncated || t.tree.length > 5000) return;   // a huge folder isn't a screenshots folder
    for (const f of t.tree) if (f.type === 'blob' && IMG_EXT.test(f.path)) files.push({ path: `${dirs[i].path}/${f.path}`, size: f.size });
  });
  const good = files.filter(f => (!f.size || (f.size >= 4096 && f.size <= IMG_MAX_BYTES)) && !JUNK_NAME.test(f.path) && !SMALL_NAME.test(f.path.split('/').pop()));
  const score = p => /screen|shot|demo|preview/i.test(p) ? 0 : /\b(ui|example|gallery)\b/i.test(p) ? 1 : 2;
  good.sort((x, y) => score(x.path) - score(y.path) || x.path.localeCompare(y.path));
  return good.slice(0, 12).map(f => ({ url: rawUrl(full, branch, f.path), from: 'folder' }));
}
function releaseImages(full, release) {
  if (!release || !Array.isArray(release.assets)) return [];
  return release.assets.slice(0, 50).filter(x => x && IMG_EXT.test(x.name || '') && !JUNK_NAME.test(x.name) && (!x.size || x.size <= IMG_MAX_BYTES))
    .map(x => { try { const u = new URL(x.browser_download_url); return u.hostname === 'github.com' && u.pathname.toLowerCase().startsWith(`/${full.toLowerCase()}/releases/download/`) ? { url: u.toString(), from: 'release' } : null; } catch { return null; } })
    .filter(Boolean).slice(0, 3);
}
async function repoImages(env, repo, readmeCands, release, store, first = []) {
  const full = repo.full_name, branch = repo.default_branch || 'HEAD';
  const [social, folders] = await Promise.all([socialPreview(env, full), folderImages(env, full, branch)]);
  const all = [...first, ...readmeCands, ...(social ? [{ url: social, from: 'social' }] : []), ...releaseImages(full, release), ...folders];
  const seen = new Set();
  return copyImages(env, all.filter(c => !seen.has(c.url) && seen.add(c.url)), store);
}

function readmeText(md, repoName) {
  // every pattern is bounded (README text is the repo owner's, so a hostile one must not burn CPU)
  let s = md.slice(0, README_MAX)
    .replace(/```[\s\S]{0,20000}?```/g, '')
    .replace(/<!--[\s\S]{0,2000}?-->/g, '')
    .replace(/<[^<>]{0,500}>/g, '')
    .replace(/\[!\[[^\[\]\n]{0,200}\]\([^()\s]{0,500}\)\]\([^()\s]{0,500}\)/g, '')     // badge wrapped in a link (before plain images, or it leaves "[](url)")
    .replace(/!\[[^\[\]\n]{0,200}\]\((?:[^()\s]|\([^()\s]{0,100}\)){0,500}(?:\s{1,5}"[^"\n]{0,200}")?\s{0,5}\)/g, '')       // images (a ( ) inside the link, a "title")
    .replace(/\[\s{0,5}\]\([^()\s]{0,500}\)/g, '')
    .replace(/\[([^\[\]\n]{1,300})\]\([^()\s]{0,500}(?:\s{1,5}"[^"\n]{0,200}")?\)/g, '$1')
    .replace(/`([^`\n]{1,300})`/g, '$1')
    .replace(/\*\*([^*\n]{1,300})\*\*/g, '$1').replace(/__([^_\n]{1,300})__/g, '$1')
    .replace(/^[ \t]{0,20}[*+][ \t]+/gm, '- ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const lines = s.split('\n').map(l => l.trim());
  const out = [];
  let skippedTitle = false;
  for (const l of lines) {
    const h = l.match(/^#{1,6}\s+(.*)$/);
    if (h) {
      if (!skippedTitle && out.join('').trim() === '') { skippedTitle = true; continue; }
      out.push('', h[1].trim(), '');
      continue;
    }
    if (/^\s*(=+|-{3,}|\|.*\|)\s*$/.test(l)) continue;
    out.push(l);
  }
  let text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (repoName && text.toLowerCase().startsWith(repoName.toLowerCase() + '\n')) text = text.slice(repoName.length).trim();
  if (text.length > 1500) {
    const cut = text.lastIndexOf('\n\n', 1500);
    text = text.slice(0, cut > 400 ? cut : 1500).trim();
  }
  return text;
}

// light = the daily refresh (no README, no owner, no pictures). Pictures only when a `store` is given (Fetch, Claim, Refresh).
async function githubInfo(env, input, { light = false, store = null, first = [] } = {}) {
  const { owner, name } = parseRepo(input);
  const repo = await gh(env, `/repos/${owner}/${name}`);
  if (!repo) fail(404, 'Can\'t find that repo. Is it public?');
  if (repo.private) fail(400, 'That repo is private. Only public repos can be shared.');
  const full = repo.full_name;
  const [readme, release, ownerInfo] = await Promise.all([
    light ? null : gh(env, `/repos/${full}/readme`).catch(() => null),
    gh(env, `/repos/${full}/releases/latest`).catch(() => null),
    light ? null : gh(env, `/users/${repo.owner.login}`).catch(() => null),
  ]);
  let about = '', readmeCands = [];
  if (readme && readme.content) {
    const md = b64utf8(readme.content);
    const dir = (readme.path || '').split('/').slice(0, -1).join('/');
    readmeCands = readmeImages(md, repo.owner.login, repo.name, repo.default_branch || 'HEAD', dir);
    about = readmeText(md, repo.name);
    const desc = (repo.description || '').trim();
    if (desc && about.toLowerCase().startsWith(desc.toLowerCase())) about = about.slice(desc.length).replace(/^[\s.:-]+/, '');
  }
  let shotMeta = [], picErr = false;
  if (!light && store) {
    try { shotMeta = await repoImages(env, repo, readmeCands, release, store, first); }
    catch (e) { picErr = true; console.error('pictures', full, e && e.message); }   // pictures never break the repo facts
  }
  const lic = repo.license && repo.license.spdx_id && repo.license.spdx_id !== 'NOASSERTION' ? repo.license.spdx_id : (repo.license ? repo.license.name : null);
  const links = [];
  if (ownerInfo && ownerInfo.blog) { try { links.push({ kind: 'site', url: httpUrl(ownerInfo.blog) }); } catch { } }
  links.push({ kind: 'github', url: `https://github.com/${repo.owner.login}` });
  return {
    repo: full,
    repo_url: repo.html_url,
    name: repo.name,
    tagline: clean(repo.description, 120),
    website: repo.homepage ? (() => { try { return httpUrl(repo.homepage); } catch { return null; } })() : null,
    about,
    stars: repo.stargazers_count,
    forks: repo.forks_count,
    topics: Array.isArray(repo.topics) ? repo.topics.map(t => clean(t, 40)) : [],
    prerelease: !!(release && release.prerelease),
    release_tag: release ? clean(release.tag_name, 40) : null,
    release_date: release ? release.published_at : null,
    release_url: release ? release.html_url : null,
    license: lic,
    updated: repo.pushed_at,
    archived: !!repo.archived,
    shots: shotMeta.map(x => x.url),
    shot_meta: shotMeta,
    ...(picErr ? { pictures_error: 'Couldn\'t read the pictures from GitHub just now. Try again in a bit.' } : {}),
    builder: {
      login: repo.owner.login,
      id: repo.owner.id,
      name: clean((ownerInfo && ownerInfo.name) || repo.owner.login, 60),
      avatar: repo.owner.avatar_url,
      line: clean(ownerInfo && ownerInfo.bio, 160),
      type: repo.owner.type,
      links,
    },
  };
}


// ---------- Website Fetch (Danny 12/19) ----------
// The Share form's Website path: paste a link, tap Fetch, and we read that page ONCE, server side, and fill the form:
// name, one line, more about it, screenshots (copied into R2 like GitHub pictures, never hotlinked), the page's own
// canonical link, and GUESSES for Runs on and Free / Paid (the person checks them). Category is never guessed.
// Nothing posts by itself: this only fills the form. App Store links (apps.apple.com) use Apple's lookup API instead.
// Safety: https only, port 443, no logins in the link, no IP-address hosts, no local names. Every host (the page, each
// redirect hop, each picture) is looked up first over DNS-over-HTTPS and refused if ANY address is private, local or
// reserved. Redirects are followed by hand (4 hops max), each hop checked again. Page: first 1 MB, 8 s per hop.
// (A Worker can't reach a private network anyway; the DNS check is the second lock, and it gives a clear message.)
// Signed-in only (POST + same origin, like every write), rate limited per user and per IP.
const WEB_UA = 'Mozilla/5.0 (compatible; DJAppShareBot/1.0; +https://www.djappshare.org/about)';
const WEB_PAGE_MAX = 1024 * 1024;
const WEB_HOPS = 4;
const DOH = 'https://cloudflare-dns.com/dns-query';
// Local tests only: WEB_FAKE points every outside call (pages, pictures, DNS, the App Store lookup) at scripts/fake-web.mjs
// on 127.0.0.1. Same three locks as GITHUB_API: DEV_LINKS=1, a local SITE_URL and a 127.0.0.1 address. Never on the live site.
const webFake = env => env.DEV_LINKS === '1' && LOCAL_SITE.test(env.SITE_URL || '') && /^http:\/\/127\.0\.0\.1:\d+$/.test(env.WEB_FAKE || '') ? env.WEB_FAKE : null;
const webTarget = (env, u) => { const f = webFake(env); return f ? `${f}/__host/${u.hostname}${u.pathname}${u.search}` : u.toString(); };

function ipv4Bad(ip) {
  const p = String(ip).split('.');
  if (p.length !== 4 || p.some(x => !/^\d{1,3}$/.test(x) || +x > 255)) return true;
  const [a, b, c] = p.map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2))
    || (a === 192 && b === 88 && c === 99) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
}
function ipv6Bad(ip) {
  let s = String(ip).toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const v4 = s.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) {   // a dotted IPv4 tail becomes two hex groups
    if (ipv4Bad(v4[2])) return true;
    const q = v4[2].split('.').map(Number);
    s = v4[1] + ((q[0] << 8) | q[1]).toString(16) + ':' + ((q[2] << 8) | q[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return true;
  const head = halves[0] ? halves[0].split(':') : [], tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && head.length !== 8) return true;
  if (head.length + tail.length > 8 || [...head, ...tail].some(g => !/^[0-9a-f]{1,4}$/.test(g))) return true;
  const g = [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail].map(x => parseInt(x, 16));
  const v4of = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  if (g.slice(0, 6).every(x => x === 0)) return true;                                        // ::, ::1, old IPv4-compatible
  if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff) return ipv4Bad(v4of(g[6], g[7]));  // ::ffff:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b) return ipv4Bad(v4of(g[6], g[7]));                     // NAT64
  if (g[0] === 0x2002) return ipv4Bad(v4of(g[1], g[2]));                                      // 6to4
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || g[0] >= 0xff00
    || (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) || (g[0] === 0x100 && !g[1] && !g[2] && !g[3]);
}
const LOCAL_NAME = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|arpa|test|invalid|example|onion)$/i;
// the link itself (before any lookup): https, port 443, no login, a real dotted name, not an IP address
function webUrlOk(u) {
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || h.endsWith('.') || h.startsWith('[') || /^[\d.]+$/.test(h) || /^0x/i.test(h) || LOCAL_NAME.test(h)) return false;
  return /^[a-z0-9.-]{1,253}$/.test(h);   // URL() already turned unicode names into xn--
}
// 'ok' | 'nohost' | 'private' | 'dnsfail'. One lookup per host per Fetch (cache = a Map made for that Fetch).
function hostPublic(env, host, cache) {
  if (!cache.has(host)) cache.set(host, (async () => {
    const base = webFake(env) ? `${webFake(env)}/dns-query` : DOH;
    const ask = async type => {
      const r = await fetch(`${base}?name=${encodeURIComponent(host)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(4000) });
      if (!r.ok) throw new Error('dns ' + r.status);
      const d = await r.json();
      if (d.Status !== 0 && d.Status !== 3) throw new Error('dns status ' + d.Status);
      return (Array.isArray(d.Answer) ? d.Answer : []).filter(x => x && (x.type === 1 || x.type === 28)).map(x => String(x.data));
    };
    const ips = (await Promise.all([ask('A'), ask('AAAA')])).flat();
    if (!ips.length) return 'nohost';
    return ips.some(ip => ip.includes(':') ? ipv6Bad(ip) : ipv4Bad(ip)) ? 'private' : 'ok';
  })().catch(e => { console.error('website fetch dns', host, e && e.message); return 'dnsfail'; }));
  return cache.get(host);
}
const NOT_PUBLIC = 'Use the app\'s public https:// link (no local or IP addresses).';
// GET an outside https link, following redirects by hand (every hop checked). Returns { r, url }; throws a plain message.
async function webGet(env, href, { accept, deadline, dns }) {
  let u;
  try { u = new URL(href); } catch { fail(400, 'That link doesn\'t look right.'); }
  for (let hop = 0; hop <= WEB_HOPS; hop++) {
    if (!webUrlOk(u)) fail(400, hop ? 'That site sent us on to a link we don\'t open (not https, or a local address).' : NOT_PUBLIC);
    const d = await hostPublic(env, u.hostname, dns);
    if (d === 'nohost') fail(400, `Can't find ${u.hostname}. Check the link.`);
    if (d === 'private') fail(400, hop ? 'That site sent us on to a local address. We don\'t open those.' : NOT_PUBLIC);
    if (d === 'dnsfail') fail(502, 'Couldn\'t look up that site just now. Try again.');
    const left = deadline - Date.now();
    if (left < 300) fail(504, 'That site took too long to answer. Fill in the form by hand.');
    let r;
    try { r = await fetch(webTarget(env, u), { redirect: 'manual', headers: { 'user-agent': WEB_UA, accept, 'accept-language': 'en-US,en;q=0.8' }, signal: AbortSignal.timeout(Math.min(8000, left)) }); }
    catch (e) { fail(504, (e && e.name === 'TimeoutError') ? 'That site took too long to answer. Fill in the form by hand.' : 'That site didn\'t answer. Check the link, or fill in the form by hand.'); }
    if (r.status >= 300 && r.status < 400 && r.status !== 304) {
      const loc = r.headers.get('location');
      try { await r.body?.cancel(); } catch { }
      if (!loc) fail(502, 'That site sent a broken redirect.');
      try { u = new URL(loc, u); } catch { fail(502, 'That site sent a broken redirect.'); }
      continue;
    }
    return { r, url: u };
  }
  fail(502, 'That site redirects too many times.');
}
// one picture for copyImages (same checks as the page; never throws)
const webImageGetter = dns => async (env, href, deadline) => {
  let got;
  try { got = await webGet(env, href, { accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8', deadline, dns }); } catch { return null; }
  const img = await imageFrom(got.r);
  // a web page has lots of small art (badges, team photos, banners): keep pictures at least 400 x 200, and not a thin strip
  if (!img) return null;
  const long = Math.max(img.w, img.h), short = Math.min(img.w, img.h);
  return long >= 400 && short >= 200 && long / short <= 4 ? img : null;
};
const cancelBody = async r => { try { await r.body?.cancel(); } catch { } };
function blockedMsg(r) {
  if (r.status === 404 || r.status === 410) return [404, 'That page wasn\'t found (404). Check the link.'];
  if ([401, 403, 429, 503].includes(r.status) || r.headers.get('cf-mitigated')) return [422, `That site blocked our fetch (HTTP ${r.status}). Fill in the form by hand.`];
  return [502, `That site answered with an error (HTTP ${r.status}). Try again, or fill in the form by hand.`];
}
async function readPage(env, href, dns) {
  const { r, url } = await webGet(env, href, { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', deadline: Date.now() + 12000, dns });
  if (!r.ok) { await cancelBody(r); const [st, msg] = blockedMsg(r); fail(st, msg); }
  const ct = (r.headers.get('content-type') || '').toLowerCase();
  if (ct && !/text\/html|application\/xhtml|text\/plain/.test(ct)) { await cancelBody(r); fail(400, 'That link is a file, not a web page. Paste the app\'s home page.'); }
  let bytes;
  try { bytes = await readHead(r, WEB_PAGE_MAX); } catch { fail(504, 'That site took too long to send the page. Fill in the form by hand.'); }
  const head = new TextDecoder().decode(bytes.subarray(0, 2048));
  const cs = (ct.match(/charset=["']?([\w-]{1,30})/) || head.match(/<meta[^<>]{0,200}charset=["']?([\w-]{1,30})/i) || [])[1];
  let html;
  try { html = new TextDecoder(cs || 'utf-8').decode(bytes); } catch { html = new TextDecoder('utf-8').decode(bytes); }
  return { html, url };
}

// ---- reading the page (plain string work, every pattern bounded: the page is a stranger's) ----
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»' };
const unent = s => String(s).replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n < 0x110000 && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
});
const flat1 = s => unent(String(s ?? '')).replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
function attrsOf(tag) {
  const out = {};
  for (const m of tag.slice(0, 4000).matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]{0,40})\s*=\s*(?:"([^"]{0,3000})"|'([^']{0,3000})'|([^\s"'<>]{1,3000}))/g)) {
    const k = m[1].toLowerCase();
    if (!(k in out)) out[k] = unent(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}
// every <tag ...> start tag (stops at the next < so a broken page can't make it scan far)
const tagsOf = (html, name, max = 400) => [...html.matchAll(new RegExp(`<${name}\\b[^<>]{0,3000}>`, 'gi'))].slice(0, max).map(m => ({ at: m.index, a: attrsOf(m[0]) }));
const BLOCK_RE = {};
const RAW_TEXT = ['script', 'style', 'noscript', 'template', 'svg'];
// drops <name>...</name> blocks (scripts, styles, nav, footer ...). Linear: each search goes forward from the last one.
function dropBlocks(s, names) {
  const open = new RegExp(`<(${names.join('|')})(?=[\\s/>])`, 'gi');
  let out = '', i = 0, m;
  while ((m = open.exec(s))) {
    out += s.slice(i, m.index);
    const n = m[1].toLowerCase();
    const close = BLOCK_RE[n] || (BLOCK_RE[n] = new RegExp(`</${n}\\s*>`, 'gi'));
    close.lastIndex = open.lastIndex;
    const c = close.exec(s);
    if (!c) {   // never closed: a script/style runs to the end (drop the rest); a nav/footer etc. drops only its open tag
      if (RAW_TEXT.includes(n)) { i = s.length; break; }
      const gt = s.indexOf('>', open.lastIndex);
      i = gt >= 0 && gt - open.lastIndex < 3000 ? gt + 1 : open.lastIndex;
      continue;
    }
    i = open.lastIndex = c.index + c[0].length;
  }
  return out + s.slice(i);
}
function dropComments(s) {
  let out = '', i = 0;
  for (;;) {
    const a = s.indexOf('<!--', i);
    if (a < 0) break;
    out += s.slice(i, a);
    const b = s.indexOf('-->', a + 4);
    if (b < 0) { i = s.length; break; }
    i = b + 3;
  }
  return out + s.slice(i);
}
const textOf = frag => flat1(frag.replace(/<br\s*\/?>/gi, ' ').replace(/<\/?(?:a|b|i|em|strong|span|code|small|mark|u|sup|sub)\b[^<>]{0,1000}>/gi, '').replace(/<[^<>]{0,1000}>/g, ' ')).replace(/\s+([.,;:!?])(?=\s|$)/g, '$1');
// cut to `max` at the end of a sentence if one fits, else at a word, with …
function trimTo(s, max) {
  s = flat1(s);
  if (s.length <= max) return s;
  let end = -1;
  for (const m of s.matchAll(/[.!?](?=\s|$)/g)) { if (m.index + 1 > max) break; end = m.index + 1; }
  if (end >= Math.min(40, max / 2)) return s.slice(0, end);
  const sp = s.lastIndexOf(' ', max - 1);
  return s.slice(0, sp > max / 2 ? sp : max - 1).replace(/[\s,;:–—-]+$/, '') + '…';
}
// menu text run together ("SaleSave up to 77%DJ and ...producers.Shop"): not a sentence anyone wrote
// (a sentence end with no space after it, or "77%DJ"; plain CamelCase like iPhone or SoundCloud is fine)
const glued = v => /[a-z]{2}[.!?][A-Z][a-z]|\d%[A-Z]/.test(flat1(v));
const NAME_JUNK = /^(home|home ?page|welcome|official (web ?)?site|official|index|main|start|landing|download|downloads|the app|app|apps|get started|features|overview)$/i;
// "CrateScrape - Find music fast | Home" -> "CrateScrape". Prefers the part that matches the site's name (cratescrape.com).
function cleanName(raw, host = '', avoid = '') {
  const s = flat1(raw).replace(/[™®©]/g, '').replace(/^welcome to\s+/i, '').replace(/^home\s*[-|:–—·]\s*/i, '');
  const squash = x => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const parts = s.split(/\s+[-–—|·•»:]\s+|\s*\|\s*|:\s+/).map(x => x.trim()).filter(x => x && !NAME_JUNK.test(x) && !(avoid && squash(x) === squash(avoid)));
  if (!parts.length) return '';
  const label = avoid ? '' : host.toLowerCase().replace(/^www\./, '').split('.')[0].replace(/[^a-z0-9]/g, '');
  const pick = (label.length >= 3 && parts.find(x => squash(x) === label || (squash(x).includes(label) && x.length <= 40))) || parts[0];
  if (pick.length <= 40) return pick;
  const sp = pick.lastIndexOf(' ', 40);
  return pick.slice(0, sp > 15 ? sp : 40).trim();
}
const PARA_JUNK = /cookie|©|copyright|all rights reserved|privacy policy|terms of (service|use)|subscribe|newsletter|sign up for|enable javascript|javascript is (disabled|required)|your browser|unsubscribe|captcha/i;
// the first real paragraphs, as plain text (a list of short lines is used when there are few paragraphs)
function aboutFrom(body, skip) {
  const paras = [], seen = new Set(skip.filter(Boolean).map(x => x.toLowerCase().slice(0, 80)));
  const ends = /<\/p\s*>|<p\b|<\/div\s*>|<div\b|<h[1-6]\b|<\/section|<\/li|<ul\b|<ol\b/i;
  for (const m of [...body.matchAll(/<p\b[^<>]{0,500}>/gi)].slice(0, 120)) {
    const from = m.index + m[0].length, slice = body.slice(from, from + 4000);
    const e = slice.search(ends);
    const t = textOf(e >= 0 ? slice.slice(0, e) : slice);
    if (t.length < 50 || t.split(' ').length < 8 || PARA_JUNK.test(t)) continue;
    const k = t.toLowerCase().slice(0, 80);
    if (seen.has(k)) continue;
    seen.add(k); paras.push(t);
    if (paras.join('\n\n').length > 1000 || paras.length >= 6) break;
  }
  let text = paras.join('\n\n');
  if (text.length < 300) {
    const items = [];
    for (const m of [...body.matchAll(/<li\b[^<>]{0,500}>/gi)].slice(0, 200)) {
      const from = m.index + m[0].length, slice = body.slice(from, from + 1000);
      const e = slice.search(/<\/li\s*>|<li\b|<\/ul|<\/ol/i);
      const t = textOf(e >= 0 ? slice.slice(0, e) : slice);
      if (t.length >= 20 && t.length <= 200 && t.split(' ').length >= 4 && !PARA_JUNK.test(t) && !items.includes(t)) items.push(t);
      if (items.length >= 8) break;
    }
    if (items.length >= 3) text = [text, items.map(x => '- ' + x).join('\n')].filter(Boolean).join('\n\n');
  }
  if (text.length > 1500) { const cut = text.lastIndexOf('\n\n', 1500); text = cut > 400 ? text.slice(0, cut) : trimTo(text, 1500); }
  return text.trim();
}
const TRACKER = /(^|\.)(facebook\.(com|net)|google-analytics\.com|googletagmanager\.com|doubleclick\.net|bing\.com|hotjar\.com|scorecardresearch\.com|quantserve\.com|t\.co|linkedin\.com|pinterest\.com|ads-twitter\.com|analytics\.[a-z.]+|pixel\.[a-z.]+|stats\.[a-z.]+)$/i;
const PIC_JUNK = /(?<![a-z])(pixel|tracking|tracker|beacon|spacer|blank\.gif|1x1|sprites?|spinner|loader|placeholder|flags?|payments?|paypal|visa|mastercard|partners?|sponsors?|twitter|facebook|instagram|youtube|tiktok|linkedin|discord|github-mark|app-?store-badge|google-play-badge|download-on|get-it-on|qr-?code|gravatar|testimonials?|headshots?|authors?|avatars?)(?![a-z])/i;
// picture candidates, best first: og:image / twitter:image / page data, then big pictures in the page body
function pagePictures(meta, ldShots, imgs, base) {
  const out = [], seen = new Set();
  const add = (raw, from) => {
    if (!raw || out.length >= IMG_TRIES) return;
    let u;
    try { u = new URL(String(raw).trim(), base); } catch { return; }
    if (u.protocol === 'http:') u.protocol = 'https:';
    if (u.protocol !== 'https:' || TRACKER.test(u.hostname) || /\.svgz?$|\.ico$/i.test(u.pathname)) return;
    const name = fileName(u.toString());
    if (from === 'page' && (JUNK_NAME.test(name) || PIC_JUNK.test(u.pathname) || (SMALL_NAME.test(name) && !/screen|shot/i.test(name)))) return;
    u.hash = '';
    if (seen.has(u.toString())) return;
    seen.add(u.toString()); out.push({ url: u.toString(), from });
  };
  for (const k of ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src', 'image']) for (const v of meta[k] || []) add(v, 'social');
  for (const v of ldShots) add(v, 'social');
  for (const { a } of imgs) {
    const look = `${a.class || ''} ${a.alt || ''} ${a.id || ''}`;
    if (/\blogo\b|\bicon\b|avatar|emoji|badge/i.test(look)) continue;
    const w = parseInt(a.width, 10), h = parseInt(a.height, 10);
    if ((w && w < 200) || (h && h < 100)) continue;
    let src = a['data-src'] || a['data-lazy-src'] || a['data-original'] || a.src;
    const set = a['data-srcset'] || a.srcset;
    if (set) {   // the widest one in srcset
      let best = 0;
      for (const part of set.split(/,\s+/).slice(0, 20)) {
        const [u, d] = part.trim().split(/\s+/);
        const n = d && /^\d+w$/.test(d) ? parseInt(d, 10) : d && /^[\d.]+x$/.test(d) ? parseFloat(d) * 1000 : 1;
        if (u && n >= best) { best = n; src = u; }
      }
    }
    if (src && !/^data:/i.test(src)) add(src, 'page');
  }
  return out;
}
// JSON-LD blocks: the app's facts when the page has them (SoftwareApplication and friends)
function ldApps(html) {
  const out = [];
  for (const m of [...html.matchAll(/<script\b[^<>]{0,300}application\/ld\+json[^<>]{0,300}>/gi)].slice(0, 8)) {
    const from = m.index + m[0].length, end = html.indexOf('</script', from);
    if (end < 0 || end - from > 200000) continue;
    let d; try { d = JSON.parse(html.slice(from, end)); } catch { continue; }
    const walk = (x, depth) => {
      if (!x || typeof x !== 'object' || depth > 4 || out.length > 10) return;
      if (Array.isArray(x)) { x.slice(0, 30).forEach(y => walk(y, depth + 1)); return; }
      const t = [].concat(x['@type'] || []).join(' ');
      if (/SoftwareApplication|MobileApplication|WebApplication|VideoGame|Product/i.test(t)) out.push(x);
      if (x['@graph']) walk(x['@graph'], depth + 1);
    };
    walk(d, 0);
  }
  return out;
}
const ldStr = v => typeof v === 'string' ? v : v && typeof v === 'object' && !Array.isArray(v) ? (v.url || v.contentUrl || v.name || '') : '';
const ldList = v => (Array.isArray(v) ? v : v ? [v] : []).map(ldStr).filter(x => typeof x === 'string' && x);

// ---- guesses: Runs on + Free / Paid. Shown as "guessed from the page"; the person checks them. ----
function guessFrom(text, hrefs, ld) {
  const t = ` ${text.toLowerCase().replace(/mac app store/g, 'macappstore')} `;
  const links = hrefs.join(' ').toLowerCase();
  const os = ld.map(x => ldList(x.operatingSystem).join(' ')).join(' ').toLowerCase();
  const plat = [], why = [], also = [];
  const P = (name, hit, reason) => { if (hit && !plat.includes(name)) { plat.push(name); why.push(`${name}: ${reason}`); } };
  const macText = t.match(/\bmac ?os\b|\bos ?x\b|\bfor (the )?mac\b|\bmac app\b|\bmac version\b|apple silicon|\bon (your )?mac\b|macappstore|\bmac\s*(?:&|and|\/|,|\+)\s*(?:pc|windows)\b|\b(?:pc|windows)\s*(?:&|and|\/|,|\+)\s*mac\b/);
  P('Mac', /\bmac(?:os)?\b|\bos ?x\b/.test(os) || macText || /\.dmg\b|\.pkg\b|mt=12/.test(links), /\bmac(?:os)?\b|\bos ?x\b/.test(os) ? 'the page\'s app data' : macText ? `says "${macText[0].trim()}"` : 'a Mac download link');
  const winText = t.match(/\bwindows (?:10|11|7|8|pc|app|version|download)\b|\bfor windows\b|\bwindows\s*(?:&|and|\/|,|\+)\s*mac|mac\s*(?:&|and|\/|,|\+)\s*(?:windows|pc)\b|\b(?:mac ?os|os ?x)\s*(?:&|and|\/|,|\+)\s*windows\b|\bmicrosoft store\b/);
  P('Windows', /windows/.test(os) || winText || /\.exe\b|\.msi\b|apps\.microsoft\.com|ms-windows-store/.test(links), /windows/.test(os) ? 'the page\'s app data' : winText ? `says "${winText[0].trim()}"` : 'a Windows download link');
  const linText = t.match(/\blinux\b|\bubuntu\b|\bdebian\b|\bappimage\b|\bflathub\b|\bsnapcraft\b/);
  P('Linux', /linux|ubuntu/.test(os) || linText || /\.appimage\b|\.deb\b|\.rpm\b|flathub\.org|snapcraft\.io/.test(links), /linux/.test(os) ? 'the page\'s app data' : linText ? `says "${linText[0]}"` : 'a Linux download link');
  const iosText = t.match(/\bios\b|\biphone\b|\bipad\b|download on the app store/);
  const iosLink = /apps\.apple\.com\/(?:[a-z]{2}\/)?app\/[^\s]*id\d+/.test(links) && !/mt=12/.test(links);
  P('iOS', /\bios\b|iphone|ipad/.test(os) || iosText || iosLink, /\bios|iphone|ipad/.test(os) ? 'the page\'s app data' : iosText ? `says "${iosText[0]}"` : 'an App Store link');
  const webText = t.match(/\bweb app\b|\bin (?:your|the|any) browser\b|\bbrowser[- ]based\b|\bno (?:download|install(?:ation)?) (?:needed|required)\b|\bruns (?:right )?in (?:your|the) browser\b|\bonline tool\b/);
  P('Web', /\bweb\b|browser/.test(os) || webText, webText ? `says "${webText[0]}"` : 'the page\'s app data');
  const androidText = t.match(/\bandroid\b/);
  const androidLink = /play\.google\.com\/store\/apps/.test(links);
  P('Android', /android/.test(os) || androidText || androidLink, /android/.test(os) ? 'the page\'s app data' : androidText ? `says "${androidText[0]}"` : 'a Google Play link');
  
  const price = [], pwhy = [];
  const Q = (name, hit, reason) => { if (hit && !price.includes(name)) { price.push(name); pwhy.push(`${name}: ${reason}`); } };
  const offers = ld.flatMap(x => [].concat(x.offers || [])).filter(o => o && typeof o === 'object').slice(0, 10);
  const prices = offers.map(o => parseFloat(o.price ?? o.lowPrice)).filter(n => !Number.isNaN(n));
  const freeText = t.match(/\bfree (?:download|app|to use|forever|version|plan|tier|and open[- ]source)\b|\b100% free\b|\bit'?s free\b|\bis (?:completely |totally )?free\b|\bfor free\b|\bfree!/);
  Q('Free', prices.includes(0) || freeText, prices.includes(0) ? 'price 0 in the page\'s app data' : `says "${freeText && freeText[0]}"`);
  const money = t.match(/[$€£]\s?(?!0(?:[.,]00)?(?!\d))\d{1,4}(?:[.,]\d{2})?(?!\d)|\b(?!0(?:[.,]00)?\s)\d{1,4}(?:[.,]\d{2})?\s?(?:usd|eur|gbp)\b/);
  const buyText = t.match(/\bbuy now\b|\bbuy (?:it|a licen[cs]e|the app|pro)\b|\bpurchase\b|\bper (?:month|year)\b|\/(?:mo|month|yr|year)\b|\bsubscription\b|\bfree trial\b|\blicen[cs]e key\b|\bone-time (?:payment|purchase)\b/);
  const store = links.match(/gumroad\.com|lemonsqueezy\.com|paddle\.com|fastspring\.com|payhip\.com|sellfy\.com|buy\.stripe\.com|checkout\.stripe\.com|paypal\.com\/(?:cgi-bin|checkoutnow)/);
  Q('Paid', prices.some(n => n > 0) || money || buyText || store,
    prices.some(n => n > 0) ? `price ${prices.find(n => n > 0)} in the page's app data` : money ? `shows ${money[0].trim()}` : store ? `a ${store[0].split('.')[0].replace(/^\w/, c => c.toUpperCase())} link` : `says "${buyText && buyText[0]}"`);
  const repoLink = links.match(/https:\/\/(?:github\.com|gitlab\.com|codeberg\.org)\/[a-z0-9_.-]+\/[a-z0-9_.-]+/);
  const osText = /\bopen[- ]source\b/.test(t);
  Q('Open source', osText, repoLink ? `says open source, links ${repoLink[0].replace('https://', '')}` : 'says open source');
  return { platforms: plat, pricing: price, hints: [...why, ...pwhy], also };
}

// ---- App Store (apps.apple.com): Apple's lookup API has the name, description, screenshots, price and platform ----
const APPSTORE = /^\/(?:([a-z]{2})\/)?app\/(?:[^/]{0,200}\/)?id(\d{3,12})\/?$/i;
async function appStoreInfo(env, u, dns, store) {
  const m = u.pathname.match(APPSTORE), cc = (m[1] || 'us').toLowerCase(), id = m[2];
  const { r } = await webGet(env, `https://itunes.apple.com/lookup?id=${id}&country=${cc}`, { accept: 'application/json', deadline: Date.now() + 10000, dns });
  if (!r.ok) { await cancelBody(r); fail(502, 'The App Store didn\'t answer. Try again in a bit.'); }
  let d;
  try { d = JSON.parse(new TextDecoder().decode(await readCapped(r, 2 * 1024 * 1024) || new Uint8Array())); } catch { fail(502, 'The App Store sent something we can\'t read.'); }
  const a = d && Array.isArray(d.results) && d.results.find(x => x && /software/.test(x.kind || x.wrapperType || ''));
  if (!a) fail(404, 'Can\'t find that app on the App Store. Check the link.');
  const full = flat1(a.trackName || '');
  const split = full.split(/\s+[-–—:|]\s+|:\s+/);
  const name = cleanName(split[0] || full);
  let subtitle = split.length > 1 ? split.slice(1).join(' - ') : '';
  // Apple's subtitle is only on the page (best effort, short wait; the lookup facts are enough without it)
  try {
    const pg = await webGet(env, `https://apps.apple.com/${cc}/app/id${id}`, { accept: 'text/html', deadline: Date.now() + 5000, dns });
    if (pg.r.ok) {
      const html = new TextDecoder().decode(await readHead(pg.r, 512 * 1024));
      const bid = String(a.bundleId || '').replace(/[^A-Za-z0-9.-]/g, '');
      const sm = html.match(/product-header__subtitle[^<>]{0,200}>\s*([^<>]{2,150}?)\s*</i)
        || (bid ? html.match(new RegExp(`"bundleId":"${bid.replace(/\./g, '\\.')}"[^{}]{0,400}?"subtitle":"([^"\\\\]{2,150})"`)) : null);
      if (sm) subtitle = flat1(sm[1]);
    } else await cancelBody(pg.r);
  } catch { }
  const desc = String(a.description || '').replace(/\r/g, '').slice(0, 20000);
  const firstPara = flat1(desc.split(/\n\s*\n/)[0] || '');
  let about = desc.split(/\n\s*\n/).map(x => x.split('\n').map(l => flat1(l)).filter(Boolean).join('\n')).filter(Boolean).join('\n\n');
  if (about.length > 1500) { const cut = about.lastIndexOf('\n\n', 1500); about = cut > 400 ? about.slice(0, cut) : trimTo(about, 1500); }
  const mac = /mac/.test(a.kind || '');
  const priceN = Number(a.price);
  // Apple's lookup gives small thumbnails (320x480); the same picture at full width is the last path part swapped
  const big = x => x.replace(/^(https:\/\/is\d-ssl\.mzstatic\.com\/image\/thumb\/.+)\/\d{2,4}x\d{0,4}[a-z]{0,4}\.(?:jpg|png|webp)$/, '$1/1290x0w.jpg');
  const shots = [...(a.screenshotUrls || []), ...(a.ipadScreenshotUrls || [])].filter(x => typeof x === 'string').slice(0, IMG_TRIES).map(x => ({ url: big(x), from: 'appstore' }));
  let shotMeta = [], picErr = false;
  if (store) { try { shotMeta = await copyImages(env, shots, store, MAX_SHOTS, webImageGetter(dns)); } catch (e) { picErr = true; console.error('appstore pictures', e && e.message); } }
  let website = `https://apps.apple.com/${cc}/app/id${id}`;
  try { const t = new URL(String(a.trackViewUrl || '')); if (t.protocol === 'https:' && t.hostname === 'apps.apple.com' && APPSTORE.test(t.pathname)) website = `https://apps.apple.com${t.pathname}${mac ? '?mt=12' : ''}`; } catch { }
  return {
    kind: 'appstore', url: website, website,
    name, name_from: 'App Store name',
    tagline: trimTo(subtitle || firstPara, 120), tagline_from: subtitle ? 'App Store subtitle' : 'App Store description',
    about: about === trimTo(subtitle || firstPara, 120) ? '' : about, about_from: 'App Store description',
    builder_name: clean(a.artistName || a.sellerName, 60) || null,
    platforms: mac ? ['Mac'] : ['iOS'],
    pricing: Number.isNaN(priceN) ? [] : priceN > 0 ? ['Paid'] : ['Free'],
    hints: [`${mac ? 'Mac' : 'iOS'}: ${mac ? 'Mac App Store' : 'App Store'} app`, ...(Number.isNaN(priceN) ? [] : [priceN > 0 ? `Paid: ${clean(a.formattedPrice, 20) || priceN} on the App Store` : 'Free: App Store; may sell in-app extras'])],
    also: [], note: null,
    shots: shotMeta.map(x => x.url), shot_meta: shotMeta,
    ...(picErr ? { pictures_error: 'Couldn\'t copy the App Store screenshots just now. Try Fetch again, or add your own.' } : {}),
  };
}

async function websiteInfo(env, input, { store = null } = {}) {
  let s = clean(input, 500);
  if (!s) fail(400, 'Paste a website link first.');
  if (!/^[a-z][a-z0-9+.-]{0,20}:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { fail(400, 'That link doesn\'t look right.'); }
  if (u.protocol === 'http:') u.protocol = 'https:';   // we only read https
  u.hash = '';
  const gm = u.hostname.toLowerCase().replace(/^www\./, '') === 'github.com' && u.pathname.match(/^\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})(?:\/|$)/);
  if (gm && !/^(sponsors|orgs|topics|features|apps|marketplace|settings|login)$/i.test(gm[1])) return { github: `https://github.com/${gm[1]}/${gm[2].replace(/\.git$/, '')}` };
  const dns = new Map();
  if (u.hostname.toLowerCase() === 'apps.apple.com' && APPSTORE.test(u.pathname)) return appStoreInfo(env, u, dns, store);
  const { html: raw, url } = await readPage(env, u.toString(), dns);
  const html = dropComments(raw);
  const headEnd = html.search(/<\/head\s*>|<body\b/i);
  const headHtml = headEnd > 0 ? html.slice(0, headEnd) : html.slice(0, 200000);
  const meta = {};
  for (const { a } of tagsOf(headHtml, 'meta', 400)) {
    const k = (a.property || a.name || a.itemprop || '').toLowerCase().trim();
    if (k && a.content != null) (meta[k] = meta[k] || []).push(a.content);
  }
  const m1 = k => flat1((meta[k] || [])[0] || '');
  let base = url;
  const bt = tagsOf(headHtml, 'base', 1)[0];
  if (bt && bt.a.href) { try { const b = new URL(bt.a.href, url); if (b.protocol === 'https:') base = b; } catch { } }
  const links = tagsOf(headHtml, 'link', 200);
  for (const { a } of links) if (/\bimage_src\b/i.test(a.rel || '') && a.href) (meta.image = meta.image || []).push(a.href);
  const canonTag = links.find(t => /(^|\s)canonical(\s|$)/i.test(t.a.rel || '') && t.a.href);
  const titleM = headHtml.match(/<title\b[^<>]{0,300}>([^<]{0,500})<\/title/i);
  const title = titleM ? flat1(titleM[1]) : '';
  const ld = ldApps(html);
  const bodyStart = html.search(/<body\b/i);
  const rawBody = bodyStart >= 0 ? html.slice(bodyStart) : html;
  const body = dropBlocks(rawBody, ['script', 'style', 'noscript', 'template', 'svg', 'nav', 'footer', 'iframe', 'select', 'button']);
  const imgBody = dropBlocks(rawBody, ['script', 'style', 'template', 'svg', 'nav', 'footer']);   // keeps <noscript>: lazy-load pages put the real <img> there
  const visible = textOf(body.slice(0, 600000)).slice(0, 200000);
  const hrefs = tagsOf(html, 'a', 600).map(t => t.a.href || '').filter(h => /^https?:|^\//i.test(h)).map(h => { try { return new URL(h, base).toString(); } catch { return ''; } });
  const host = url.hostname;

  // name: the page's site name, else its app data, else its title (cleaned of " - Home" and taglines)
  let name = '', nameFrom = '';
  for (const [v, from] of [[m1('og:site_name'), 'site name'], [m1('application-name'), 'app name tag'], [ld[0] && ldStr(ld[0].name), 'page app data'], [m1('og:title'), 'page title'], [title, 'page title'], [m1('twitter:title'), 'page title']]) {
    const c = v ? cleanName(v, host) : '';
    if (c) { name = c; nameFrom = from; break; }
  }
  // a product page deep in a company site (/products/traktor-pro-4): the page title names the app, og:site_name the company
  if (nameFrom === 'site name' && url.pathname.replace(/\/(?:[a-z]{2}(?:-[a-z]{2})?|index\.html?)?\/?$/i, '') !== '') {
    const t = cleanName(m1('og:title') || title, host, name);
    if (t) { name = t; nameFrom = 'page title'; }
  }
  if (!name) { name = cleanName(host.replace(/^www\./, '').split('.')[0], host); nameFrom = 'site address'; name = name.charAt(0).toUpperCase() + name.slice(1); }
  // one line: og:description > meta description > twitter > app data
  let desc = '', descFrom = '';
  for (const [v, from] of [[m1('og:description'), 'page description'], [m1('description'), 'page description'], [m1('twitter:description'), 'page description'], [ld[0] && ldStr(ld[0].description), 'page app data']]) {
    if (v && v.length >= 10 && !glued(v)) { desc = flat1(v); descFrom = from; break; }
  }
  let about = aboutFrom(body, [desc]), aboutFrom_ = about ? 'page text' : '';
  const readText = !!about;   // we found real paragraphs (so it's not a JavaScript-only page)
  if (!desc) {   // every description was glued together (menu text): the first real paragraph is a better one line
    const first = about.split('\n')[0];
    const gl = m1('og:description') || m1('description');
    if (first && first.length >= 30 && !first.startsWith('- ')) { desc = first; descFrom = 'page text'; about = about.slice(first.length).trim(); }
    else if (gl) { desc = gl; descFrom = 'page description'; }
  }
  if (!about && desc.length > 120) { about = trimTo(desc, 1500); aboutFrom_ = 'page description'; }
  let tagline = desc ? trimTo(desc, 120) : '';
  if (!tagline && about) { tagline = trimTo(about.split('\n')[0].replace(/^- /, ''), 120); descFrom = 'page text'; }
  if (about && about === tagline) { about = ''; aboutFrom_ = ''; }
  else if (about && descFrom === 'page text' && about.startsWith(tagline)) about = about.slice(tagline.length).trim();

  // the page's own address: its canonical link when it's on the same site, else where we ended up
  let website = url.toString();
  const canonRaw = (canonTag && canonTag.a.href) || m1('og:url');
  if (canonRaw) {
    try {
      const c = new URL(canonRaw, url);
      const bare = h => h.toLowerCase().replace(/^www\./, '');
      if (c.protocol === 'https:' && bare(c.hostname) === bare(url.hostname) && webUrlOk(c)) { c.hash = ''; website = c.toString(); }
    } catch { }
  }
  try { website = httpUrl(website); } catch { website = url.toString(); }

  const ldShots = ld.flatMap(x => [...ldList(x.screenshot), ...ldList(x.image)]).slice(0, 8);
  const cands = pagePictures(meta, ldShots, tagsOf(imgBody, 'img', 300), base);
  let shotMeta = [], picErr = false;
  if (store && cands.length) {
    try { shotMeta = await copyImages(env, cands, store, MAX_SHOTS, webImageGetter(dns)); }
    catch (e) { picErr = true; console.error('website pictures', host, e && e.message); }
    if (!picErr && !shotMeta.length && cands.some(c => c.from === 'social')) picErr = true;   // the page names pictures, none came back (blocked downloads?)
  }
  const g = guessFrom(`${title} ${m1('og:title')} ${desc} ${visible}`, hrefs, ld);
  const author = m1('author') || (ld[0] && ld[0].author && ldStr(ld[0].author)) || '';
  const jsOnly = visible.length < 200 && !readText;
  return {
    kind: 'site', url: url.toString(), website,
    name, name_from: nameFrom,
    tagline, tagline_from: tagline ? descFrom : '',
    about, about_from: aboutFrom_,
    builder_name: clean(flat1(author), 60) || null,
    platforms: g.platforms, pricing: g.pricing, hints: g.hints, also: g.also,
    note: jsOnly ? 'This site builds its page with JavaScript, so we could only read the basics. Fill in the rest by hand.' : null,
    shots: shotMeta.map(x => x.url), shot_meta: shotMeta,
    ...(picErr ? { pictures_error: 'Couldn\'t copy the pictures just now. Try Fetch again, or add your own.' } : {}),
  };
}
// a website app already on DJ AppShare with this link (same test as Post uses)
async function sameSiteApp(env, website) {
  const norm = u => { const x = u.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, ''); const as = x.match(/^apps\.apple\.com\/.*\bid(\d{3,12})\b/); return as ? 'apps.apple.com/id' + as[1] : x; };
  const { results: same } = await env.DB.prepare("SELECT slug, website_url FROM apps WHERE source = 'website' AND website_url LIKE ?").bind('%' + norm(website).split('/')[0] + '%').all();
  const dupe = same.find(r => r.website_url && norm(r.website_url) === norm(website));
  return dupe ? dupe.slug : null;
}
async function websiteFetch(req, env, user) {
  needUser(user);
  const b = await body(req);
  await rateLimit(env, 'web:' + user.id, 20, 3600, 'Too many fetches. Try again in a bit.');
  await rateLimit(env, 'webip:' + ipOf(req), 40, 3600, 'Too many fetches from here. Try again in a bit.');
  const info = await websiteInfo(env, b.url, { store: r2Store(env, user) });
  if (info.website) info.already = await sameSiteApp(env, info.website);
  return json(info);
}

// ---------- profiles (Danny 12/18): every signed-in user can set a photo, a heading, a short bio,
// one Facebook OR Instagram link and a website. Shown on their person page and in the Built by box of apps
// they claimed; the boards and People use the photo. No followers, nothing social.
// The photo is cropped to a square in the browser and sent as a JPEG; the server checks it is a real square
// JPEG (64-512 px), strips every metadata block (EXIF, GPS, comments), and stores it in R2 as /img/<random>.jpg.
const PROFILE_HEADING = 60, PROFILE_BIO = 280, PHOTO_MAX_BYTES = 300 * 1024;
const photoOf = r => r && typeof r.photo === 'string' && /^\/img\/[a-z0-9-]{1,64}\.jpg$/.test(r.photo) ? r.photo : null;
// Auto photos (Danny 12/19), in this order: their own upload > Google photo > GitHub avatar > Gravatar > initials (null).
// A moderator's photo lock (users.photo_locked) also hides the auto photos: initials only until a moderator allows photos.
// The user can turn their auto photos off themselves (users.no_auto_photo, migrate-013, Danny 12/19): initials instead,
// everywhere a photo shows (boards, People, person page, Built by, share tags). Their own upload still shows.
const autoOff = r => !!(r && (r.photo_locked || r.no_auto_photo));
const gravatarOf = r => r && typeof r.gravatar === 'string' && /^\/img\/gv[a-f0-9]{24}\.(jpg|png|gif|webp)$/.test(r.gravatar) ? r.gravatar : null;
function autoPic(r) {
  if (!r || autoOff(r)) return null;
  const g = googlePicUrl(r.google_pic);
  if (g) return { url: g, from: 'Google' };
  const gh = avatarOf(r.avatar_url);
  if (gh) return { url: gh, from: 'GitHub' };
  const gv = gravatarOf(r);
  return gv ? { url: gv, from: 'Gravatar' } : null;
}
const picOf = r => photoOf(r) || (autoPic(r) || {}).url || null;
// every query that feeds picOf / nameOf / personUrl selects these (u = the users table)
const WHO_COLS = 'u.id, u.name, u.username, u.github_login, u.avatar_url, u.photo, u.photo_locked, u.no_auto_photo, u.google_pic, u.gravatar';
// one line, no control characters, spaces collapsed
const oneLine = (v, max) => clean(String(v ?? '').replace(/\s+/g, ' '), max);
// plain text: keep single line breaks, at most one blank line in a row
const plainText = (v, max) => clean(String(v ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n'), max);
function socialUrl(v) {
  const u = httpUrl(v);
  if (!u) return null;
  const x = new URL(u);
  const h = x.hostname.toLowerCase().replace(/^(www|m)\./, '');
  if (x.protocol !== 'https:' && x.protocol !== 'http:') fail(400, 'Use a facebook.com or instagram.com link.');
  if ((h !== 'facebook.com' && h !== 'instagram.com') || !/^\/[A-Za-z0-9_.\-/]{1,80}$/.test(x.pathname) || x.pathname === '/') fail(400, 'Use a link to your facebook.com or instagram.com page.');
  if (/^\/(profile\.php|share|sharer|groups|watch|p|reel|stories)(\/|$)/i.test(x.pathname)) fail(400, 'Use the link to your own page, like facebook.com/yourname or instagram.com/yourname.');
  return `https://www.${h}${x.pathname.replace(/\/+$/, '')}`;   // query strings (trackers) dropped
}
const socialKind = u => u && /instagram\.com\//.test(u) ? 'instagram' : u ? 'facebook' : null;
function siteUrl(v) {
  const raw = clean(v, 500);
  if (!raw) return null;
  if (/^http:\/\//i.test(raw)) fail(400, 'Your website link must start with https://');
  const u = httpUrl(raw);
  if (!u || new URL(u).protocol !== 'https:') fail(400, 'Your website link must start with https://');
  return u;
}
// public profile bits of a user row (only what they set)
function profileOf(r) {
  if (!r) return {};
  const o = {};
  if (r.heading) o.heading = r.heading;
  if (r.bio) o.bio = r.bio;
  if (r.social_url) o.social = { kind: socialKind(r.social_url), url: r.social_url };
  if (r.site_url) o.site = r.site_url;
  return o;
}
const myProfile = u => ({ photo: photoOf(u), auto_photo: autoPic(u), auto_off: !!u.no_auto_photo, auto_from: (autoPic({ ...u, no_auto_photo: 0 }) || {}).from || null, heading: u.heading || '', bio: u.bio || '', social_url: u.social_url || '', site_url: u.site_url || '' });

async function saveProfile(req, env, user) {
  needUser(user);
  const b = await body(req);
  await rateLimit(env, 'profile:' + user.id, 20, 3600, 'That\'s a lot of profile changes. Try again in a bit.');
  const heading = oneLine(b.heading, PROFILE_HEADING + 1), bio = plainText(b.bio, PROFILE_BIO + 1);
  if (heading.length > PROFILE_HEADING) fail(400, `Keep the heading to ${PROFILE_HEADING} characters.`);
  if (bio.length > PROFILE_BIO) fail(400, `Keep the description to ${PROFILE_BIO} characters.`);
  const social = socialUrl(b.social_url), site = siteUrl(b.site_url);
  // one box (Danny 12/19): username + real name ride along with the rest. Each is only touched when sent.
  const name = 'real_name' in b ? realName(b.real_name) : user.name;
  let username = user.username;
  const save = env.DB.prepare('UPDATE users SET heading = ?, bio = ?, social_url = ?, site_url = ?, name = ?, profile_at = ? WHERE id = ?')
    .bind(heading || null, bio || null, social, site, name || null, now(), user.id);
  if ('username' in b) {
    const want = clean(b.username, USERNAME_MAX + 1).replace(/^@/, '');
    if (!want) fail(400, 'Pick a username.');
    username = await changeUsername(env, user, want, [save]);   // one batch: name + profile land together or not at all
  } else await save.run();
  await dropPersonCache(env, user.id);
  const nu = { ...user, heading, bio, social_url: social, site_url: site, name, username };
  return json({ ok: true, profile: myProfile(nu), name: nameOf(nu), username, real_name: name || '' });
}

// Walk the whole JPEG: keep only what's needed to draw the picture. Drop APP1-APP15 (EXIF, XMP, GPS, ICC) and COM
// everywhere (also between scans), stop at the end-of-image marker and drop anything after it.
// Returns { bytes, w, h } or null if it isn't a JPEG we can read.
function cleanJpeg(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const out = [b.subarray(0, 2)]; let i = 2, w = 0, h = 0, done = false;
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }                          // fill byte
    if (m === 0xd9) { out.push(b.subarray(i, i + 2)); done = true; break; }   // end of image
    if (m >= 0xd0 && m <= 0xd7) { out.push(b.subarray(i, i + 2)); i += 2; continue; }
    if (i + 4 > b.length) return null;
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2 || i + 2 + len > b.length) return null;
    if ((m >= 0xc0 && m <= 0xcf) && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (len < 8) return null;
      h = (b[i + 5] << 8) | b[i + 6]; w = (b[i + 7] << 8) | b[i + 8];
    }
    const drop = (m >= 0xe1 && m <= 0xef) || m === 0xfe;
    if (!drop) out.push(b.subarray(i, i + 2 + len));
    i += 2 + len;
    if (m === 0xda) {                                           // start of scan: image data runs to the next real marker
      const s0 = i;
      while (i + 1 < b.length && !(b[i] === 0xff && b[i + 1] !== 0x00 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7))) i++;
      if (i + 1 >= b.length) return null;                       // no end marker
      out.push(b.subarray(s0, i));
    }
  }
  if (!done || !w || !h) return null;
  const total = out.reduce((n, x) => n + x.length, 0), bytes = new Uint8Array(total);
  let o = 0; for (const x of out) { bytes.set(x, o); o += x.length; }
  return { bytes, w, h };
}
// Photo rules (Danny 12/19): new photos show at once (no approval). Once a moderator clears someone's photo they
// can't upload another until a moderator allows it again (users.photo_locked, migrate-011). The cleared photo is
// moved to a private R2 key (cleared/<key>, never served) and the cron deletes it for good after 30 days.
const PHOTO_LOCKED = 'A moderator took down your photo, so you can\'t add a new one for now.';
const CLEARED_KEEP_DAYS = 30;
async function savePhoto(req, env, user) {
  needUser(user);
  if (user.photo_locked) fail(403, PHOTO_LOCKED);
  await rateLimit(env, 'photo:' + user.id, 10, DAY, 'That\'s enough new photos for today.');
  const len = Number(req.headers.get('content-length') || 0);
  if (!len) fail(411, 'Bad upload.');
  if (len > PHOTO_MAX_BYTES + 4096) fail(413, 'That photo is too big. Pick it again (we shrink it for you).');
  const form = await req.formData().catch(() => fail(400, 'Bad upload.'));
  const file = form.get('file');
  if (!file || typeof file === 'string') fail(400, 'No photo.');
  if (file.size > PHOTO_MAX_BYTES) fail(413, 'That photo is too big. Pick it again (we shrink it for you).');
  const j = cleanJpeg(new Uint8Array(await file.arrayBuffer()));
  if (!j) fail(415, 'That isn\'t a photo we can read. Try a JPG or PNG.');
  if (j.w !== j.h || j.w < 64 || j.w > 512) fail(400, 'Photos must be square, 64 to 512 pixels.');
  const key = `p${randomToken(12)}.jpg`, path = `/img/${key}`, oldPath = photoOf(user);
  await env.SHOTS.put(key, j.bytes, { httpMetadata: { contentType: 'image/jpeg' } });
  let swapped = false;
  try {
    // only swap if nobody changed the photo meanwhile (a second upload, a moderator clear)
    const r = await env.DB.batch([
      env.DB.prepare('UPDATE users SET photo = ?, profile_at = ? WHERE id = ? AND photo IS ? AND photo_locked = 0').bind(path, now(), user.id, user.photo ?? null),
      env.DB.prepare('INSERT INTO uploads (key, user_id, content_type, created_at) SELECT ?, ?, ?, ? WHERE changes() > 0').bind(key, user.id, 'image/jpeg', now()),
    ]);
    swapped = r[0].meta.changes > 0;
  } catch (e) { await env.SHOTS.delete(key).catch(() => { }); throw e; }
  if (!swapped) {
    await env.SHOTS.delete(key).catch(() => { });
    const locked = await env.DB.prepare('SELECT photo_locked FROM users WHERE id = ?').bind(user.id).first('photo_locked');
    fail(locked ? 403 : 409, locked ? PHOTO_LOCKED : 'Your photo changed in another window. Try again.');
  }
  await dropPhoto(env, oldPath, user.id);   // the old one
  await dropPersonCache(env, user.id);
  return json({ ok: true, photo: path }, 201);
}
async function removePhoto(env, user) {
  needUser(user);
  await rateLimit(env, 'photorm:' + user.id, 20, DAY, 'That\'s a lot of photo changes for today.');
  await env.DB.prepare('UPDATE users SET photo = NULL, profile_at = ? WHERE id = ? AND photo IS ?').bind(now(), user.id, user.photo ?? null).run();
  await dropPhoto(env, photoOf(user), user.id);
  await dropPersonCache(env, user.id);
  return json({ ok: true, photo: null });
}
// the user's own switch for auto photos (Google / GitHub / Gravatar): off = initials unless they upload one
async function setAutoPhoto(req, env, user) {
  needUser(user);
  const b = await body(req);
  if (typeof b.on !== 'boolean') fail(400, 'Send on: true or false.');
  await rateLimit(env, 'photorm:' + user.id, 20, DAY, 'That\'s a lot of photo changes for today.');
  const off = b.on ? 0 : 1;
  await env.DB.prepare('UPDATE users SET no_auto_photo = ?, profile_at = ? WHERE id = ?').bind(off, now(), user.id).run();
  await dropPersonCache(env, user.id);
  const u = { ...user, no_auto_photo: off };
  return json({ ok: true, auto_photo: autoPic(u), auto_off: !!off, auto_from: (autoPic({ ...u, no_auto_photo: 0 }) || {}).from || null });
}
async function dropPhoto(env, path, uid) {
  if (!path) return;
  const key = path.slice(5);
  try { await env.SHOTS.delete(key); } catch { return; }   // storage first: if this fails the uploads row stays, so the file is never lost track of
  await env.DB.prepare('DELETE FROM uploads WHERE key = ? AND user_id = ?').bind(key, uid).run();
}
// a moderator cleared it: off the site at once, kept privately for CLEARED_KEEP_DAYS (in case it's needed as proof),
// then the cron deletes it. The copy goes in first; the public file is deleted even if the copy fails.
async function keepClearedPhoto(env, path, uid) {
  if (!path) return;
  const key = path.slice(5), keep = `cleared/${key}`;
  try {
    const obj = await env.SHOTS.get(key);
    if (obj) {
      await env.DB.prepare('INSERT INTO uploads (key, user_id, content_type, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO NOTHING').bind(keep, uid, 'image/jpeg', now()).run();
      await env.SHOTS.put(keep, await obj.arrayBuffer(), { httpMetadata: { contentType: 'image/jpeg' } });
    }
  } catch (e) {
    console.error('keep cleared photo', key, e && e.message);
    await env.DB.prepare('DELETE FROM uploads WHERE key = ?').bind(keep).run().catch(() => { });   // no file, no row
  }
  await dropPhoto(env, path, uid);
}
async function sweepClearedPhotos(env) {
  let gone = 0, failed = 0;
  const cut = () => now() - CLEARED_KEEP_DAYS * DAY;
  for (let round = 0; round < 10; round++) {
    const { results } = await env.DB.prepare("SELECT key FROM uploads WHERE key GLOB 'cleared/*' AND created_at < ? ORDER BY created_at LIMIT 50").bind(cut()).all();
    if (!results.length) break;
    for (const { key } of results) {
      try {
        await env.SHOTS.delete(key);   // storage first, so a failure leaves the row and the next run tries again
        await env.DB.prepare('DELETE FROM uploads WHERE key = ?').bind(key).run();
        gone++;
      } catch (e) {
        failed++; console.error('sweep cleared', key, e && e.message);
        await env.DB.prepare('UPDATE uploads SET created_at = ? WHERE key = ?').bind(cut() + 3600, key).run().catch(() => { });
      }
    }
    if (results.length < 50) break;
  }
  if (gone || failed) console.log(`cleared photos: ${gone} deleted for good, ${failed} failed`);
}
// ---------- Gravatar (Danny 12/19) ----------
// For accounts with an email: ask Gravatar (d=404, so no fake default picture; r=g only) and, if there is one, COPY it
// into our storage as /img/gv<content hash>.<ext>. Pages never link Gravatar itself, so the email's hash never shows.
// Checked at sign-in (after the response) and re-checked by the daily cron every 30 days; a failed check retries next day.
const GRAVATAR_EVERY = 30 * DAY, GRAVATAR_MAX_BYTES = 1024 * 1024;
const gravatarBase = env => fakeBase(env, env.GRAVATAR_API) || 'https://gravatar.com';
async function checkGravatar(env, u) {
  if (!u || !u.email || !u.id) return;
  const t = now();
  const claim = await env.DB.prepare('UPDATE users SET gravatar_at = ? WHERE id = ? AND merged_into IS NULL AND (gravatar_at IS NULL OR gravatar_at < ?)').bind(t, u.id, t - GRAVATAR_EVERY).run();
  if (!claim.meta.changes) return;   // checked lately (or another sign-in is checking right now)
  const retry = () => env.DB.prepare('UPDATE users SET gravatar_at = ? WHERE id = ?').bind(t - GRAVATAR_EVERY + DAY, u.id).run().catch(() => { });
  try { await fetchGravatar(env, u, retry); }
  catch (e) { console.error('gravatar', u.id, e && e.message); await retry(); }   // any failure: try again tomorrow, not in 30 days
}
async function fetchGravatar(env, u, retry) {
  const hash = await sha256(String(u.email).trim().toLowerCase());
  let r;
  try { r = await fetch(`${gravatarBase(env)}/avatar/${hash}?s=256&d=404&r=g`, { redirect: 'follow', headers: { 'user-agent': GH_UA, accept: 'image/*' }, signal: AbortSignal.timeout(6000) }); }
  catch { return retry(); }
  const cur = await env.DB.prepare('SELECT gravatar FROM users WHERE id = ?').bind(u.id).first('gravatar');
  if (r.status === 404) { try { await r.body?.cancel(); } catch { } return setGravatar(env, u.id, cur, null); }
  if (!r.ok) { try { await r.body?.cancel(); } catch { } return retry(); }
  const bytes = await readCapped(r, GRAVATAR_MAX_BYTES).catch(() => null);
  const kind = bytes && sniff(bytes), dim = kind && imageSize(bytes, kind[1]);
  if (!dim || dim[0] < 32 || dim[1] < 32) return retry();
  const key = `gv${(await sha256(`${u.id}:${await sha256bytes(bytes)}`)).slice(0, 24)}.${kind[1]}`;   // per person, so one person's delete never hits another's file
  if (cur === `/img/${key}`) return;   // same picture as last time
  await env.SHOTS.put(key, bytes, { httpMetadata: { contentType: kind[0] } });   // file first, so the row never points at nothing
  await env.DB.prepare('INSERT INTO uploads (key, user_id, content_type, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO NOTHING').bind(key, u.id, kind[0], now()).run();
  await setGravatar(env, u.id, cur, `/img/${key}`);
}
async function setGravatar(env, uid, old, path) {
  if (old === path) return;
  await env.DB.prepare('UPDATE users SET gravatar = ? WHERE id = ?').bind(path, uid).run();
  if (old && gravatarOf({ gravatar: old })) await dropPhoto(env, old, uid);
  await dropPersonCache(env, uid);
}
async function sweepGravatars(env) {
  const { results } = await env.DB.prepare(`SELECT id, email FROM users WHERE email IS NOT NULL AND merged_into IS NULL AND banned_at IS NULL
      AND (gravatar_at IS NULL OR gravatar_at < ?) ORDER BY gravatar_at ASC NULLS FIRST LIMIT 10`).bind(now() - GRAVATAR_EVERY).all();
  for (const u of results) { try { await checkGravatar(env, u); } catch (e) { console.error('gravatar', u.id, e && e.message); } }
}

// the person page + API sit in the edge cache 5 min; a profile change shows at once on the person's own page
async function dropPersonCache(env, id) {
  if (!/^https:/.test(env.SITE_URL || '') || typeof caches === 'undefined') return;
  await caches.default.delete(new Request(new URL(`/api/people/${id}`, env.SITE_URL).href)).catch(() => { });
}

// ---------- apps ----------
// Status (Danny, 12/18): 'released' (default, no badge) or 'beta' (a big work in progress, orange BETA badge).
const STATUSES = ['released', 'beta'];
const appStatus = v => v === 'beta' ? 'beta' : 'released';
function appJson(a, extra = {}) {
  return {
    slug: a.slug, name: a.name, tagline: a.tagline, about: a.about, source: a.source,
    repo: a.repo, repo_url: a.repo ? `https://github.com/${a.repo}` : null,
    website_url: a.website_url, download_url: a.download_url, support_url: a.support_url || null, status: appStatus(a.status),
    stars: a.stars, forks: a.forks ?? null, downloads: a.downloads ?? null, stats_at: a.stats_at || null, release_tag: a.release_tag, release_date: a.release_date, license: a.license, repo_updated: a.repo_updated,
    category: a.category, tags: arr(a.tags), pricing: arr(a.pricing), platforms: arr(a.platforms), shots: arr(a.shots),
    builder: { name: a.builder_name, login: a.builder_login, avatar: a.builder_avatar, line: a.builder_line, links: arr(a.builder_links) },
    claimed: !!a.claimed_by, shared_by: a.shared_name || 'someone',
    votes: a.votes, comments: a.comment_count, link_status: a.link_status, hidden: a.hidden, page_locked: !!a.locked,
    created_at: a.created_at, updated_at: a.updated_at,
    ...extra,
  };
}

const APP_SELECT = `SELECT a.*, COALESCE(u.name, u.username, u.github_login) AS shared_name FROM apps a LEFT JOIN users u ON u.id = a.shared_by`;

async function listApps(env, user) {
  const { results } = await env.DB.prepare(`${APP_SELECT} WHERE a.hidden = 0 ORDER BY a.votes DESC, a.created_at DESC LIMIT 1000`).all();
  let voted = new Set();
  if (user) {
    const v = await env.DB.prepare('SELECT app_id FROM votes WHERE user_id = ?').bind(user.id).all();
    voted = new Set(v.results.map(r => r.app_id));
  }
  return json({ apps: results.map(a => appJson(a, { voted: voted.has(a.id) })), categories: CATEGORIES });
}

async function getAppRow(env, slug) {
  return env.DB.prepare(`${APP_SELECT} WHERE a.slug = ?`).bind(slug).first();
}

async function appDetail(env, user, slug) {
  const a = await getAppRow(env, slug);
  if (!a || !canSeeHidden(user, a)) return null;
  const voted = user ? !!(await env.DB.prepare('SELECT 1 FROM votes WHERE app_id = ? AND user_id = ?').bind(a.id, user.id).first()) : false;
  const cm = await env.DB.prepare(
    `SELECT c.id, c.parent_id, c.body, c.created_at, c.user_id, COALESCE(u.name, u.username, u.github_login) AS who
     FROM comments c LEFT JOIN users u ON u.id = c.user_id WHERE c.app_id = ? AND c.hidden = 0 ORDER BY c.created_at ASC LIMIT 500`
  ).bind(a.id).all();
  const vd = await env.DB.prepare(
    `SELECT v.id, v.url, v.provider, v.title, v.thumb, v.duration, v.pinned, v.created_at, v.added_by, COALESCE(u.name, u.username, u.github_login) AS who
     FROM videos v LEFT JOIN users u ON u.id = v.added_by WHERE v.app_id = ? AND v.hidden = 0 ORDER BY v.pinned DESC, v.created_at ASC`
  ).bind(a.id).all();
  const comments = cm.results.map(c => ({ id: c.id, parent_id: c.parent_id, body: c.body, created_at: c.created_at, who: c.who || 'someone', builder: !!a.claimed_by && c.user_id === a.claimed_by, mine: !!user && user.id === c.user_id }));
  // Self-claim (Danny 12/20): website apps = anyone signed in says "I built this"; GitHub apps = the repo owner's GitHub sign-in.
  const canClaim = !a.claimed_by && !a.hidden && (a.source === 'website' ? !a.locked || !!(user && user.mod) : !!a.builder_login);
  const isOwner = ghOwner(user, a);
  const builderish = isBuilderOf(user, a);
  // wiki: anyone signed in can remove a walkthrough; the builder's pinned one is builder-only
  const videos = vd.results.map(({ added_by, ...v }) => ({ ...v, removable: !!user && (!v.pinned || builderish) }));
  const wiki = await wikiInfo(env, a);
  const clicks = await clickCounts(env, a.id, builderish);
  let builder_profile = null, canUnclaim = false;
  if (a.claimed_by) {
    const cu = await env.DB.prepare(`SELECT ${WHO_COLS}, u.heading, u.bio, u.social_url, u.site_url, u.banned_at, u.role, u.hide_people, u.email, u.github_id FROM users u WHERE u.id = ?`).bind(a.claimed_by).first();
    canUnclaim = mayUnclaim(env, user, a, cu);
    if (cu && !cu.banned_at && cu.role !== 'seed' && !cu.hide_people) builder_profile = { id: cu.id, username: cu.username || null, name: nameOf(cu), photo: picOf(cu), ...profileOf(cu) };
    if (cu && autoOff(cu)) a.builder_avatar = null;   // their photo switch also covers the GitHub picture on the page
  }
  return appJson(a, {
    builder_profile,
    clicks,
    voted, comments_list: comments, videos, can_remove: await canRemove(env, user, a), can_claim: canClaim, is_owner: isOwner,
    is_builder: !!user && user.id === a.claimed_by, can_unclaim: canUnclaim, locked: builderish ? [] : lockedFor(user, a), ...wiki,
  });
}

async function wikiInfo(env, a) {
  const [list, top] = await env.DB.batch([
    env.DB.prepare(
      `SELECT r.user_id, COALESCE(u.name, u.username, u.github_login) AS who, COUNT(*) AS n, MIN(r.created_at) AS first
       FROM revisions r LEFT JOIN users u ON u.id = r.user_id WHERE r.app_id = ? AND r.user_id != ? AND ${NOT_CLAIM_LINE} GROUP BY r.user_id ORDER BY first ASC LIMIT 20`
    ).bind(a.id, a.shared_by),
    env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM revisions WHERE app_id = ?1) AS total,
              (SELECT COUNT(DISTINCT user_id) FROM revisions r WHERE app_id = ?1 AND user_id != ?2 AND ${NOT_CLAIM_LINE}) AS people,
              r.id, r.created_at, COALESCE(u.name, u.username, u.github_login) AS who
       FROM revisions r LEFT JOIN users u ON u.id = r.user_id WHERE r.app_id = ?1 ORDER BY r.id DESC LIMIT 1`
    ).bind(a.id, a.shared_by),
  ]);
  const t = top.results[0];
  const total = t ? t.total : 0;
  return {
    rev: t ? t.id : 0, edits: Math.max(0, total - 1),
    last_edit: t && total > 1 ? { who: t.who || 'someone', at: t.created_at } : null,
    contributors: list.results.map(r => ({ who: r.who || 'someone', n: r.n })),
    contributors_total: t ? t.people : 0,
  };
}

// Removing a page: admins, the builder once claimed, or the starter while nobody else has edited it.
async function canRemove(env, user, a) {
  if (!user) return false;
  if (user.admin) return true;
  if (a.claimed_by) return user.id === a.claimed_by;
  if (user.id !== a.shared_by) return false;
  return !(await env.DB.prepare('SELECT 1 FROM revisions WHERE app_id = ? AND user_id != ? LIMIT 1').bind(a.id, a.shared_by).first());
}

async function countSince(env, sql, userId, since) {
  return env.DB.prepare(sql).bind(userId, since).first('n');
}
async function spamBrake(env, user, kind) {
  if (user.mod) return;
  const fresh = now() - user.created_at < 7 * DAY;
  const limits = { app: fresh ? 3 : 10, comment: fresh ? 10 : 50, video: fresh ? 3 : 10, upload: fresh ? 12 : 40, edit: fresh ? 20 : 200 };
  const sql = {
    edit: 'SELECT COUNT(*) n FROM revisions WHERE user_id = ? AND created_at > ?',
    app: 'SELECT COUNT(*) n FROM apps WHERE shared_by = ? AND created_at > ?',
    comment: 'SELECT COUNT(*) n FROM comments WHERE user_id = ? AND created_at > ?',
    video: 'SELECT COUNT(*) n FROM videos WHERE added_by = ? AND created_at > ?',
    upload: "SELECT COUNT(*) n FROM uploads WHERE user_id = ? AND created_at > ? AND key NOT GLOB 'p*.jpg' AND key NOT GLOB 'gv*' AND key NOT GLOB 'cleared/*'",   // profile photos have their own limit; Gravatar copies and cleared ones aren't uploads
  }[kind];
  const n = await countSince(env, sql, user.id, now() - DAY);
  if (n >= limits[kind]) fail(429, fresh ? 'New accounts can only post a few times a day. Try again tomorrow.' : 'That\'s the limit for today. Try again tomorrow.');
}

function pickList(v, allowed, label, required) {
  const out = [...new Set((Array.isArray(v) ? v : []).filter(x => allowed.includes(x)))];
  if (required && !out.length) fail(400, `Pick at least one: ${label}.`);
  return out;
}
function tagList(v) {
  const out = [];
  for (const t of (Array.isArray(v) ? v : [])) {
    const c = clean(t, 24).replace(/[<>"]/g, '');
    if (c && !out.some(x => x.toLowerCase() === c.toLowerCase())) out.push(c);
  }
  return out.slice(0, 5);
}
// Screenshots are our own copies (/img/...). Old pages may still link GitHub pictures (before 12/18): those links are
// kept only when they're already on the page (`keep`), so no new hotlinks come in. Fetch / Claim / Refresh copy them.
function shotList(v, keep = []) {
  const out = [];
  for (const s of (Array.isArray(v) ? v : [])) {
    const str = String(s || '');
    if (/^\/img\/[a-f0-9]{32}\.(png|jpg|webp|gif)$/.test(str)) { out.push(str); continue; }
    try {
      const u = new URL(str);
      if (u.protocol === 'https:' && SHOT_HOSTS.includes(u.hostname) && keep.includes(u.toString())) out.push(u.toString());
    } catch { }
  }
  return [...new Set(out)].slice(0, MAX_SHOTS);
}

// Builds the stored fields for a new page. For GitHub apps the repo facts are read from GitHub (never trusted from the client).
async function appFields(env, b) {
  const source = b.source === 'github' ? 'github' : 'website';
  const f = {
    name: WIKI_CHECK.name(b.name), tagline: WIKI_CHECK.tagline(b.tagline), about: WIKI_CHECK.about(b.about),
    category: WIKI_CHECK.category(b.category), tags: tagList(b.tags), pricing: WIKI_CHECK.pricing(b.pricing),
    platforms: WIKI_CHECK.platforms(b.platforms), shots: shotList(b.shots), website_url: httpUrl(b.website_url), source,
    status: b.status == null || b.status === '' ? 'released' : WIKI_CHECK.status(b.status),
  };
  if (source === 'github') {
    const info = await githubInfo(env, b.repo);   // facts only: the pictures were copied at Fetch and come in b.shots
    Object.assign(f, {
      repo: info.repo, stars: info.stars, release_tag: info.release_tag, release_date: info.release_date, license: info.license, repo_updated: info.updated,
      download_url: info.release_url || info.repo_url,
      builder_name: info.builder.name, builder_login: info.builder.login, builder_avatar: info.builder.avatar,
      builder_line: info.builder.line, builder_links: info.builder.links, builder_github_id: info.builder.id,
    });
  } else {
    if (!f.website_url) fail(400, 'Add the website link.');
    f.download_url = f.website_url;
    f.builder_name = clean(b.builder_name, 60) || null;
  }
  return f;
}

async function createApp(req, env, user) {
  needUser(user);
  if (!user.username) fail(400, 'Pick a username first.');
  await spamBrake(env, user, 'app');
  const b = await body(req);
  if (b.source === 'github') {
    const { owner, name } = parseRepo(b.repo);
    const dupe = await env.DB.prepare('SELECT slug FROM apps WHERE lower(repo) = lower(?)').bind(`${owner}/${name}`).first();
    if (dupe) return json({ error: 'That repo is already shared.', slug: dupe.slug }, 409);
  }
  const f = await appFields(env, b);
  if (f.source === 'github') {
    const dupe = await env.DB.prepare('SELECT slug FROM apps WHERE lower(repo) = lower(?)').bind(f.repo).first();
    if (dupe) return json({ error: 'That repo is already shared.', slug: dupe.slug }, 409);
  }
  if (f.source === 'website') {
    const dupe = await sameSiteApp(env, f.website_url);
    if (dupe) return json({ error: 'That app is already shared.', slug: dupe }, 409);
    if (!f.builder_name) f.builder_name = publicName(user);
  }
  let slug = slugify(f.name);
  if (await env.DB.prepare('SELECT 1 FROM apps WHERE slug = ?').bind(slug).first()) slug = `${slug}-${randomToken(3)}`;
  // Who's the builder (Danny 12/20): a GitHub sign-in that owns the repo is the builder, claimed right away (as before).
  // "I am the builder" ticked: website apps = claimed on trust; GitHub apps need that owner's GitHub sign-in (else nothing posts).
  const iBuilt = b.i_built === true;
  const owner = f.source === 'github' && ghOwner(user, f);
  if (iBuilt && f.source === 'github' && !owner) fail(403, ghClaimMsg(f.builder_login));
  const claimed = owner || (iBuilt && f.source === 'website') ? user.id : null;
  const t = now();
  const row = await env.DB.prepare(`INSERT INTO apps (slug, name, tagline, about, source, repo, website_url, download_url, stars, release_tag, release_date, license, repo_updated,
      category, tags, pricing, platforms, shots, builder_name, builder_login, builder_avatar, builder_line, builder_links, claimed_by, shared_by, created_at, updated_at, builder_github_id, status)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`).bind(
    slug, f.name, f.tagline, f.about, f.source, f.repo || null, f.website_url, f.download_url, f.stars ?? null, f.release_tag || null, f.release_date || null, f.license || null, f.repo_updated || null,
    f.category, JSON.stringify(f.tags), JSON.stringify(f.pricing), JSON.stringify(f.platforms), JSON.stringify(f.shots),
    f.builder_name || null, f.builder_login || null, f.builder_avatar || null, f.builder_line || null, JSON.stringify(f.builder_links || []), claimed, user.id, t, t, f.builder_github_id || null, f.status
  ).first();
  const a = await env.DB.prepare('SELECT * FROM apps WHERE id = ?').bind(row.id).first();
  await ensureBase(env, a, await wikiState(env, a));
  return json({ ok: true, slug }, 201);
}

// ---------- wiki: open edits, history, restore ----------
// The editable state of a page. Every edit stores the full state after it, so any version can be restored.
const WIKI_KEYS = ['name', 'tagline', 'about', 'category', 'tags', 'pricing', 'platforms', 'shots', 'website_url', 'builder_name', 'builder_line', 'builder_links', 'support_url', 'status', 'videos'];
const KEY_WORD = { name: 'name', tagline: 'one-liner', about: 'about', category: 'category', tags: 'tags', pricing: 'price', platforms: 'platforms', shots: 'screenshots', website_url: 'website link', builder_name: 'Built by', builder_line: 'Built by', builder_links: 'Built by', support_url: 'Support link', status: 'status', videos: 'walkthroughs' };

// After the builder claims a page, the Built by box, the download link and the status (Released / Beta) are theirs alone.
// The Support link (a tip jar) is the builder's alone from day one: on an unclaimed page only the admin can set it.
function lockedKeys(a) {
  if (!a.claimed_by) return ['support_url'];
  // website_url: for website apps it IS the download link; on GitHub apps it sits next to Download
  return ['builder_name', 'builder_line', 'builder_links', 'website_url', 'support_url', 'status'];
}
// A moderator's page lock stops everyone except moderators and the page's claimed builder (Danny, 12/18).
// Released / Beta (Danny 12/18): only the claimed builder, moderators or the admin. On an unclaimed page a regular
// user can't change it (the sharer still picks it on the Share form). This is the one place that decides.
function lockedFor(user, a) {
  if (isBuilderOf(user, a)) return [];
  const keys = lockedKeys(a).filter(k => k !== 'status');
  if (!(user && user.mod)) keys.push('status');
  return keys;
}
const lockFree = (user, a) => !!user && (user.mod || (!!a.claimed_by && user.id === a.claimed_by));
const isBuilderOf = (user, a) => !!user && (user.admin || (!!a.claimed_by && user.id === a.claimed_by));
const same = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
const changedKeys = (before, after) => WIKI_KEYS.filter(k => !same(before[k], after[k]));

async function restorableVideoIds(env, appId) {
  const { results } = await env.DB.prepare('SELECT id, hidden FROM videos WHERE app_id = ? AND pinned = 0 AND hidden IN (0, 3) ORDER BY id').bind(appId).all();
  return results;
}
async function wikiState(env, a) {
  const vids = await restorableVideoIds(env, a.id);
  return {
    name: a.name, tagline: a.tagline, about: a.about || '', category: a.category,
    tags: arr(a.tags), pricing: arr(a.pricing), platforms: arr(a.platforms), shots: arr(a.shots),
    website_url: a.website_url || null, builder_name: a.builder_name || null, builder_line: a.builder_line || null,
    builder_links: arr(a.builder_links), support_url: a.support_url || null, status: appStatus(a.status), videos: vids.filter(v => v.hidden === 0).map(v => v.id),
  };
}
async function latestRev(env, appId) {
  return (await env.DB.prepare('SELECT MAX(id) m FROM revisions WHERE app_id = ?').bind(appId).first('m')) || 0;
}
// Pages made before the wiki get their first state saved as "Started the page" before the first change.
async function ensureBase(env, a, state) {
  await env.DB.prepare(`INSERT INTO revisions (app_id, user_id, summary, fields, data, created_at)
      SELECT ?1, ?2, 'Started the page', '[]', ?3, ?4 WHERE NOT EXISTS (SELECT 1 FROM revisions WHERE app_id = ?1)`)
    .bind(a.id, a.shared_by, JSON.stringify(state), a.created_at).run();
}
const revInsert = (env, a, user, summary, keys, state, revertOf) => env.DB.prepare(
  'INSERT INTO revisions (app_id, user_id, summary, fields, data, revert_of, created_at) VALUES (?,?,?,?,?,?,?)'
).bind(a.id, user.id, summary, JSON.stringify(keys), JSON.stringify(state), revertOf, now());
const autoSummary = keys => 'Edited ' + [...new Set(keys.map(k => KEY_WORD[k]))].join(', ');

const STALE = 'Someone just edited this page. Copy anything you typed, reload to see their change, then try again.';
// The edit must be based on the newest version. Returns that version id.
async function checkBase(env, a, b) {
  const latest = await latestRev(env, a.id);
  if (!Number.isInteger(b.base_rev) || b.base_rev !== latest) fail(409, STALE);
  return latest;
}

// Writes a new state: app fields, walkthrough visibility, and the revision, in one batch.
// Every write is guarded by "the newest version is still baseRev", so two saves at once can't overwrite each other.
async function saveState(env, user, a, baseRev, before, after, summary, revertOf = null) {
  const keep = new Set((await restorableVideoIds(env, a.id)).map(v => v.id));
  after.videos = [...new Set((after.videos || []).map(Number))].filter(id => keep.has(id)).sort((x, y) => x - y);
  const keys = changedKeys(before, after);
  if (!keys.length) fail(400, revertOf ? 'The page already looks like that version.' : 'Nothing changed.');
  const linkChanged = keys.includes('website_url');
  // newest version is still baseRev AND (page not locked OR a moderator is saving): a lock set mid-edit wins
  const GUARD = '(SELECT COALESCE(MAX(id), 0) FROM revisions WHERE app_id = ?) = ? AND ((SELECT locked FROM apps WHERE id = ?) = 0 OR ? = 1)';
  const G = [a.id, baseRev, a.id, lockFree(user, a) ? 1 : 0];
  const stmts = [env.DB.prepare(`UPDATE apps SET name=?, tagline=?, about=?, category=?, tags=?, pricing=?, platforms=?, shots=?, website_url=?, download_url=?,
      builder_name=?, builder_line=?, builder_links=?, support_url=?, status=?, link_status=?, link_fails=?, updated_at=? WHERE id=? AND ${GUARD}`).bind(
    after.name, after.tagline, after.about, after.category, JSON.stringify(after.tags), JSON.stringify(after.pricing), JSON.stringify(after.platforms), JSON.stringify(after.shots),
    after.website_url, a.source === 'website' ? after.website_url : a.download_url,
    after.builder_name, after.builder_line, JSON.stringify(after.builder_links), after.support_url || null, appStatus(after.status),
    linkChanged ? null : a.link_status, linkChanged ? 0 : a.link_fails, now(), a.id, ...G)];
  if (keys.includes('videos')) {
    // 3 = taken off by an edit (restorable). Report-hidden (1), admin-removed (2) and the pinned video are never touched.
    stmts.push(env.DB.prepare(`UPDATE videos SET hidden = CASE WHEN id IN (SELECT value FROM json_each(?)) THEN 0 ELSE 3 END WHERE app_id = ? AND pinned = 0 AND hidden IN (0, 3) AND ${GUARD}`)
      .bind(JSON.stringify(after.videos), a.id, ...G));
  }
  stmts.push(env.DB.prepare(`INSERT INTO revisions (app_id, user_id, summary, fields, data, revert_of, created_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${GUARD}`)
    .bind(a.id, user.id, summary || autoSummary(keys), JSON.stringify(keys), JSON.stringify(after), revertOf, now(), ...G));
  const res = await env.DB.batch(stmts);
  if (!res[0].meta.changes) fail(409, (await env.DB.prepare('SELECT locked FROM apps WHERE id = ?').bind(a.id).first('locked')) && !lockFree(user, a) ? LOCKED : STALE);
  if (a.locked && lockFree(user, a)) await logStmt(env, user, 'edit_locked', 'app', a.id, `${a.name}: ${summary || autoSummary(keys)}`).run();   // mods + the builder
  return keys;
}

function builderLinks(v) {
  const links = [];
  for (const l of (Array.isArray(v) ? v : []).slice(0, 4)) {
    if (!['site', 'github', 'instagram'].includes(l && l.kind)) continue;
    try { const u = httpUrl(l.url); if (u) links.push({ kind: l.kind, url: u }); } catch { }
  }
  return links;
}
// Facts that come from GitHub never change by edit: the owner's name and their GitHub link.
function fixFixed(a, before, after) {
  if (a.source !== 'github') return;
  after.builder_name = before.builder_name;
  const gh = a.builder_login ? [{ kind: 'github', url: `https://github.com/${a.builder_login}` }] : [];
  after.builder_links = [...(after.builder_links || []).filter(l => l.kind !== 'github'), ...gh];
  if (same(after.builder_links.map(l => l.url).sort(), before.builder_links.map(l => l.url).sort()) && after.builder_links.length === before.builder_links.length) after.builder_links = before.builder_links;
}

// One validator per editable key. Each returns the stored value or throws a friendly 400.
const WIKI_CHECK = {
  name: v => clean(v, 40) || fail(400, 'Add the app name.'),
  tagline: v => clean(v, 120) || fail(400, 'Add one line about it.'),
  about: v => clean(v, 2000),
  category: v => CATEGORIES.includes(v) ? v : fail(400, 'Pick a category.'),
  tags: v => tagList(v),
  pricing: v => pickList(v, PRICING, 'Free, Paid or Open source', true),
  platforms: v => pickList(v, PLATFORMS, 'Mac, Windows, Linux, Web or iOS', true),
  shots: v => shotList(v),
  website_url: v => httpUrl(v),
  builder_name: v => clean(v, 60) || null,
  builder_line: v => clean(v, 160) || null,
  builder_links: v => builderLinks(v),
  support_url: v => supportUrl(v),
  status: v => STATUSES.includes(v) ? v : fail(400, 'Pick Released or Beta.'),
};

async function editApp(req, env, user, slug) {
  needUser(user);
  if (!user.username) fail(400, 'Pick a username first.');
  const { a, b, baseRev, before } = await startEdit(req, env, user, slug);
  const after = { ...before };
  const locked = lockedFor(user, a);
  for (const k of Object.keys(WIKI_CHECK)) {
    if (!(k in b)) continue;
    const v = k === 'shots' ? shotList(b[k], before.shots) : WIKI_CHECK[k](b[k]);
    if (locked.includes(k) && !same(v, before[k])) fail(403, k === 'support_url' ? 'Only the builder can add a Support link. Claim the page first.'
      : k === 'status' ? (a.claimed_by ? 'The builder claimed this page. Only they (or a moderator) can change Released or Beta.' : 'Only the builder (once they claim this page) or a moderator can change Released or Beta.')
      : 'The builder claimed this page. Only they can change the Built by box and the links.');
    after[k] = v;
  }
  fixFixed(a, before, after);
  if (a.source === 'website' && before.website_url && !after.website_url) fail(400, 'Website apps need a link.');
  // a swapped download link is the worst vandalism: brand-new accounts can't change links
  if (!same(before.website_url, after.website_url) && !user.mod && now() - user.created_at < 7 * DAY) fail(403, 'New accounts can\'t change links yet. Leave a comment and someone will check it.');
  const keys = await saveState(env, user, a, baseRev, before, after, clean(b.summary, 120));
  return json({ ok: true, slug: a.slug, changed: keys });
}

// Shared start of an edit or restore: the page, the body, the version it's based on, and the state at that version.
async function startEdit(req, env, user, slug) {
  let a = await getAppRow(env, slug);
  if (!a || !canSeeHidden(user, a)) fail(404, 'Not found.');
  if (a.locked && !lockFree(user, a)) fail(403, LOCKED);
  await spamBrake(env, user, 'edit');
  const b = await body(req);
  await ensureBase(env, a, await wikiState(env, a)); // no-op once a page has history
  const baseRev = await checkBase(env, a, b);
  a = await getAppRow(env, slug); // read after the check; any newer write makes saveState's guard fail
  return { a, b, baseRev, before: await wikiState(env, a) };
}

async function revert(req, env, user, slug) {
  needUser(user);
  if (!user.username) fail(400, 'Pick a username first.');
  const { a, b, baseRev, before } = await startEdit(req, env, user, slug);
  const id = Number(b.rev_id);
  if (!Number.isInteger(id)) fail(400, 'Pick a version.');
  const r = await env.DB.prepare('SELECT data FROM revisions WHERE id = ? AND app_id = ?').bind(id, a.id).first();
  if (!r) fail(404, 'That version is gone.');
  let target;
  try { target = JSON.parse(r.data); } catch { fail(500, 'That version is damaged.'); }
  const after = { ...before };
  const locked = lockedFor(user, a);
  for (const k of WIKI_KEYS) {
    if (!(k in target) || locked.includes(k)) continue;
    if (k === 'videos') { after.videos = Array.isArray(target.videos) ? target.videos : before.videos; continue; }
    try { after[k] = k === 'shots' ? shotList(target[k], target[k]) : WIKI_CHECK[k](target[k]); } catch { /* an old value that no longer passes the rules stays as it is now */ }
  }
  fixFixed(a, before, after);
  if (!same(before.website_url, after.website_url) && !user.mod && now() - user.created_at < 7 * DAY) after.website_url = before.website_url;
  const keys = await saveState(env, user, a, baseRev, before, after, 'Restored an earlier version', id);
  if (user.mod) await logStmt(env, user, 'revert', 'app', a.id, `${a.name}: back to version ${id}`).run();
  return json({ ok: true, changed: keys });
}

async function history(env, user, slug) {
  const a = await getAppRow(env, slug);
  if (!a || !canSeeHidden(user, a)) fail(404, 'Not found.');
  await ensureBase(env, a, await wikiState(env, a)); // only writes for a page that has never had one
  const { results } = await env.DB.prepare(
    `SELECT r.id, r.summary, r.fields, r.data, r.revert_of, r.created_at, r.user_id, COALESCE(u.name, u.username, u.github_login) AS who
     FROM revisions r LEFT JOIN users u ON u.id = r.user_id WHERE r.app_id = ? ORDER BY r.id DESC LIMIT 101`
  ).bind(a.id).all();
  const total = await env.DB.prepare('SELECT COUNT(*) n FROM revisions WHERE app_id = ?').bind(a.id).first('n');
  const parse = d => { try { return JSON.parse(d); } catch { return {}; } };
  // report-hidden or admin-removed videos never show their titles here
  const vids = await env.DB.prepare('SELECT id, title, url, provider FROM videos WHERE app_id = ? AND hidden IN (0, 3)').bind(a.id).all();
  const builder = a.claimed_by;
  return json({
    app: { slug: a.slug, name: a.name, source: a.source, claimed: !!a.claimed_by, started_by: a.shared_name || 'someone', locked: lockedFor(user, a) },
    revisions: results.map(r => ({
      id: r.id, summary: r.summary, fields: arr(r.fields), revert_of: r.revert_of, created_at: r.created_at,
      who: r.who || 'someone', builder: !!builder && r.user_id === builder, data: parse(r.data),
    })),
    total, // up to 101 rows: the 101st is only there so the oldest shown row can be diffed
    videos: Object.fromEntries(vids.results.map(v => [v.id, { title: v.title, url: v.url, provider: v.provider }])),
  });
}

async function removeApp(env, user, slug) {
  needUser(user);
  const a = await getAppRow(env, slug);
  if (!a || a.hidden === 2) fail(404, 'Not found.');
  if (a.locked && !user.mod) fail(403, LOCKED);
  if (!(await canRemove(env, user, a))) fail(403, 'Only Danny or the builder can remove this page. If something is wrong, use Report.');
  const st = [env.DB.prepare('UPDATE apps SET hidden = 2, updated_at = ? WHERE id = ?').bind(now(), a.id)];
  if (user.mod) st.push(logStmt(env, user, 'remove', 'app', a.id, a.name));
  await env.DB.batch(st);
  return json({ ok: true });
}

async function vote(env, user, slug) {
  needUser(user);
  const a = await env.DB.prepare('SELECT id FROM apps WHERE slug = ? AND hidden = 0').bind(slug).first();
  if (!a) fail(404, 'Not found.');
  const del = await env.DB.prepare('DELETE FROM votes WHERE app_id = ? AND user_id = ?').bind(a.id, user.id).run();
  let voted = false;
  if (!del.meta.changes) {
    await env.DB.prepare('INSERT OR IGNORE INTO votes (app_id, user_id, created_at) VALUES (?, ?, ?)').bind(a.id, user.id, now()).run();
    voted = true;
  }
  const n = await env.DB.prepare('UPDATE apps SET votes = (SELECT COUNT(*) FROM votes WHERE app_id = ?) WHERE id = ? RETURNING votes').bind(a.id, a.id).first('votes');
  return json({ voted, votes: n });
}

// Self-claim (Danny 12/20). No email, no Danny step.
// GitHub apps: only the repo owner's GitHub sign-in, matched by GitHub id (a page with no id yet asks GitHub for it).
// Website apps: anyone signed in can say they built it (trust based); moderators can take it back off (unclaim below).
const CLAIMED = 'Claimed the page as the builder', GAVE_UP = 'Gave up the builder claim', UNCLAIMED = 'Removed the builder';
const ghOwner = (user, a) => !!user && !!user.github_id && !!a.builder_github_id && Number(user.github_id) === Number(a.builder_github_id);
const ghClaimMsg = login => login
  ? `Only the GitHub account ${login} can say they built this. Sign in with GitHub as ${login} first, or untick "I am the builder" to share it anyway.`
  : 'We don\'t know who owns this repo, so nobody can claim it yet. Untick "I am the builder" to share it anyway.';
// Taking the builder off: the builder themself, or a moderator. Only the admin can take an admin's claim off.
// claim / unclaim lines in a page's history aren't edits: not contributors, not counted, not in "recent edits"
const NOT_CLAIM_LINE = `r.summary NOT IN ('${CLAIMED}', '${GAVE_UP}', '${UNCLAIMED}')`;
const mayUnclaim = (env, user, a, cu) => !!user && !!a.claimed_by && (user.id === a.claimed_by || (user.mod && (user.admin || !isAdmin(cu, env))));

async function claim(env, user, slug) {
  needUser(user);
  if (!user.username) fail(400, 'Pick a username first.');
  const a = await getAppRow(env, slug);
  if (!a || a.hidden) fail(404, 'Not found.');
  if (a.claimed_by) fail(409, 'This app is already claimed.');
  if (a.source === 'github') {
    if (!a.builder_login) fail(400, 'We don\'t know who owns this repo, so it can\'t be claimed yet.');
    if (!user.github_id) fail(403, `Sign in with GitHub as ${a.builder_login} to claim this.`);
    if (!a.builder_github_id && a.repo) {   // older pages: the owner's id straight from GitHub (logins can be renamed and reused)
      const repo = await gh(env, `/repos/${a.repo}`).catch(() => null);
      if (!repo || !repo.owner || !repo.owner.id) fail(503, 'Couldn\'t check GitHub just now. Try again in a bit.');
      a.builder_github_id = repo.owner.id;
      await env.DB.prepare('UPDATE apps SET builder_github_id = ? WHERE id = ? AND builder_github_id IS NULL').bind(repo.owner.id, a.id).run();
    }
    if (!ghOwner(user, a)) fail(403, `Only the GitHub account ${a.builder_login} can claim this.`);
  } else {
    // a moderator's lock also stops trust claims (a claim would unlock the page for the claimer)
    if (a.locked && !user.mod) fail(403, LOCKED);
    if (!user.mod) await rateLimit(env, 'claim:' + user.id, now() - user.created_at < 7 * DAY ? 2 : 5, DAY, 'That\'s the most apps you can claim in a day. Try again tomorrow.');
  }
  await ensureBase(env, a, await wikiState(env, a));
  const before = await wikiState(env, a);
  // a website page with no Built by name gets the claimer's public name (cards and boards show "by <name>")
  const done = await env.DB.prepare(`UPDATE apps SET claimed_by = ?, updated_at = ?,
      builder_name = CASE WHEN source = 'website' AND IFNULL(builder_name, '') = '' THEN ? ELSE builder_name END WHERE id = ? AND claimed_by IS NULL`)
    .bind(user.id, now(), user.hide_people ? null : publicName(user), a.id).run();   // hidden people stay unnamed
  if (!done.meta.changes) fail(409, 'This app is already claimed.');
  try {   // a line in the page history; the claim stands either way
    const fresh = await getAppRow(env, slug), after = await wikiState(env, fresh);
    await revInsert(env, fresh, user, CLAIMED, changedKeys(before, after), after, null).run();
  } catch (e) { console.error('claim history', slug, e && e.message); }
  let shots = 0;
  if (a.source === 'github') { try { shots = await claimPictures(env, user, slug); } catch (e) { console.error('claim pictures', slug, e && e.message); } }   // the claim stands either way
  return json({ ok: true, shots });
}

// Taking the builder off a page (Danny 12/20): the builder (gives it up) or a moderator (a wrong claim).
// The builder's own pieces go with them: their Support link (a tip jar) and their pinned walkthrough's pin.
// One line in the page history; a moderator's removal also goes in the moderator log.
async function unclaim(env, user, slug) {
  needUser(user);
  const a = await getAppRow(env, slug);
  if (!a || !canSeeHidden(user, a)) fail(404, 'Not found.');
  if (!a.claimed_by) fail(409, 'Nobody has claimed this app.');
  const cu = await env.DB.prepare('SELECT id, name, username, github_login, email, github_id, role FROM users WHERE id = ?').bind(a.claimed_by).first();
  if (!mayUnclaim(env, user, a, cu)) fail(403, user.mod ? 'Only Danny can take the builder off this page.' : 'Only the builder or a moderator can take the builder off.');
  const self = user.id === a.claimed_by;
  await ensureBase(env, a, await wikiState(env, a));
  const before = await wikiState(env, a);
  const res = await env.DB.batch([
    env.DB.prepare(`UPDATE apps SET claimed_by = NULL, support_url = NULL, updated_at = ?,
        builder_name = CASE WHEN source = 'website' AND builder_name = ? THEN NULL ELSE builder_name END WHERE id = ? AND claimed_by = ?`)
      .bind(now(), cu ? publicName(cu) : null, a.id, a.claimed_by),
    env.DB.prepare('UPDATE videos SET pinned = 0 WHERE app_id = ? AND pinned = 1 AND (SELECT claimed_by FROM apps WHERE id = ?) IS NULL').bind(a.id, a.id),
  ]);
  if (!res[0].meta.changes) fail(409, 'The builder just changed. Reload and try again.');
  try {
    const fresh = await getAppRow(env, slug);
    const after = await wikiState(env, fresh);
    const st = [revInsert(env, fresh, user, self ? GAVE_UP : UNCLAIMED, changedKeys(before, after), after, null)];
    if (!self) st.push(logStmt(env, user, 'unclaim', 'app', a.id, `${a.name}: ${(cu && (cu.name || cu.username || cu.github_login)) || 'someone'}`));
    await env.DB.batch(st);
  } catch (e) { console.error('unclaim history', slug, e && e.message); }
  return json({ ok: true });
}
// On claim: if the page has no pictures yet, or still links GitHub pictures, copy them in (old links first, then
// everything the repo shows), as one page edit by the builder. Pages with only our own copies are left alone.
async function claimPictures(env, user, slug) {
  const a = await getAppRow(env, slug);
  const before = await wikiState(env, a);
  const hot = before.shots.filter(s => !s.startsWith('/img/'));
  if (before.shots.length && !hot.length) return 0;
  const info = await githubInfo(env, a.repo, { store: r2Store(env, user), first: hot.map(url => ({ url, from: 'page' })) });
  if (!info.shots.length) return 0;                       // GitHub down or nothing found: leave the page as it is
  // the downloads take a while: build on the NEWEST version so an edit made meanwhile isn't lost
  await ensureBase(env, a, before);
  const baseRev = await latestRev(env, a.id);
  const fresh = await getAppRow(env, slug);
  const now0 = await wikiState(env, fresh);
  if (now0.shots.length && !now0.shots.some(s => !s.startsWith('/img/'))) return 0;   // someone fixed them meanwhile
  const next = [...new Set([...now0.shots.filter(s => s.startsWith('/img/')), ...info.shots])].slice(0, MAX_SHOTS);
  if (same(next, now0.shots)) return 0;
  await saveState(env, user, fresh, baseRev, now0, { ...now0, shots: next }, 'Copied the screenshots from GitHub');
  return next.length;
}
// "Refresh from GitHub" on the screenshots editor: the claimed builder or a moderator. Copies, returns the list;
// nothing on the page changes until they press Save (a normal page edit, in the history).
async function refreshPictures(env, user, slug) {
  needUser(user);
  const a = await getAppRow(env, slug);
  if (!a || (a.hidden && !user.mod)) fail(404, 'Not found.');
  if (a.source !== 'github' || !a.repo) fail(400, 'Only GitHub apps can pull pictures from GitHub.');
  if (!user.mod && !(a.claimed_by && user.id === a.claimed_by)) fail(403, 'Only the builder or a moderator can refresh from GitHub.');
  await rateLimit(env, 'ghimg:' + user.id, 10, 3600, 'Too many refreshes. Try again in a bit.');
  const info = await githubInfo(env, a.repo, { store: r2Store(env, user) });
  return json({ shots: info.shots, shot_meta: info.shot_meta, pictures_error: info.pictures_error });
}

async function addComment(req, env, user, slug) {
  needUser(user);
  if (!user.username) fail(400, 'Pick a username first.');
  const a = await env.DB.prepare('SELECT id FROM apps WHERE slug = ? AND hidden = 0').bind(slug).first();
  if (!a) fail(404, 'Not found.');
  await spamBrake(env, user, 'comment');
  const b = await body(req);
  const text = clean(b.body, 2000);
  if (text.length < 2) fail(400, 'Write a little more.');
  let parent = null;
  if (b.parent_id != null) {
    const pid = Number(b.parent_id);
    if (!Number.isInteger(pid)) fail(400, 'Bad reply.');
    const p = await env.DB.prepare('SELECT id, parent_id FROM comments WHERE id = ? AND app_id = ? AND hidden = 0').bind(pid, a.id).first();
    if (!p) fail(400, 'That comment is gone.');
    parent = p.parent_id || p.id; // one level of replies
  }
  const row = await env.DB.prepare('INSERT INTO comments (app_id, parent_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id').bind(a.id, parent, user.id, text, now()).first();
  await env.DB.prepare('UPDATE apps SET comment_count = (SELECT COUNT(*) FROM comments WHERE app_id = ? AND hidden = 0) WHERE id = ?').bind(a.id, a.id).run();
  return json({ ok: true, id: row.id }, 201);
}

async function deleteComment(env, user, id) {
  needUser(user);
  const c = await env.DB.prepare('SELECT * FROM comments WHERE id = ?').bind(id).first();
  if (!c) fail(404, 'Not found.');
  if (!(user.mod || user.id === c.user_id)) fail(403, 'Not yours.');
  await env.DB.prepare('UPDATE comments SET hidden = 2 WHERE id = ?').bind(id).run();
  await env.DB.prepare(`DELETE FROM reports WHERE target_type = 'comment' AND target_id = ?`).bind(id).run();
  if (user.id !== c.user_id) await logStmt(env, user, 'delete_comment', 'comment', id, c.body.slice(0, 80)).run();
  await env.DB.prepare('UPDATE apps SET comment_count = (SELECT COUNT(*) FROM comments WHERE app_id = ? AND hidden = 0) WHERE id = ?').bind(c.app_id, c.app_id).run();
  return json({ ok: true });
}

function videoProvider(url) {
  const u = new URL(url);
  const h = u.hostname.replace(/^www\.|^m\./, '');
  if (h === 'youtube.com' && (u.pathname === '/watch' && u.searchParams.get('v') || /^\/(shorts|live)\/[\w-]+/.test(u.pathname))) return 'YouTube';
  if (h === 'youtu.be' && /^\/[\w-]+/.test(u.pathname)) return 'YouTube';
  if (h === 'vimeo.com' && /^\/\d+/.test(u.pathname)) return 'Vimeo';
  if (h === 'loom.com' && /^\/share\/[\w-]+/.test(u.pathname)) return 'Loom';
  if (h === 'instagram.com' && /^\/(reel|reels|p|tv)\/[\w-]+/.test(u.pathname)) return 'Instagram';
  return null;
}
async function oembed(provider, url) {
  const ep = { YouTube: 'https://www.youtube.com/oembed?format=json&url=', Vimeo: 'https://vimeo.com/api/oembed.json?url=', Loom: 'https://www.loom.com/v1/oembed?url=' }[provider];
  if (!ep) return {};
  try {
    const r = await fetch(ep + encodeURIComponent(url), { headers: { 'user-agent': 'djappshare' }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return {};
    const j = await r.json();
    let thumb = null;
    try { const t = new URL(j.thumbnail_url); if (t.protocol === 'https:') thumb = t.toString(); } catch { }
    return { title: clean(j.title, 120) || null, thumb, duration: Number.isFinite(j.duration) ? Math.round(j.duration) : null };
  } catch { return {}; }
}

async function addVideo(req, env, user, slug) {
  needUser(user);
  if (!user.username) fail(400, 'Pick a username first.');
  const a = await env.DB.prepare('SELECT * FROM apps WHERE slug = ? AND hidden = 0').bind(slug).first();
  if (!a) fail(404, 'Not found.');
  if (a.locked && !lockFree(user, a)) fail(403, LOCKED);
  await spamBrake(env, user, 'video');
  const b = await body(req);
  const url = httpUrl(b.url, { required: true });
  const provider = videoProvider(url);
  if (!provider) fail(400, 'Use a YouTube, Vimeo, Loom or Instagram link.');
  const before = await wikiState(env, a);
  await ensureBase(env, a, before);
  const pinned = user.id === a.claimed_by ? 1 : 0;
  const old = await env.DB.prepare('SELECT id, hidden, pinned FROM videos WHERE app_id = ? AND url = ? AND hidden IN (0, 3)').bind(a.id, url).first();
  if (old && old.hidden === 0 && (old.pinned || !pinned)) fail(409, 'That video is already here.');
  let id = old && old.id;
  if (!old) {
    const meta = await oembed(provider, url);
    // inserted hidden (2, not restorable) so it only goes live together with its history entry below
    id = (await env.DB.prepare('INSERT INTO videos (app_id, url, provider, title, thumb, duration, added_by, pinned, hidden, created_at) VALUES (?,?,?,?,?,?,?,0,2,?) RETURNING id')
      .bind(a.id, url, provider, meta.title || null, meta.thumb || null, meta.duration ?? null, user.id, now()).first()).id;
  }
  const stmts = [];
  if (pinned) {
    stmts.push(env.DB.prepare('UPDATE videos SET pinned = 0 WHERE app_id = ? AND id != ?').bind(a.id, id));
    stmts.push(env.DB.prepare('UPDATE videos SET pinned = 1, hidden = 0 WHERE id = ?').bind(id));
  } else stmts.push(env.DB.prepare('UPDATE videos SET hidden = 0 WHERE id = ?').bind(id));
  if (a.locked && lockFree(user, a)) stmts.push(logStmt(env, user, 'edit_locked', 'app', a.id, `${a.name}: added a walkthrough`));
  await videoBatch(env, user, a, before, stmts, pinned ? 'Pinned the builder\'s walkthrough' : 'Added a walkthrough', ids => [...ids, id], !!pinned);
  return json({ ok: true, pinned: !!pinned }, 201);
}

// Wiki: anyone signed in can take a walkthrough off (it shows in History and can be restored).
// The builder's pinned video is builder-only.
async function deleteVideo(env, user, id) {
  needUser(user);
  if (!user.username) fail(400, 'Pick a username first.');
  const v = await env.DB.prepare('SELECT * FROM videos WHERE id = ? AND hidden = 0').bind(id).first();
  if (!v) fail(404, 'Not found.');
  const a = await env.DB.prepare('SELECT * FROM apps WHERE id = ?').bind(v.app_id).first();
  if (!a || !canSeeHidden(user, a)) fail(404, 'Not found.');
  if (a.locked && !lockFree(user, a)) fail(403, LOCKED);
  if (v.pinned && !isBuilderOf(user, a)) fail(403, 'Only the builder can take off their pinned video.');
  await spamBrake(env, user, 'edit');
  const before = await wikiState(env, a);
  await ensureBase(env, a, before);
  const vs = [env.DB.prepare('UPDATE videos SET hidden = ? WHERE id = ?').bind(v.pinned ? 2 : 3, id)];
  if (user.mod && (a.locked || v.added_by !== user.id)) vs.push(logStmt(env, user, 'remove_video', 'video', id, `${a.name}: ${v.title || v.url}`));
  await videoBatch(env, user, a, before, vs,
    'Took off a walkthrough', ids => ids.filter(x => x !== id), !!v.pinned);
  return json({ ok: true });
}

// A walkthrough change and its history entry go in one batch. The pinned video isn't part of the page state,
// so pinning changes re-read the state afterwards instead of predicting it.
async function videoBatch(env, user, a, before, stmts, summary, nextIds, pinChange) {
  const after = { ...before, videos: nextIds(before.videos).sort((x, y) => x - y) };
  stmts.push(env.DB.prepare('UPDATE apps SET updated_at = ? WHERE id = ?').bind(now(), a.id));
  if (!pinChange) stmts.push(revInsert(env, a, user, summary, ['videos'], after, null));
  await env.DB.batch(stmts);
  if (pinChange) { // rare (builder only): record whatever the state is now
    const real = await wikiState(env, a);
    const keys = changedKeys(before, real);
    if (keys.length) await revInsert(env, a, user, summary, keys, real, null).run();
  }
}

async function report(req, env, user) {
  needUser(user);
  const b = await body(req);
  const type = ['app', 'comment', 'video'].includes(b.type) ? b.type : fail(400, 'Bad report.');
  const reason = REPORT_REASONS.includes(b.reason) ? b.reason : 'other';
  let id;
  if (type === 'app') {
    const a = await env.DB.prepare('SELECT id FROM apps WHERE slug = ?').bind(String(b.slug || '')).first();
    if (!a) fail(404, 'Not found.');
    id = a.id;
  } else {
    id = Number(b.id);
    if (!Number.isInteger(id)) fail(400, 'Bad report.');
  }
  const table = { app: 'apps', comment: 'comments', video: 'videos' }[type];
  if (!(await env.DB.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).bind(id).first())) fail(404, 'Not found.');
  await rateLimit(env, 'report:' + user.id, 15, DAY, 'That\'s a lot of reports for one day. A moderator will look at them.');
  const ins = await env.DB.prepare('INSERT OR IGNORE INTO reports (target_type, target_id, user_id, reason, created_at) VALUES (?,?,?,?,?)').bind(type, id, user.id, reason, now()).run();
  if (ins.meta.changes) await reportAlert(env, user, type, id, reason);   // a repeat report by the same person sends nothing
  // Only accounts older than 3 days (or admins) count toward the auto-hide.
  const n = await env.DB.prepare('SELECT COUNT(*) n FROM reports r JOIN users u ON u.id = r.user_id WHERE r.target_type = ? AND r.target_id = ? AND u.created_at < ? AND u.banned_at IS NULL').bind(type, id, now() - 3 * DAY).first('n');
  if (n >= HIDE_AT || user.mod) {
    const hid = await env.DB.prepare(`UPDATE ${table} SET hidden = 1 WHERE id = ? AND hidden = 0`).bind(id).run();
    if (user.mod && hid.meta.changes) await logStmt(env, user, 'hide', type, id, 'reported: ' + reason).run();
    if (type === 'comment') {
      await env.DB.prepare('UPDATE apps SET comment_count = (SELECT COUNT(*) FROM comments WHERE app_id = apps.id AND hidden = 0) WHERE id = (SELECT app_id FROM comments WHERE id = ?)').bind(id).run();
    }
  }
  return json({ ok: true });
}

// Email Danny about each new report (Danny, 12/18). ALERT_EMAIL (a var in the private wrangler.jsonc) = where; empty = off.
// Flood guard: at most ALERT_CAP emails a day, then one "more waiting" note, then nothing until the day rolls over.
// The slot is taken in one statement (two reports at once can't both get the last one) and handed back if the send fails.
// Never fails or slows the report itself for long (send gives up after 5 s).
const ALERT_CAP = 20;
async function reportAlert(env, user, type, id, reason) {
  if (!env.EMAIL || !env.ALERT_EMAIL) return;
  let slot = null;
  try {
    const since = now() - DAY;
    slot = await env.DB.prepare(`INSERT INTO rate (key, ts) SELECT 'report-alert', ? WHERE (SELECT COUNT(*) FROM rate WHERE key = 'report-alert' AND ts > ?) <= ?
      RETURNING rowid AS rid, (SELECT COUNT(*) FROM rate WHERE key = 'report-alert' AND ts > ?) AS n`).bind(now(), since, ALERT_CAP, since).first();
    if (!slot) return;   // over the cap: the "more waiting" note already went out
    const admin = `${env.SITE_URL}/admin`, from = { email: env.ALERT_FROM || env.FROM_EMAIL, name: 'DJ AppShare' };
    let msg;
    if (slot.n > ALERT_CAP) {
      msg = { to: env.ALERT_EMAIL, from, subject: 'DJ AppShare: more reports waiting',
        text: `That's ${ALERT_CAP} report emails today, so the rest won't be emailed until tomorrow.\n\nSee them all: ${admin}` };
    } else {
      const app = await env.DB.prepare(type === 'app' ? 'SELECT name, slug FROM apps WHERE id = ?'
        : `SELECT a.name, a.slug FROM apps a JOIN ${type === 'comment' ? 'comments' : 'videos'} x ON x.app_id = a.id WHERE x.id = ?`).bind(id).first();
      const what = { app: 'the page', comment: 'a comment', video: 'a walkthrough video' }[type];
      const appName = clean(app && app.name, 60) || 'an app';
      msg = { to: env.ALERT_EMAIL, from, subject: `DJ AppShare report: ${appName} (${reason})`,
        text: [`App: ${appName}${app ? ` (${env.SITE_URL}/app/${app.slug})` : ''}`, `Reported: ${what}`, `Reason: ${reason}`,
          `By: ${clean(publicName(user), 60) || 'someone'}`, '', `Review it: ${admin}`].join('\n') };
    }
    await Promise.race([env.EMAIL.send(msg), new Promise((_, no) => setTimeout(() => no(new Error('send timed out')), 5000))]);
  } catch (e) {
    console.error('report alert failed', e && e.message);
    if (slot) await env.DB.prepare('DELETE FROM rate WHERE rowid = ?').bind(slot.rid).run().catch(() => {});   // a failed send doesn't use up the day
  }
}

// ---------- uploads (website apps' screenshots) ----------
function sniff(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return ['image/png', 'png'];
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return ['image/jpeg', 'jpg'];
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return ['image/gif', 'gif'];
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return ['image/webp', 'webp'];
  return null;
}
async function upload(req, env, user) {
  needUser(user);
  await spamBrake(env, user, 'upload');
  const len = Number(req.headers.get('content-length') || 0);
  if (!len) fail(411, 'Bad upload.');
  if (len > 4 * 1024 * 1024) fail(413, 'Images must be under 3 MB.');
  const form = await req.formData().catch(() => fail(400, 'Bad upload.'));
  const file = form.get('file');
  if (!file || typeof file === 'string') fail(400, 'No image.');
  if (file.size > 3 * 1024 * 1024) fail(413, 'Images must be under 3 MB.');
  const buf = new Uint8Array(await file.arrayBuffer());
  const kind = sniff(buf);
  if (!kind) fail(415, 'Use a PNG, JPG, WebP or GIF image.');
  const key = `${randomToken(16)}.${kind[1]}`;
  await env.SHOTS.put(key, buf, { httpMetadata: { contentType: kind[0] } });
  await env.DB.prepare('INSERT INTO uploads (key, user_id, content_type, created_at) VALUES (?,?,?,?)').bind(key, user.id, kind[0], now()).run();
  return json({ url: `/img/${key}` }, 201);
}
async function serveImage(env, key) {
  if (!/^[a-z0-9-]{1,64}\.(png|jpg|webp|gif)$/.test(key)) return new Response('Not found', { status: 404 });
  const obj = await env.SHOTS.get(key);
  if (!obj) return new Response('Not found', { status: 404 });
  return new Response(obj.body, {
    headers: {
      'content-type': obj.httpMetadata?.contentType || 'application/octet-stream',
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    },
  });
}

// ---------- moderation + back end (12/18) ----------
// Roles: admin (Danny, one) > moderator > user. Every API under /api/admin/ is moderator-only (checked in the router
// AND in each function). Adding or removing moderators is admin-only. Every moderator action goes in mod_log.
const LOCKED = 'A moderator locked this page from edits. Leave a comment if something needs fixing.';
const BANNED = 'Your account can\'t post or edit right now.';
const needMod = u => { if (!u || !u.mod || u.banned) fail(403, 'Moderators only.'); return u; };
const needAdmin = u => { if (!u || !u.admin) fail(403, 'Only the admin can do that.'); return u; };
const logStmt = (env, user, action, type, id, detail = '') => env.DB.prepare(
  'INSERT INTO mod_log (actor_id, action, target_type, target_id, detail, created_at) VALUES (?,?,?,?,?,?)'
).bind(user.id, action, type, id, clean(detail, 200), now());
const likeArg = q => '%' + q.replace(/[\\%_]/g, c => '\\' + c) + '%';
const roleOf = (row, env) => isAdmin(row, env) ? 'admin' : row.role === 'moderator' ? 'moderator' : 'user';

async function adminSummary(env, user) {
  needMod(user);
  const t = now();
  const c = await env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM apps WHERE hidden = 0) AS apps_live,
      (SELECT COUNT(*) FROM apps WHERE hidden = 1) AS apps_hidden,
      (SELECT COUNT(*) FROM apps WHERE hidden = 2) AS apps_removed,
      (SELECT COUNT(*) FROM apps WHERE locked = 1 AND hidden != 2) AS apps_locked,
      (SELECT COUNT(*) FROM apps WHERE link_status = 'dead' AND hidden != 2) AS dead_links,
      (SELECT COUNT(*) FROM (SELECT 1 FROM reports r WHERE NOT EXISTS (SELECT 1 FROM apps x WHERE r.target_type = 'app' AND x.id = r.target_id AND x.hidden = 2)
         AND NOT EXISTS (SELECT 1 FROM comments x WHERE r.target_type = 'comment' AND x.id = r.target_id AND x.hidden = 2)
         AND NOT EXISTS (SELECT 1 FROM videos x WHERE r.target_type = 'video' AND x.id = r.target_id AND x.hidden IN (2, 3)) GROUP BY target_type, target_id)) AS open_reports,
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM users WHERE created_at > ?2) AS new_users_week,
      (SELECT COUNT(*) FROM users WHERE banned_at IS NOT NULL) AS banned,
      (SELECT COUNT(*) FROM users WHERE role = 'moderator') AS mods,
      (SELECT COUNT(*) FROM revisions WHERE created_at > ?1) AS edits_day,
      (SELECT COUNT(*) FROM revisions WHERE created_at > ?2) AS edits_week,
      (SELECT COUNT(*) FROM comments WHERE hidden = 0) AS comments,
      (SELECT COUNT(*) FROM mod_log WHERE created_at > ?2) AS mod_actions_week`).bind(t - DAY, t - 7 * DAY).first();
  return json({ counts: c, role: user.admin ? 'admin' : 'moderator' });
}

// Reports queue: anything reported, auto-hidden, or with a dead link. Reasons are counted per item.
async function adminQueue(env, user) {
  needMod(user);
  const R = t => `(SELECT COUNT(*) FROM reports r WHERE r.target_type='${t}' AND r.target_id=X.id) AS reports,
    (SELECT group_concat(reason, ',') FROM reports r WHERE r.target_type='${t}' AND r.target_id=X.id) AS reasons,
    (SELECT MAX(created_at) FROM reports r WHERE r.target_type='${t}' AND r.target_id=X.id) AS reported_at`;
  const [apps, comments, videos] = await env.DB.batch([
    env.DB.prepare(`SELECT X.id, X.slug, X.name, X.hidden, X.locked, X.link_status, ${R('app')} FROM apps X
      WHERE X.hidden != 2 AND (X.hidden = 1 OR X.link_status = 'dead' OR X.id IN (SELECT target_id FROM reports WHERE target_type = 'app'))
      ORDER BY reported_at DESC NULLS LAST, X.updated_at DESC LIMIT 200`),
    env.DB.prepare(`SELECT X.id, X.body, X.hidden, X.created_at, a.slug, a.name AS app_name, COALESCE(u.name, u.username, u.github_login) AS who, X.user_id, ${R('comment')}
      FROM comments X JOIN apps a ON a.id = X.app_id LEFT JOIN users u ON u.id = X.user_id
      WHERE X.hidden != 2 AND (X.hidden = 1 OR X.id IN (SELECT target_id FROM reports WHERE target_type = 'comment')) ORDER BY reported_at DESC LIMIT 200`),
    env.DB.prepare(`SELECT X.id, X.url, X.title, X.provider, X.hidden, a.slug, a.name AS app_name, ${R('video')}
      FROM videos X JOIN apps a ON a.id = X.app_id
      WHERE X.hidden NOT IN (2, 3) AND (X.hidden = 1 OR X.id IN (SELECT target_id FROM reports WHERE target_type = 'video')) ORDER BY reported_at DESC LIMIT 200`),
  ]);
  return json({ apps: apps.results, comments: comments.results, videos: videos.results });
}

async function adminApps(env, user, url) {
  needMod(user);
  const q = clean(url.searchParams.get('q'), 60);
  const { results } = await env.DB.prepare(`SELECT a.id, a.slug, a.name, a.hidden, a.locked, a.link_status, a.votes, a.comment_count, a.created_at, a.updated_at,
      a.claimed_by IS NOT NULL AS claimed, COALESCE(u.name, u.username, u.github_login) AS started_by,
      (SELECT COUNT(*) FROM reports r WHERE r.target_type = 'app' AND r.target_id = a.id) AS reports,
      (SELECT COUNT(*) FROM revisions r WHERE r.app_id = a.id) AS revisions
    FROM apps a LEFT JOIN users u ON u.id = a.shared_by
    WHERE (?1 = '' OR a.name LIKE ?2 ESCAPE '\\' OR a.slug LIKE ?2 ESCAPE '\\') ORDER BY a.updated_at DESC LIMIT 300`).bind(q, likeArg(q)).all();
  return json({ apps: results });
}

// Users: emails are shown to the admin only.
async function adminUsers(env, user, url) {
  needMod(user);
  const q = clean(url.searchParams.get('q'), 60);
  const emailSearch = user.admin ? `OR u.email LIKE ?2 ESCAPE '\\'` : '';
  const { results } = await env.DB.prepare(`SELECT u.id, u.name, u.username, u.github_login, u.email, u.github_id, u.role, u.is_admin, u.banned_at, u.banned_reason, u.created_at,
      u.photo, u.photo_locked, u.no_auto_photo, u.avatar_url, u.google_pic, u.gravatar, u.heading, u.bio, u.social_url, u.site_url,
      (SELECT COUNT(*) FROM uploads up WHERE up.user_id = u.id AND up.key GLOB 'cleared/*') AS kept,
      (SELECT COUNT(*) FROM revisions r WHERE r.user_id = u.id) AS edits,
      (SELECT COUNT(*) FROM comments c WHERE c.user_id = u.id) AS comments,
      (SELECT COUNT(*) FROM apps a WHERE a.shared_by = u.id) AS started,
      (SELECT COUNT(*) FROM reports r WHERE r.target_type = 'comment' AND r.target_id IN (SELECT id FROM comments WHERE user_id = u.id)) AS reported
    FROM users u WHERE u.merged_into IS NULL AND (?1 = '' OR u.name LIKE ?2 ESCAPE '\\' OR u.username LIKE ?2 ESCAPE '\\' OR u.github_login LIKE ?2 ESCAPE '\\' ${emailSearch})
    ORDER BY u.created_at DESC LIMIT 300`).bind(q, likeArg(q)).all();
  return json({ users: results.map(r => userRow(r, env, user)) });
}
const userRow = (r, env, viewer) => ({
  id: r.id, name: r.name || r.username || r.github_login || 'no name yet', username: r.username || null, github_login: r.github_login || null,
  email: viewer.admin ? (r.email || null) : null, role: roleOf(r, env), banned: !!r.banned_at, banned_at: r.banned_at, banned_reason: r.banned_reason || '',
  created_at: r.created_at, edits: r.edits, comments: r.comments, started: r.started, reported: r.reported, me: r.id === viewer.id,
  photo: photoOf(r), auto_photo: autoPic({ ...r, photo_locked: 0, no_auto_photo: 0 }), auto_off: !!r.no_auto_photo, photo_locked: !!r.photo_locked, photo_kept: !!r.kept, profile: profileOf(r),   // so moderators can see (and clear) a bad photo or bad words
});

async function adminMods(env, user) {
  needMod(user);
  const { results } = await env.DB.prepare(`SELECT u.id, u.name, u.username, u.github_login, u.email, u.github_id, u.role, u.is_admin, u.banned_at, u.banned_reason, u.created_at,
      0 AS edits, 0 AS comments, 0 AS started, 0 AS reported,
      (SELECT COUNT(*) FROM mod_log l WHERE l.actor_id = u.id) AS actions, (SELECT MAX(created_at) FROM mod_log l WHERE l.actor_id = u.id) AS last_action
    FROM users u WHERE u.role IN ('admin', 'moderator') OR u.is_admin = 1 ORDER BY u.role = 'admin' DESC, u.created_at ASC`).all();
  return json({ mods: results.map(r => ({ ...userRow(r, env, user), actions: r.actions, last_action: r.last_action })), can_manage: !!user.admin });
}

async function adminEdits(env, user) {
  needMod(user);
  const { results } = await env.DB.prepare(`SELECT r.id, r.summary, r.fields, r.revert_of, r.created_at, r.user_id, a.slug, a.name AS app_name, a.locked,
      COALESCE(u.name, u.username, u.github_login) AS who, u.banned_at, u.created_at AS user_created
    FROM revisions r JOIN apps a ON a.id = r.app_id LEFT JOIN users u ON u.id = r.user_id
    WHERE a.hidden != 2 ORDER BY r.id DESC LIMIT 100`).all();
  return json({ edits: results.map(r => ({ ...r, fields: arr(r.fields), banned: !!r.banned_at, new_account: now() - (r.user_created || 0) < 7 * DAY })) });
}

async function adminLog(env, user) {
  needMod(user);
  const { results } = await env.DB.prepare(`SELECT l.id, l.action, l.target_type, l.target_id, l.detail, l.created_at, COALESCE(u.name, u.username, u.github_login) AS who
    FROM mod_log l LEFT JOIN users u ON u.id = l.actor_id ORDER BY l.id DESC LIMIT 200`).all();
  return json({ log: results });
}

// Content actions. app: hide, unhide, remove (admin), lock, unlock, link_ok, dismiss. comment: delete, unhide, dismiss. video: hide, unhide, dismiss.
const ACTS = {
  app: ['hide', 'unhide', 'remove', 'lock', 'unlock', 'link_ok', 'dismiss'],
  comment: ['delete', 'unhide', 'dismiss'],
  video: ['hide', 'unhide', 'dismiss'],
};
async function adminAct(req, env, user) {
  needMod(user);
  const b = await body(req);
  const type = b.type, id = Number(b.id), action = b.action === 'linkok' ? 'link_ok' : b.action;
  if (!Object.hasOwn(ACTS, type) || !Number.isInteger(id) || !ACTS[type].includes(action)) fail(400, 'Bad request.');
  const table = { app: 'apps', comment: 'comments', video: 'videos' }[type];
  const row = await env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(id).first();
  if (!row) fail(404, 'Not found.');
  if (action === 'remove') needAdmin(user);
  if (row.hidden === 2 && action !== 'unhide') fail(409, 'That was already removed.');
  if (type === 'video' && row.hidden === 3) fail(409, 'That walkthrough was taken off by an edit. Restore it from the page history.');
  if (row.hidden === 2) needAdmin(user);          // removed pages, deleted comments, taken-off pinned videos: only the admin brings them back
  const t = now(), stmts = [];
  const clear = () => stmts.push(env.DB.prepare('DELETE FROM reports WHERE target_type = ? AND target_id = ?').bind(type, id));
  if (action === 'hide') stmts.push(env.DB.prepare(`UPDATE ${table} SET hidden = 1 WHERE id = ? AND hidden = 0`).bind(id));
  if (action === 'unhide') { stmts.push(env.DB.prepare(`UPDATE ${table} SET hidden = 0 WHERE id = ?`).bind(id)); clear(); }
  if (action === 'remove') { stmts.push(env.DB.prepare('UPDATE apps SET hidden = 2, updated_at = ? WHERE id = ?').bind(t, id)); clear(); }
  if (action === 'delete') { stmts.push(env.DB.prepare('UPDATE comments SET hidden = 2 WHERE id = ?').bind(id)); clear(); }
  if (action === 'dismiss') clear();
  if (action === 'lock') stmts.push(env.DB.prepare('UPDATE apps SET locked = 1, locked_by = ?, locked_at = ? WHERE id = ?').bind(user.id, t, id));
  if (action === 'unlock') stmts.push(env.DB.prepare('UPDATE apps SET locked = 0, locked_by = NULL, locked_at = NULL WHERE id = ?').bind(id));
  if (action === 'link_ok') stmts.push(env.DB.prepare(`UPDATE apps SET link_status = 'ok', link_fails = 0 WHERE id = ?`).bind(id));
  if (type === 'comment') stmts.push(env.DB.prepare('UPDATE apps SET comment_count = (SELECT COUNT(*) FROM comments WHERE app_id = ? AND hidden = 0) WHERE id = ?').bind(row.app_id, row.app_id));
  const what = type === 'app' ? row.name : type === 'comment' ? row.body.slice(0, 80) : (row.title || row.url);
  stmts.push(logStmt(env, user, action, type, id, clean(b.note, 120) ? `${what} · ${clean(b.note, 120)}` : what));
  await env.DB.batch(stmts);
  return json({ ok: true });
}

// People. ban/unban: moderators (not on the admin; a moderator only by the admin). make_mod/remove_mod: admin only.
async function adminUser(req, env, user) {
  needMod(user);
  const b = await body(req);
  const id = Number(b.id), action = b.action;
  if (!Number.isInteger(id) || !['ban', 'unban', 'make_mod', 'remove_mod', 'clear_photo', 'delete_photo', 'clear_profile', 'allow_photo'].includes(action)) fail(400, 'Bad request.');
  const t = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!t) fail(404, 'Not found.');
  if (t.id === user.id) fail(400, 'You can\'t do that to yourself.');
  if (t.merged_into) fail(409, 'That account was merged into another one.');
  const role = roleOf(t, env), name = nameOf(t) || `user ${t.id}`, reason = clean(b.reason, 160);
  if (role === 'admin') fail(403, 'Nobody can change the admin.');
  const stmts = [];
  let more = false;
  if (action === 'clear_photo' || action === 'delete_photo' || action === 'clear_profile' || action === 'allow_photo') {   // a bad photo or bad words: moderators clear them (logged)
    if (role === 'moderator' && !user.admin) fail(403, 'Only the admin can clear a moderator\'s profile.');
    if (action === 'delete_photo') {
      // Delete now (Danny 12/19, for illegal content): gone for good right away, no private copy. Also wipes a copy
      // kept by an earlier Clear, and locks uploads like Clear. Order: lock (so no new upload can land), read what is
      // there now, delete the files, then the rows. If a file won't delete, its row stays, so pressing again finds it.
      // (a new upload can't land once locked: its save needs photo_locked = 0)
      const keptOf = async () => (await env.DB.prepare("SELECT key FROM uploads WHERE user_id = ? AND key GLOB 'cleared/*' LIMIT 51").bind(id).all()).results.map(r => r.key);
      if (!photoOf(t) && !(await keptOf()).length) fail(409, 'No photo to delete.');
      await env.DB.prepare('UPDATE users SET photo_locked = 1 WHERE id = ?').bind(id).run();
      const cur = await env.DB.prepare('SELECT photo FROM users WHERE id = ?').bind(id).first();
      const kept = await keptOf(), live = photoOf(cur);
      more = kept.length > 50;
      const keys = [...kept.slice(0, 50), ...(live && live.startsWith('/img/') ? [live.slice('/img/'.length)] : [])];   // private copies first, the live file last
      for (const k of keys) await env.SHOTS.delete(k);
      stmts.push(env.DB.prepare('UPDATE users SET photo = NULL, photo_locked = 1, profile_at = ? WHERE id = ? AND photo IS ?').bind(now(), id, cur ? cur.photo ?? null : null));
      if (keys.length) stmts.push(env.DB.prepare(`DELETE FROM uploads WHERE user_id = ? AND key IN (${keys.map(() => '?').join(',')})`).bind(id, ...keys));
    } else if (action === 'clear_photo') {   // also locks new uploads until a moderator allows them again (anti-bot)
      // an auto photo (Google, GitHub, Gravatar) can be bad too: clearing locks, which hides it as well (Danny 12/19)
      if (!photoOf(t) && !(autoPic(t) && !t.photo_locked)) fail(409, 'No photo to clear.');
      // only the photo the moderator saw: if they uploaded a new one meanwhile, stop (the new one would be missed)
      const r = await env.DB.prepare('UPDATE users SET photo = NULL, photo_locked = 1, profile_at = ? WHERE id = ? AND photo IS ?').bind(now(), id, t.photo ?? null).run();
      if (!r.meta.changes) fail(409, 'Their photo just changed. Reload and look again.');
    } else if (action === 'allow_photo') {
      if (!t.photo_locked) fail(409, 'They can already add a photo.');
      stmts.push(env.DB.prepare('UPDATE users SET photo_locked = 0 WHERE id = ?').bind(id));
    } else {
      if (!t.heading && !t.bio && !t.social_url && !t.site_url) fail(409, 'Nothing to clear.');
      stmts.push(env.DB.prepare('UPDATE users SET heading = NULL, bio = NULL, social_url = NULL, site_url = NULL, profile_at = ? WHERE id = ?').bind(now(), id));
    }
    stmts.push(logStmt(env, user, action, 'user', id, reason ? `${name} · ${reason}` : name));
    await env.DB.batch(stmts);
    if (action === 'clear_photo') await keepClearedPhoto(env, photoOf(t), id);
    await dropPersonCache(env, id);
    if (more) return json({ ok: true, more: true, message: 'Deleted 50 kept copies. More are left: press Delete now again.' });
    return json({ ok: true });
  }
  if (action === 'ban' || action === 'unban') {
    if (role === 'moderator' && !user.admin) fail(403, 'Only the admin can ban or unban a moderator.');
    if (action === 'unban' && !user.admin && t.banned_by) {
      const by = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(t.banned_by).first();
      if (by && isAdmin(by, env)) fail(403, 'The admin made this ban. Only the admin can lift it.');
    }
    if (action === 'ban') {
      if (t.banned_at) fail(409, 'Already banned.');
      // a banned moderator stops being one
      stmts.push(env.DB.prepare(`UPDATE users SET banned_at = ?, banned_reason = ?, banned_by = ?, role = CASE WHEN role = 'moderator' THEN 'user' ELSE role END WHERE id = ?`).bind(now(), reason || null, user.id, id));
    } else {
      if (!t.banned_at) fail(409, 'Not banned.');
      stmts.push(env.DB.prepare('UPDATE users SET banned_at = NULL, banned_reason = NULL, banned_by = NULL WHERE id = ?').bind(id));
    }
  } else {
    needAdmin(user);
    if (action === 'make_mod') {
      if (t.banned_at) fail(409, 'Unban them first.');
      if (role === 'moderator') fail(409, 'Already a moderator.');
      stmts.push(env.DB.prepare(`UPDATE users SET role = 'moderator' WHERE id = ? AND role = 'user'`).bind(id));
    } else {
      if (role !== 'moderator') fail(409, 'Not a moderator.');
      stmts.push(env.DB.prepare(`UPDATE users SET role = 'user' WHERE id = ? AND role = 'moderator'`).bind(id));
    }
  }
  stmts.push(logStmt(env, user, action, 'user', id, reason ? `${name} · ${reason}` : name));
  await env.DB.batch(stmts);
  return json({ ok: true });
}

// ---------- share tags (Danny 12/19): what Facebook, X and iMessage show for a link ----------
// They are in the HTML the server sends (link previews don't run JS). Every page: canonical (www), og:*, twitter:card.
// Pages: site card (Sloane's /og-card.png, plus the square one). App pages: first screenshot. Person pages: their photo.
// All values are escaped here; the templates carry no share tags of their own (any left over are dropped).
const SITE_NAME = 'DJ AppShare';
const SITE_DESC = 'The DJ app wiki. A public list of tools made by working DJs. Anyone can add an app or fix a page.';
const CARD_ALT = 'DJ AppShare - the DJ app wiki. Tools built by working DJs.';
const siteBase = env => (env.SITE_URL || '').replace(/\/+$/, '');
const escAttr = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// our own files (/img/..., /og-card.png) get the site address; anything else must already be https
function shareImg(env, u) {
  if (typeof u !== 'string' || !u) return null;
  if (/^\/[^/\\]/.test(u)) return siteBase(env) + u;
  try { const x = new URL(u); return x.protocol === 'https:' ? x.href : null; } catch { return null; }
}
const siteCard = env => [
  { url: `${siteBase(env)}/og-card.png?v=2`, w: 1200, h: 630, alt: CARD_ALT },
  { url: `${siteBase(env)}/og-card-square.png?v=2`, w: 1200, h: 1200, alt: CARD_ALT },
];
// m = { title, desc, path (null = no canonical/og:url, e.g. 404), type, img (url or null = site card), imgAlt, small (square photo) }
function shareTags(env, m) {
  const t = [], meta = (k, v, attr = 'property') => t.push(`<meta ${attr}="${k}" content="${escAttr(v)}">`);
  const url = m.path ? siteBase(env) + m.path : null;
  const desc = oneLine(m.desc || SITE_DESC, 300) || SITE_DESC;
  meta('description', desc, 'name');
  if (url) t.push(`<link rel="canonical" href="${escAttr(url)}">`);
  meta('og:site_name', SITE_NAME);
  meta('og:type', m.type || 'website');
  meta('og:title', m.title || SITE_NAME);
  meta('og:description', desc);
  if (url) meta('og:url', url);
  const imgs = m.img ? [{ url: m.img, alt: m.imgAlt || m.title || SITE_NAME }] : siteCard(env);
  for (const i of imgs) {
    meta('og:image', i.url);
    if (i.url.startsWith('https:')) meta('og:image:secure_url', i.url);
    if (i.w) { meta('og:image:width', String(i.w)); meta('og:image:height', String(i.h)); }
    meta('og:image:alt', i.alt);
  }
  meta('twitter:card', m.img && m.small ? 'summary' : 'summary_large_image', 'name');
  meta('twitter:title', m.title || SITE_NAME, 'name');
  meta('twitter:description', desc, 'name');
  meta('twitter:image', imgs[0].url, 'name');
  meta('twitter:image:alt', imgs[0].alt, 'name');
  return t.join('\n');
}
function withShare(res, env, m) {
  const drop = { element(e) { e.remove(); } };
  const out = new HTMLRewriter()
    .on('meta[property^="og:"]', drop).on('meta[name^="twitter:"]', drop).on('meta[name="description"]', drop).on('link[rel="canonical"]', drop)
    .on('head', { element(e) { e.append(shareTags(env, m), { html: true }); } })
    .transform(res);
  const r = new Response(out.body, out);
  r.headers.delete('etag');   // the page changed: an old ETag must not let a browser keep the old tags
  return r;
}
// plain pages served straight from public/ (path without .html or a trailing slash)
const STATIC_SHARE = {
  '/': { title: 'DJ AppShare — the DJ app wiki', desc: SITE_DESC },
  '/about': { title: 'About — DJ AppShare', desc: 'What the DJ AppShare wiki is, how editing works, the rules, and how to report a problem.' },
  '/submit': { title: 'Share an app — DJ AppShare', desc: 'Add a DJ app to the DJ AppShare wiki: a GitHub repo or a website.' },
};

// ---------- app page (server-filled title + inline data) ----------
async function appPage(req, env, user, slug) {
  const data = await appDetail(env, user, slug);
  const tpl = await env.ASSETS.fetch(new Request(new URL('/app-page', req.url)));
  if (!data) {
    const nf = await env.ASSETS.fetch(new Request(new URL('/404', req.url)));
    return new Response(nf.body, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
  const payload = JSON.stringify({ app: data, me: meJson(user, env) }).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const title = `${data.name} — DJ AppShare`;
  const res = withShare(new HTMLRewriter()
    .on('title', { element(e) { e.setInnerContent(title); } })
    .on('script#data', { element(e) { e.setInnerContent(payload, { html: true }); } })
    .transform(tpl), env, { title, desc: data.tagline || `${data.name}, a DJ app on DJ AppShare.`, path: `/app/${data.slug}`,
    img: shareImg(env, data.shots[0]), imgAlt: `${data.name} screenshot` });
  const h = new Headers(res.headers);
  h.set('cache-control', 'no-store');
  return new Response(res.body, { status: 200, headers: h });
}

// ---------- clicks out (12/18) ----------
// We count clicks from a page to the app's own links (GitHub, site, download) and the Support button.
// That's all we can see: downloads, installs and forks happen on the builder's site, not here.
// One count per visitor per app per link kind per day. The visitor key is a salted hash in the rate table (gone in 2 days), never the address.
const CLICK_KINDS = ['out', 'support'];
const dayNo = (t = now()) => Math.floor(t / DAY);
async function countClick(req, env, slug) {
  const b = await body(req);
  const kind = CLICK_KINDS.includes(b.kind) ? b.kind : 'out';
  const a = await env.DB.prepare('SELECT id, support_url FROM apps WHERE slug = ? AND hidden = 0').bind(slug).first();
  if (!a || (kind === 'support' && !a.support_url)) return json({ ok: true });
  // no secret salt, no counting: an unsalted IPv4 hash could be reversed
  if (!env.CLICK_SALT) return json({ ok: true });
  const day = dayNo(), t = now();
  const ip = ipOf(req);
  const seenKey = 'clk:' + await sha256(`${env.CLICK_SALT}|${ip}|${a.id}|${kind}|${day}`);
  const ipKey = 'clkip:' + await sha256(`${env.CLICK_SALT}|${ip}|${day}`);
  // One batch = one transaction, so parallel clicks can't both pass the check.
  // 1) mark "seen" only if not seen today and the address is under 60 today; 2) count only if 1) wrote a row; 3) the address tally, same rule.
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO rate (key, ts) SELECT ?1, ?3 WHERE NOT EXISTS (SELECT 1 FROM rate WHERE key = ?1)
      AND (SELECT COUNT(*) FROM rate WHERE key = ?2) < 60`).bind(seenKey, ipKey, t),
    env.DB.prepare(`INSERT INTO clicks (app_id, day, kind, n) SELECT ?, ?, ?, 1 WHERE changes() = 1
      ON CONFLICT (app_id, day, kind) DO UPDATE SET n = n + 1`).bind(a.id, day, kind),
    env.DB.prepare('INSERT INTO rate (key, ts) SELECT ?, ? WHERE changes() = 1').bind(ipKey, t),
  ]);
  return json({ ok: true });
}
// Counts for one page. Support-button clicks are shown to the builder (and the admin) only.
async function clickCounts(env, appId, builderish) {
  let r;
  try {
    r = await env.DB.prepare(
    `SELECT COALESCE(SUM(CASE WHEN kind = 'out' AND day > ?2 THEN n END), 0) AS d30, COALESCE(SUM(CASE WHEN kind = 'out' THEN n END), 0) AS total,
            COALESCE(SUM(CASE WHEN kind = 'support' AND day > ?2 THEN n END), 0) AS s30
     FROM clicks WHERE app_id = ?1`).bind(appId, dayNo() - 30).first();
  } catch (e) { console.error('clickCounts', e && e.message); r = { d30: 0, total: 0, s30: 0 }; }
  return { d30: r.d30, total: r.total, ...(builderish ? { support_d30: r.s30 } : {}) };
}
// The "Most clicked" board: last 30 days or all time.
async function topClicks(env, url) {
  const all = url.searchParams.get('range') === 'all';
  const since = all ? -1 : dayNo() - 30;
  const { results } = await env.DB.prepare(
    `SELECT a.slug, a.name, a.tagline, a.status, SUM(c.n) AS n
     FROM clicks c JOIN apps a ON a.id = c.app_id
     WHERE c.kind = 'out' AND c.day > ? AND a.hidden = 0 GROUP BY a.id ORDER BY n DESC, a.name ASC LIMIT 25`).bind(since).all();
  const total = await env.DB.prepare(`SELECT COALESCE(SUM(c.n), 0) AS n FROM clicks c JOIN apps a ON a.id = c.app_id WHERE c.kind = 'out' AND c.day > ? AND a.hidden = 0`).bind(since).first('n');
  return json({ range: all ? 'all' : '30', total, apps: results.map(r => ({ ...r, status: appStatus(r.status) })) }, 200, { 'cache-control': 'public, max-age=60' });
}

// ---------- leaderboard + people (12/18) ----------
// Rolling windows, UTC: week = last 7 days, month = last 30 days, all = all time. The same rule on every board.
// Hidden or removed apps (hidden > 0), banned users and the DJ AppShare seed account (role 'seed') never show. Ties share a rank (5, 5, 7), ties A–Z by name.
// Votes from banned accounts don't count on the boards (Danny 12/18). People who chose "Hide me from People"
// (users.hide_people) still count, but show as "someone": no name, photo, link or id. They're not in People and
// have no person page. Nothing here is per-user, so the board API can sit in the edge cache for 5 minutes.
const PERIODS = { week: 7, month: 30, all: 0 };
const BOARDS = ['apps', 'builders', 'contributors'];
const BOARD_PAGE = 25;
const periodOf = v => (v in PERIODS ? v : 'month');
const sinceOf = period => PERIODS[period] ? { t: now() - PERIODS[period] * DAY, day: dayNo() - PERIODS[period] } : { t: -1, day: -1 };
const nameOf = r => r.name || r.username || r.github_login || null;
// only GitHub photos, only https
const avatarOf = u => { try { const x = new URL(u || ''); return x.protocol === 'https:' && x.hostname.endsWith('.githubusercontent.com') ? x.href : null; } catch { return null; } };
const sortKey = n => String(n || '').replace(/^dj\s+/i, '').toLowerCase();
function ranked(rows) { // rows already sorted by score desc, name A–Z
  let last = null, rank = 0;
  rows.forEach((r, i) => { if (r.score !== last) { rank = i + 1; last = r.score; } r.rank = rank; });
  return rows;
}
const SOMEONE = 'someone';
const anon = r => r.hide ? { ...r, id: null, username: null, name: SOMEONE, avatar: null, hide: undefined } : { ...r, hide: undefined };
// votes that count on the boards: not from banned accounts
const BOARD_VOTES = `SELECT v.app_id, COUNT(*) AS n FROM votes v JOIN users vu ON vu.id = v.user_id AND vu.banned_at IS NULL WHERE v.created_at > ?1 GROUP BY v.app_id`;
const byScore = (a, b) => b.score - a.score || sortKey(a.name).localeCompare(sortKey(b.name));
// A wiki edit counts unless: it's the page's starting row, it's a walkthrough add (counted as a walkthrough),
// a later restore undid it, or it's someone restoring away their own edit. Only on visible apps.
const COUNTED_EDIT = `r.summary NOT IN ('Started the page', 'Added a walkthrough', 'Pinned the builder''s walkthrough', '${CLAIMED}', '${GAVE_UP}', '${UNCLAIMED}')
  AND NOT EXISTS (SELECT 1 FROM revisions x WHERE x.app_id = r.app_id AND x.revert_of IS NOT NULL AND x.id > r.id AND x.revert_of < r.id)
  AND NOT (r.revert_of IS NOT NULL AND EXISTS (SELECT 1 FROM revisions y WHERE y.app_id = r.app_id AND y.user_id = r.user_id AND y.id > r.revert_of AND y.id < r.id))`;

async function scoreApps(env, period, by) {
  const s = sinceOf(period);
  const sub = by === 'clicks'
    ? `SELECT app_id, SUM(n) AS n FROM clicks WHERE kind = 'out' AND day > ?1 GROUP BY app_id`
    : BOARD_VOTES;
  const { results } = await env.DB.prepare(
    `SELECT a.slug, a.name, a.tagline, a.status, a.shots, a.builder_name, a.claimed_by, a.source, a.downloads, a.stars, s.n,
            CASE WHEN u.id IS NOT NULL AND u.banned_at IS NULL AND IFNULL(u.role, '') != 'seed' AND IFNULL(u.hide_people, 0) = 0 THEN a.claimed_by END AS builder_id,
            CASE WHEN IFNULL(u.hide_people, 0) = 0 THEN COALESCE(u.name, u.username, u.github_login) END AS claimer,
            CASE WHEN IFNULL(u.hide_people, 0) = 0 THEN u.username END AS claimer_username,
            CASE WHEN u.banned_at IS NULL AND IFNULL(u.role, '') != 'seed' AND u.hide_people = 1 THEN 1 ELSE 0 END AS claimer_hidden
     FROM (${sub}) s JOIN apps a ON a.id = s.app_id LEFT JOIN users u ON u.id = a.claimed_by
     WHERE a.hidden = 0 AND s.n > 0`).bind(by === 'clicks' ? s.day : s.t).all();
  return ranked(results.map(a => ({
    slug: a.slug, name: a.name, tagline: a.tagline, status: appStatus(a.status), shot: arr(a.shots)[0] || null,
    builder: a.builder_name || (a.builder_id ? a.claimer : (a.claimer_hidden ? SOMEONE : null)), builder_id: a.builder_id || null,
    builder_username: a.builder_id ? a.claimer_username || null : null, score: a.n,
    source: a.source, downloads: a.source === 'github' ? a.downloads : null, stars: a.source === 'github' ? a.stars : null,
  })).sort(byScore));
}

async function scoreBuilders(env, period) {
  const s = sinceOf(period);
  const { results } = await env.DB.prepare(
    `WITH v AS (${BOARD_VOTES}),
          c AS (SELECT app_id, SUM(n) AS n FROM clicks WHERE kind = 'out' AND day > ?2 GROUP BY app_id)
     SELECT ${WHO_COLS}, IFNULL(u.hide_people, 0) AS hide, a.name AS app, a.builder_avatar, COALESCE(v.n, 0) AS votes, COALESCE(c.n, 0) AS clicks
     FROM apps a JOIN users u ON u.id = a.claimed_by LEFT JOIN v ON v.app_id = a.id LEFT JOIN c ON c.app_id = a.id
     WHERE a.hidden = 0 AND u.banned_at IS NULL AND IFNULL(u.role, '') != 'seed'`).bind(s.t, s.day).all();
  const m = new Map();
  for (const r of results) {
    const b = m.get(r.id) || { id: r.id, username: r.username || null, name: nameOf(r), avatar: picOf(r) || (autoOff(r) ? null : avatarOf(r.builder_avatar)), hide: !!r.hide, apps: [], votes: 0, clicks: 0 };
    b.apps.push({ name: r.app, n: r.votes + r.clicks }); b.votes += r.votes; b.clicks += r.clicks;
    m.set(r.id, b);
  }
  const all = [...m.values()].filter(b => b.name);
  const rows = all.map(b => ({ ...b, apps: b.apps.sort((x, y) => y.n - x.n || x.name.localeCompare(y.name)).map(x => x.name), score: b.votes + b.clicks }))
    .filter(b => b.score > 0).map(anon).sort(byScore);
  return { rows: ranked(rows), claimed_any: all.length > 0 };
}

// apps added, counted wiki edits (+ distinct pages), walkthroughs per user since t. Banned users left out.
async function contribCounts(env, t, uid = null) {
  const { results } = await env.DB.prepare(
    `WITH ad AS (SELECT shared_by AS uid, COUNT(*) AS n FROM apps WHERE hidden = 0 AND created_at > ?1 GROUP BY shared_by),
          ed AS (SELECT r.user_id AS uid, COUNT(*) AS n, COUNT(DISTINCT r.app_id) AS pages FROM revisions r JOIN apps a ON a.id = r.app_id AND a.hidden = 0
                 WHERE r.created_at > ?1 AND ${COUNTED_EDIT} GROUP BY r.user_id),
          wk AS (SELECT v.added_by AS uid, COUNT(*) AS n FROM videos v JOIN apps a ON a.id = v.app_id AND a.hidden = 0
                 WHERE v.hidden = 0 AND v.created_at > ?1 GROUP BY v.added_by)
     SELECT ${WHO_COLS}, IFNULL(u.hide_people, 0) AS hide, COALESCE(ad.n, 0) AS added, COALESCE(ed.n, 0) AS edits, COALESCE(ed.pages, 0) AS pages, COALESCE(wk.n, 0) AS walks
     FROM users u LEFT JOIN ad ON ad.uid = u.id LEFT JOIN ed ON ed.uid = u.id LEFT JOIN wk ON wk.uid = u.id
     WHERE u.banned_at IS NULL AND IFNULL(u.role, '') != 'seed' AND (ad.n > 0 OR ed.n > 0 OR wk.n > 0) AND (?2 IS NULL OR u.id = ?2)`).bind(t, uid).all();
  return results.filter(r => nameOf(r)).map(r => ({ id: r.id, username: r.username || null, name: nameOf(r), avatar: picOf(r), hide: !!r.hide, added: r.added, edits: r.edits, pages: r.pages, walks: r.walks }));
}
async function scoreContributors(env, period) {
  const rows = (await contribCounts(env, sinceOf(period).t)).map(({ pages, ...c }) => anon({ ...c, score: c.added + c.edits + c.walks }));
  return ranked(rows.sort(byScore));
}

async function boardRows(env, board, period, by) {
  if (board === 'apps') return { rows: await scoreApps(env, period, by) };
  if (board === 'builders') return scoreBuilders(env, period);
  return { rows: await scoreContributors(env, period) };
}

// Board API, edge-cached 5 min on the live site (Cache API: a Worker's own responses aren't cached otherwise).
async function cachedJson(req, env, key, make) {
  const live = /^https:/.test(env.SITE_URL || '') && typeof caches !== 'undefined';
  const ck = new Request(new URL(key, env.SITE_URL || req.url).href);
  if (live) { const hit = await caches.default.match(ck); if (hit) return hit; }
  const res = json(await make(), 200, { 'cache-control': 'public, max-age=300' });
  if (live) await caches.default.put(ck, res.clone());
  return res;
}
async function leaderboard(req, env, url) {
  const period = periodOf(url.searchParams.get('period'));
  const by = url.searchParams.get('by') === 'clicks' ? 'clicks' : 'votes';
  return cachedJson(req, env, `/api/leaderboard?period=${period}&by=${by}`, async () => {
    const [apps, builders, contributors] = await Promise.all(BOARDS.map(b => boardRows(env, b, period, by)));
    return { period, by, apps: apps.rows.slice(0, 5), builders: builders.rows.slice(0, 5), claimed_any: builders.claimed_any, contributors: contributors.rows.slice(0, 5) };
  });
}
async function leaderboardFull(req, env, url, board) {
  const period = periodOf(url.searchParams.get('period'));
  const by = board === 'apps' && url.searchParams.get('by') === 'clicks' ? 'clicks' : 'votes';
  // whole pages only, so odd offsets can't each miss the cache
  const offset = Math.floor(Math.max(0, Math.min(5000, Number(url.searchParams.get('offset')) || 0)) / BOARD_PAGE) * BOARD_PAGE;
  return cachedJson(req, env, `/api/leaderboard/${board}?period=${period}&by=${by}&offset=${offset}`, async () => {
    const r = await boardRows(env, board, period, by);
    return { board, period, by, total: r.rows.length, top: r.rows[0] ? r.rows[0].score : 0, offset, rows: r.rows.slice(offset, offset + BOARD_PAGE),
      ...(board === 'builders' ? { claimed_any: r.claimed_any } : {}) };
  });
}

// People: everyone with a public action (shared an app, a counted edit, a walkthrough, or a claimed app). A–Z, no ranks.
async function claimedApps(env) {
  const { results } = await env.DB.prepare(
    `SELECT a.claimed_by AS uid, a.name, CASE WHEN IFNULL(u.photo_locked, 0) = 0 AND IFNULL(u.no_auto_photo, 0) = 0 THEN a.builder_avatar END AS builder_avatar FROM apps a JOIN users u ON u.id = a.claimed_by
     WHERE a.hidden = 0 AND u.banned_at IS NULL AND IFNULL(u.role, '') != 'seed' AND IFNULL(u.hide_people, 0) = 0 ORDER BY a.votes DESC, a.name ASC`).all();
  const m = new Map();
  for (const r of results) { const x = m.get(r.uid) || { apps: [], avatar: avatarOf(r.builder_avatar) }; x.apps.push(r.name); m.set(r.uid, x); }
  return m;
}
async function people(env) {
  const [counts, built] = await Promise.all([contribCounts(env, -1), claimedApps(env)]);
  const m = new Map(counts.filter(c => !c.hide).map(({ hide, ...c }) => [c.id, { ...c, built: [] }]));
  const missing = [...built.keys()].filter(id => !m.has(id));
  if (missing.length) {
    const { results } = await env.DB.prepare(`SELECT ${WHO_COLS} FROM users u WHERE u.banned_at IS NULL AND IFNULL(u.role, '') != 'seed' AND IFNULL(u.hide_people, 0) = 0 AND u.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(missing)).all();
    for (const u of results) if (nameOf(u)) m.set(u.id, { id: u.id, username: u.username || null, name: nameOf(u), avatar: picOf(u), added: 0, edits: 0, pages: 0, walks: 0, built: [] });
  }
  for (const [id, b] of built) { const p = m.get(id); if (p) { p.built = b.apps; p.avatar = p.avatar || b.avatar; } }
  const list = [...m.values()].sort((a, b) => sortKey(a.name).localeCompare(sortKey(b.name)) || a.id - b.id);
  return { people: list };
}

// One person. Banned, unknown, or nothing public = 404 (no account lookups through this page).
const PUBLIC_LINK_KINDS = ['site', 'github', 'instagram'];
async function personData(env, id) {
  const u = await env.DB.prepare(`SELECT ${WHO_COLS}, u.heading, u.bio, u.social_url, u.site_url, u.banned_at, u.role, u.hide_people, u.merged_into, u.created_at FROM users u WHERE u.id = ?`).bind(id).first();
  if (!u || u.banned_at || u.role === 'seed' || u.hide_people || u.merged_into || !nameOf(u)) return null;   // the DJ AppShare seed account isn't a person; hidden by choice = 404 too
  const all = (await contribCounts(env, -1, u.id))[0] || { added: 0, edits: 0, walks: 0 };
  const APPCOLS = 'a.id, a.slug, a.name, a.tagline, a.status, a.category, a.shots, a.votes, a.source, a.downloads, a.stars, a.repo, a.website_url, a.download_url, a.builder_name, a.builder_line, a.builder_links, a.builder_avatar, a.claimed_by, a.created_at';
  const { results: builtRows } = await env.DB.prepare(`SELECT ${APPCOLS} FROM apps a WHERE a.claimed_by = ? AND a.hidden = 0 ORDER BY a.votes DESC, a.name ASC`).bind(u.id).all();
  const { results: addedRows } = await env.DB.prepare(
    `SELECT ${APPCOLS}, CASE WHEN cu.id IS NOT NULL AND cu.banned_at IS NULL AND IFNULL(cu.role, '') != 'seed' AND IFNULL(cu.hide_people, 0) = 0 THEN a.claimed_by END AS builder_id,
            CASE WHEN IFNULL(cu.hide_people, 0) = 0 THEN COALESCE(cu.name, cu.username, cu.github_login) END AS claimer,
            CASE WHEN IFNULL(cu.hide_people, 0) = 0 THEN cu.username END AS claimer_username
     FROM apps a LEFT JOIN users cu ON cu.id = a.claimed_by WHERE a.shared_by = ? AND a.hidden = 0 ORDER BY a.created_at DESC LIMIT 50`).bind(u.id).all();
  const hasProfile = !!(photoOf(u) || u.heading || u.bio);   // someone who filled in their profile has a page too
  if (!builtRows.length && !all.added && !all.edits && !all.walks && !hasProfile) return null;
  const { results: revs } = await env.DB.prepare(
    `SELECT r.id, r.summary, r.fields, r.revert_of, r.created_at, a.slug, a.name FROM revisions r JOIN apps a ON a.id = r.app_id AND a.hidden = 0
     WHERE r.user_id = ? AND r.summary != 'Started the page' AND ${NOT_CLAIM_LINE} ORDER BY r.id DESC LIMIT 10`).bind(u.id).all();
  const edits = revs.map(r => ({ type: r.revert_of ? 'restore' : /walkthrough/.test(r.summary) ? (/^Took off/.test(r.summary) ? 'video_off' : 'video') : 'edit',
    rev: r.id, slug: r.slug, app: r.name, what: [...new Set(arr(r.fields).filter(k => k !== 'videos').map(k => KEY_WORD[k]).filter(Boolean))], at: r.created_at }));
  const adds = addedRows.slice(0, 10).map(a => ({ type: 'added', slug: a.slug, app: a.name, at: a.created_at }));
  const recent = [...edits, ...adds].sort((x, y) => y.at - x.at).slice(0, 10);
  const first = builtRows[0];
  const links = [];
  // their own profile links first (site, then Facebook or Instagram), then what their claimed app's Built by box has
  const prof = profileOf(u);
  if (prof.site) links.push({ kind: 'site', url: prof.site });
  if (prof.social) links.push({ kind: prof.social.kind, url: prof.social.url });
  if (first) for (const l of arr(first.builder_links)) if (PUBLIC_LINK_KINDS.includes(l.kind) && /^https:\/\//.test(l.url || '') && !links.some(x => x.kind === l.kind)) links.push({ kind: l.kind, url: l.url });
  if (u.github_login && !links.some(l => l.kind === 'github')) links.push({ kind: 'github', url: `https://github.com/${u.github_login}` });
  const outLink = a => a.source === 'github' && a.repo ? { kind: 'GitHub', url: `https://github.com/${a.repo}` } : (a.website_url ? { kind: 'Site', url: a.website_url } : null);
  const card = a => ({ slug: a.slug, name: a.name, tagline: a.tagline, status: appStatus(a.status), category: a.category, shot: arr(a.shots)[0] || null, votes: a.votes,
    source: a.source, downloads: a.source === 'github' ? a.downloads : null, stars: a.source === 'github' ? a.stars : null });
  const builtSlugs = new Set(builtRows.map(a => a.slug));
  return {
    id: u.id, username: u.username || null, name: nameOf(u), real_name: u.name || null, avatar: picOf(u) || (first && !autoOff(u) && avatarOf(first.builder_avatar)) || null, github_login: u.github_login || null,
    line: prof.heading || (first ? first.builder_line || null : null), bio: prof.bio || null, links, since: u.created_at,
    counts: { built: builtRows.length, added: all.added, edits: all.edits, walks: all.walks },
    built: builtRows.map(a => ({ ...card(a), out: outLink(a) })),
    added: addedRows.filter(a => !builtSlugs.has(a.slug)).map(a => ({ ...card(a), builder: a.builder_name || (a.builder_id ? a.claimer : null), builder_id: a.builder_id || null, builder_username: a.builder_id ? a.claimer_username || null : null, added_at: a.created_at })),
    recent,
    // an empty page (no own photo, no heading or description, no apps built or added) stays out of search engines
    ...(!hasProfile && !builtRows.length && !addedRows.length ? { noindex: true } : {}),
  };
}
async function personApi(req, env, id) {
  return cachedJson(req, env, `/api/people/${id}`, async () => {
    const d = await personData(env, id);
    if (!d) fail(404, 'Not found.');   // not cached: cachedJson only stores what make() returns
    return { person: d };
  });
}
// static page shells; the title is filled on the server
// share = { title, desc, path } for the share tags (see shareTags)
async function shell(req, env, path, title, status = 200, share = {}) {
  const tpl = await env.ASSETS.fetch(new Request(new URL(path, req.url)));
  if (!tpl.ok && status === 200) throw new Error('page template missing: ' + path);
  const res = withShare(title ? new HTMLRewriter().on('title', { element(e) { e.setInnerContent(title); } }).transform(tpl) : tpl, env, { title, ...share });
  return new Response(res.body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
const notFound = (req, env) => shell(req, env, '/404', 'Not found — DJ AppShare', 404, { path: null });
const BOARD_TITLE = { apps: 'Top apps', builders: 'Top builders', contributors: 'Top contributors' };
const BOARD_DESC = { apps: 'The DJ apps people like most on DJ AppShare.', builders: 'The DJs who build the most-liked apps on DJ AppShare.', contributors: 'The people who add apps and keep the DJ AppShare wiki going.' };
// The address of a person page is /people/<username> (Danny 12/19). Old links all 301 there: /people/<id>, /u/<id>,
// an old username (after a rename), other upper/lower case, and the id of an account that was merged into this one.
// No username yet (an old account that never picked one): /people/<id> stays its address.
// Hidden, banned, seed or unknown = the same 404 every way (no account lookups through these pages).
const personPath = d => `/people/${d.username || d.id}`;
async function personRoute(req, env, key) {
  const pick = 'SELECT id, merged_into FROM users';
  let row = /^[0-9]{1,10}$/.test(key) ? await env.DB.prepare(`${pick} WHERE id = ?`).bind(Number(key)).first()
    : (await env.DB.prepare(`${pick} WHERE username = ? COLLATE NOCASE`).bind(key).first())
      || await env.DB.prepare('SELECT u.id, u.merged_into FROM old_usernames x JOIN users u ON u.id = x.user_id WHERE x.username = ? COLLATE NOCASE').bind(key).first();
  if (row && row.merged_into) row = await env.DB.prepare(`${pick} WHERE id = ?`).bind(row.merged_into).first();   // one hop only
  const d = row && !row.merged_into ? await personData(env, row.id) : null;
  if (!d) return notFound(req, env);
  const canon = personPath(d);
  if (new URL(req.url).pathname !== canon) return new Response(null, { status: 301, headers: { location: canon, 'cache-control': 'no-store' } });
  return personPage(req, env, d);
}
async function personPage(req, env, d) {
  const payload = JSON.stringify({ person: d }).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const tpl = await env.ASSETS.fetch(new Request(new URL('/person-page', req.url)));
  const title = `${d.name} — DJ AppShare`, img = shareImg(env, d.avatar);
  const res = withShare(new HTMLRewriter()
    .on('title', { element(e) { e.setInnerContent(title); } })
    .on('script#data', { element(e) { e.setInnerContent(payload, { html: true }); } })
    .on('head', { element(e) { if (d.noindex) e.append('<meta name="robots" content="noindex">', { html: true }); } })
    .transform(tpl), env, { title, desc: /[A-Za-z0-9]/.test(d.line || '') ? `${d.line.replace(/[\s.!?]+$/, '')}. ${d.name} on DJ AppShare: apps built, apps added and wiki edits.` : `${d.name} on DJ AppShare: apps built, apps added and wiki edits.`,
    path: personPath(d), type: 'profile', img, imgAlt: `${d.name}'s photo`, small: true });
  const h = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };
  if (d.noindex) h['x-robots-tag'] = 'noindex';
  return new Response(res.body, { status: 200, headers: h });
}

// ---------- daily upkeep (cron): small batch per run, so every app gets checked about once a week ----------
async function linkAlive(url) {
  try {
    const r = await fetch(url, { method: 'GET', redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (compatible; DJAppShareLinkCheck/1.0; +https://www.djappshare.org)' }, signal: AbortSignal.timeout(12000) });
    r.body?.cancel();
    if (r.status === 404 || r.status === 410) return 'dead';
    return 'ok';                 // 5xx, 403, 429 = the site exists; don't flag
  } catch (e) {
    return /timeout|abort/i.test(String(e && e.name || e)) ? 'unknown' : 'dead'; // DNS/connection failure = dead; timeout = try again later
  }
}
async function upkeep(env) {
  const t = now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(t),
    env.DB.prepare('DELETE FROM login_tokens WHERE expires_at < ?').bind(t - DAY),
    env.DB.prepare('DELETE FROM oauth_states WHERE expires_at < ?').bind(t),
    env.DB.prepare('DELETE FROM rate WHERE ts < ?').bind(t - 2 * DAY),
  ]);
  const { results } = await env.DB.prepare('SELECT * FROM apps WHERE hidden != 2 AND (link_checked_at IS NULL OR link_checked_at < ?) ORDER BY link_checked_at ASC NULLS FIRST LIMIT 12').bind(t - 6 * DAY).all();
  for (const a of results) {
    try {
      let result = 'unknown';
      if (a.source === 'github' && a.repo) {
        try {
          const info = await githubInfo(env, a.repo, { light: true });
          await env.DB.prepare('UPDATE apps SET stars=?, release_tag=?, release_date=?, license=?, repo_updated=?, download_url=? WHERE id=?')
            .bind(info.stars, info.release_tag, info.release_date, info.license, info.updated, info.release_url || info.repo_url, a.id).run();
          result = 'ok';
        } catch (e) { result = e instanceof HttpError && (e.status === 404 || e.status === 400) ? 'dead' : 'unknown'; }
      } else if (a.website_url) {
        result = await linkAlive(a.website_url);
      }
      if (result === 'unknown') { await env.DB.prepare('UPDATE apps SET link_checked_at=? WHERE id=?').bind(now() - 5 * DAY, a.id).run(); continue; } // retry in ~1 day
      const fails = result === 'ok' ? 0 : a.link_fails + 1;
      const status = result === 'ok' ? 'ok' : (fails >= 2 ? 'dead' : a.link_status);
      await env.DB.prepare('UPDATE apps SET link_fails=?, link_status=?, link_checked_at=? WHERE id=?').bind(fails, status, now(), a.id).run();
    } catch (e) { console.error('upkeep', a.slug, e && e.message); }
  }
}

// ---------- GitHub stats (12/18) ----------
// For every app with a GitHub repo: downloads = the sum of download_count over ALL release files (every page
// of releases), stars, forks, latest release, last push. The daily cron refreshes them, oldest first.
// GitHub doesn't count clones or source-zip downloads, so "downloads" means release files only.
const STATS_EVERY = 20 * 3600;   // refreshed at most once a day
const STATS_BATCH = 150;         // apps per run
const STATS_CALLS = 600;         // GitHub calls per run (5,000 an hour allowed with the app's keys)
async function releaseDownloads(env, full) {
  let total = 0, calls = 0, count = 0;
  for (let page = 1; page <= 10; page++) {   // 1,000 releases max
    const rel = await gh(env, `/repos/${full}/releases?per_page=100&page=${page}`); calls++;
    if (rel === null && page === 1) break;   // repo gone: the caller handles it
    if (!Array.isArray(rel)) throw new Error('GitHub sent a bad releases page');   // never save a partial total
    count += rel.length;
    for (const r of rel) for (const x of r.assets || []) total += Math.max(0, Number(x.download_count) || 0);
    if (rel.length < 100) break;
  }
  return { total, calls, count };
}
async function refreshStats(env) {
  const t = now();
  const { results } = await env.DB.prepare(`SELECT id, slug, repo FROM apps WHERE source = 'github' AND repo IS NOT NULL AND hidden != 2
      AND (stats_at IS NULL OR stats_at < ?) ORDER BY stats_at ASC NULLS FIRST LIMIT ?`).bind(t - STATS_EVERY, STATS_BATCH).all();
  let calls = 0, done = 0;
  for (const a of results) {
    if (calls >= STATS_CALLS) break;
    try {
      const r = await gh(env, `/repos/${a.repo}`); calls++;
      if (!r || r.private) { await env.DB.prepare('UPDATE apps SET stats_at = ? WHERE id = ?').bind(t, a.id).run(); continue; } // gone: the link check marks it
      // 404 = no release (gh returns null); any other error skips this app and keeps its old numbers
      const [latest, dl] = await Promise.all([gh(env, `/repos/${r.full_name}/releases/latest`), releaseDownloads(env, r.full_name)]);
      calls += 1 + dl.calls;
      await env.DB.prepare('UPDATE apps SET stars = ?, forks = ?, downloads = ?, release_tag = ?, release_date = ?, repo_updated = ?, stats_at = ? WHERE id = ?')
        .bind(r.stargazers_count ?? null, r.forks_count ?? null, dl.total, latest ? clean(latest.tag_name, 40) : null, latest ? latest.published_at : null, r.pushed_at || null, now(), a.id).run();
      done++;
    } catch (e) {
      if (e instanceof HttpError && e.status === 503) { console.error('stats: GitHub rate limit, the rest wait for tomorrow'); break; }
      console.error('stats', a.slug, e && e.message);
      await env.DB.prepare('UPDATE apps SET stats_at = ? WHERE id = ?').bind(t, a.id).run().catch(() => {}); // try again tomorrow, not first in line
    }
  }
  console.log(`stats: ${done} of ${results.length} apps, ${calls} GitHub calls`);
  if (results.length && !done) console.error('stats: no app refreshed (check the GitHub keys and migrate-007)');
}

// ---------- local test hook ----------
// scripts/test-all.sh seeds and adjusts the dev server's own database through this (an outside
// `wrangler d1 execute --local` doesn't reach a running dev server). Four locks, all needed:
// DEV_SQL = a random key (32+ characters) that test-all.sh makes fresh for each run and the caller must send
// in x-dev-sql; DEV_LINKS=1; a local SITE_URL (the live one is https://www.djappshare.org; wrangler dev
// rewrites the request's host to the live route, so the local check is on SITE_URL, like the dev sign-in
// links); POST. Anything else gets the normal 404.
async function devSql(req, env) {
  const key = env.DEV_SQL || '';
  if (key.length < 32 || req.headers.get('x-dev-sql') !== key || env.DEV_LINKS !== '1' || !LOCAL_SITE.test(env.SITE_URL || '') || req.method !== 'POST') return err(404, 'Not found.');
  const b = await body(req);
  const list = Array.isArray(b.batch) ? b.batch : [b.sql];
  if (!list.length || list.some(q => typeof q !== 'string' || !q.trim())) fail(400, 'Send sql or batch.');
  const out = await env.DB.batch(list.map(q => env.DB.prepare(q)));
  return json({ ok: true, results: out.map(r => r.results || []) });
}

const MOVED = { 'mf3d-control': 'openpad' };

// ---------- router ----------
function sameOrigin(req, env) {
  const o = req.headers.get('origin');
  if (!o) return false;
  return o === new URL(req.url).origin || o === env.SITE_URL;
}

async function route(req, env, ctx) {
  const url = new URL(req.url);
  const p = url.pathname;
  const m = req.method;

  // djappshare.org -> www.djappshare.org (same path)
  // and http:// -> https:// (only when the site itself is https, so local dev on http still works)
  // 308 for writes so a POST stays a POST
  const siteHost = env.SITE_URL ? new URL(env.SITE_URL).hostname : '';
  if ((env.APEX_HOST && url.hostname === env.APEX_HOST) || (url.protocol === 'http:' && /^https:/.test(env.SITE_URL || '') && url.hostname === siteHost))
    return Response.redirect(env.SITE_URL + p + url.search, m === 'GET' || m === 'HEAD' ? 301 : 308);
  // the Worker runs first on every path (so the apex redirect above always fires); plain pages and files
  // go straight to the static assets, with no sign-in lookup. NEW WORKER ROUTES must live under
  // /api, /app, /img, /admin, /leaderboard, /people or /u, or add them to this test.
  // /popular (old "Most clicked" board) is now the Clicks switch on Top apps
  if (/^\/popular(\.html|\/)?$/.test(p) && (m === 'GET' || m === 'HEAD')) return new Response(null, { status: 301, headers: { location: '/leaderboard/apps?by=clicks', 'cache-control': 'public, max-age=3600' } });
  if (!/^\/(api|app|img|admin|leaderboard|people|u)(\/|$)/.test(p) && p !== '/admin.html') return staticAsset(req, env);
  if (p.startsWith('/img/') && m === 'GET') return serveImage(env, p.slice(5));
  if (p === '/api/auth/verify' && m === 'GET') return verifyPage(req);
  // leaderboard + people pages and their read-only APIs: no sign-in lookup, nothing per-user
  if (m === 'GET' || m === 'HEAD') {
    let lm;
    if (p === '/leaderboard' || p === '/leaderboard/') return shell(req, env, '/leaderboard-page', 'Leaderboard — DJ AppShare', 200,
      { desc: 'The DJ apps people like most on DJ AppShare, and the people who build them and keep the wiki going.', path: '/leaderboard' });
    if ((lm = p.match(/^\/leaderboard\/(apps|builders|contributors)\/?$/))) return shell(req, env, '/board-page', `${BOARD_TITLE[lm[1]]} — DJ AppShare`, 200,
      { desc: BOARD_DESC[lm[1]], path: `/leaderboard/${lm[1]}` });
    if (p === '/people' || p === '/people/') return shell(req, env, '/people-page', 'People — DJ AppShare', 200,
      { desc: 'Everyone who has built an app, added one, or fixed a page on DJ AppShare. A to Z, no ranks.', path: '/people' });
    if ((lm = p.match(/^\/(?:people|u)\/([A-Za-z0-9_-]{1,30})\/?$/))) return personRoute(req, env, lm[1]);
    if (p === '/api/leaderboard') return leaderboard(req, env, url);
    if ((lm = p.match(/^\/api\/leaderboard\/(apps|builders|contributors)$/))) return leaderboardFull(req, env, url, lm[1]);
    if (p === '/api/people') return cachedJson(req, env, '/api/people', () => people(env));
    if ((lm = p.match(/^\/api\/people\/(\d{1,10})$/))) return personApi(req, env, Number(lm[1]));
  }
  if (/^\/(leaderboard|people|u)(\/|$)/.test(p)) return notFound(req, env);

  if (m !== 'GET' && m !== 'HEAD' && !sameOrigin(req, env)) return err(403, 'Bad origin.');
  if (p === '/api/dev/sql') return devSql(req, env);

  const user = await currentUser(req, env);
  let mm;
  // banned accounts can read and sign out, nothing else (one gate for every write)
  if (user && user.banned && m !== 'GET' && m !== 'HEAD' && !p.startsWith('/api/auth/')) return err(403, BANNED);
  // the back end page: moderators only (the APIs check again on every call)
  if ((p === '/admin' || p === '/admin/' || p === '/admin.html') && m === 'GET') {
    if (!user || !user.mod || user.banned) { const nf = await env.ASSETS.fetch(new Request(new URL('/404', req.url))); return new Response(nf.body, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } }); }
    const page = await env.ASSETS.fetch(new Request(new URL('/admin', req.url)));
    return new Response(page.body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }

  // pages that moved (12/18: MF3D Control became OpenPad). Only while the old slug has no live page.
  if ((mm = p.match(/^\/(app|api\/apps)\/([a-z0-9-]{1,60})(\/history)?\/?$/)) && MOVED[mm[2]] && (m === 'GET' || m === 'HEAD')) {
    const old = await env.DB.prepare('SELECT hidden FROM apps WHERE slug = ?').bind(mm[2]).first();
    if (!old || old.hidden === 2) return Response.redirect(`${env.SITE_URL || url.origin}/${mm[1]}/${MOVED[mm[2]]}${mm[3] || ''}${url.search}`, 301);
  }
  if ((mm = p.match(/^\/app\/([a-z0-9-]{1,60})\/?$/)) && m === 'GET') return appPage(req, env, user, mm[1]);
  if ((mm = p.match(/^\/app\/([a-z0-9-]{1,60})\/history\/?$/)) && m === 'GET') return shell(req, env, '/history-page', 'Page history — DJ AppShare', 200,
    { desc: 'Every edit to this DJ AppShare page.', path: `/app/${mm[1]}/history` });

  if (p === '/api/me' && m === 'GET') return json(meJson(user, env));
  if (p === '/api/me/name' && m === 'POST') return setName(req, env, user);
  if (p === '/api/me/hide' && m === 'POST') return setHidden(req, env, user);
  if (p === '/api/me/profile' && m === 'POST') return saveProfile(req, env, user);
  if (p === '/api/me/photo' && m === 'POST') return savePhoto(req, env, user);
  if (p === '/api/me/photo/remove' && m === 'POST') return removePhoto(env, user);
  if (p === '/api/me/auto-photo' && m === 'POST') return setAutoPhoto(req, env, user);
  if (p === '/api/auth/email' && m === 'POST') return emailSignIn(req, env);
  if (p === '/api/auth/verify' && m === 'POST') return verifyPost(req, env, ctx);
  if (p === '/api/auth/github' && m === 'GET') return githubStart(req, env);
  if (p === '/api/auth/github/callback' && m === 'GET') return githubCallback(req, env);
  if (p === '/api/auth/google' && m === 'GET') return googleStart(req, env);
  if ((p === '/api/auth/google/callback/' || p === '/api/auth/google/callback') && m === 'GET') return googleCallback(req, env, ctx);
  if (p === '/api/auth/logout' && m === 'POST') return logout(req, env);

  if (p === '/api/github' && m === 'GET') {
    needUser(user);
    await rateLimit(env, 'gh:' + user.id, 30, 3600, 'Too many lookups. Try again in a bit.');
    return json(await githubInfo(env, url.searchParams.get('repo'), { store: r2Store(env, user) }));
  }
  if (p === '/api/website' && m === 'POST') return websiteFetch(req, env, user);
  if (p === '/api/upload' && m === 'POST') return upload(req, env, user);
  if (p === '/api/report' && m === 'POST') return report(req, env, user);
  if (p.startsWith('/api/admin/')) {
    needMod(user);                                   // every admin API: moderators and the admin only
    if (m === 'GET') {
      const fn = { '/api/admin/summary': adminSummary, '/api/admin/queue': adminQueue, '/api/admin/apps': adminApps, '/api/admin/users': adminUsers,
        '/api/admin/mods': adminMods, '/api/admin/edits': adminEdits, '/api/admin/log': adminLog }[p];
      if (fn) return fn(env, user, url);
    }
    if (p === '/api/admin/act' && m === 'POST') return adminAct(req, env, user);
    if (p === '/api/admin/user' && m === 'POST') return adminUser(req, env, user);
    return err(404, 'Not found.');
  }

  if (p === '/api/apps' && m === 'GET') return listApps(env, user);
  if (p === '/api/clicks/top' && m === 'GET') return topClicks(env, url);
  if (p === '/api/apps' && m === 'POST') return createApp(req, env, user);
  if ((mm = p.match(/^\/api\/apps\/([a-z0-9-]{1,60})$/))) {
    if (m === 'GET') { const d = await appDetail(env, user, mm[1]); return d ? json({ app: d }) : err(404, 'Not found.'); }
    if (m === 'PUT') return editApp(req, env, user, mm[1]);
    if (m === 'DELETE') return removeApp(env, user, mm[1]);
  }
  if ((mm = p.match(/^\/api\/apps\/([a-z0-9-]{1,60})\/(vote|claim|unclaim|comments|videos)$/)) && m === 'POST') {
    const [, slug, what] = mm;
    if (what === 'vote') return vote(env, user, slug);
    if (what === 'claim') return claim(env, user, slug);
    if (what === 'unclaim') return unclaim(env, user, slug);
    if (what === 'comments') return addComment(req, env, user, slug);
    if (what === 'videos') return addVideo(req, env, user, slug);
  }
  if ((mm = p.match(/^\/api\/apps\/([a-z0-9-]{1,60})\/click$/)) && m === 'POST') return countClick(req, env, mm[1]);
  if ((mm = p.match(/^\/api\/apps\/([a-z0-9-]{1,60})\/github-pictures$/)) && m === 'POST') return refreshPictures(env, user, mm[1]);
  if ((mm = p.match(/^\/api\/apps\/([a-z0-9-]{1,60})\/revert$/)) && m === 'POST') return revert(req, env, user, mm[1]);
  if ((mm = p.match(/^\/api\/apps\/([a-z0-9-]{1,60})\/history$/)) && m === 'GET') return history(env, user, mm[1]);
  if ((mm = p.match(/^\/api\/comments\/(\d+)$/)) && m === 'DELETE') return deleteComment(env, user, Number(mm[1]));
  if ((mm = p.match(/^\/api\/videos\/(\d+)$/)) && m === 'DELETE') return deleteVideo(env, user, Number(mm[1]));

  if (p.startsWith('/api/')) return err(404, 'Not found.');
  return env.ASSETS.fetch(req);
}

// public/_headers may not apply to assets the Worker serves, so set the same headers here
async function staticAsset(req, env) {
  const r = await env.ASSETS.fetch(req);
  const res = new Response(r.body, r);
  const p = new URL(req.url).pathname;
  if (res.status === 200 && (p.startsWith('/js/') || p === '/style.css') && !res.headers.get('cache-control')) res.headers.set('cache-control', 'public, max-age=300');
  res.headers.set('x-content-type-options', 'nosniff');
  res.headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  if ((res.status === 200 || res.status === 404) && (res.headers.get('content-type') || '').includes('text/html')) {
    const key = p.replace(/\.html$/, '').replace(/\/+$/, '').replace(/^\/index$/, '') || '/';
    const page = res.status === 200 && STATIC_SHARE[key];
    return withShare(res, env, page ? { ...page, path: key } : { title: res.status === 404 ? 'Not found — DJ AppShare' : SITE_NAME, path: null });   // keeps status + headers, drops content-length
  }
  return res;
}

const PAGE_CSP = "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' https: data:; connect-src 'self' https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

export default {
  async fetch(req, env, ctx) {
    let res;
    try {
      res = await route(req, env, ctx);
    } catch (e) {
      if (e instanceof HttpError) res = err(e.status, e.message);
      else { console.error(e && e.stack || e); res = err(500, 'Something broke. Try again.'); }
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/html')) {
      res = new Response(res.body, res);
      res.headers.set('content-security-policy', PAGE_CSP);
      res.headers.set('x-content-type-options', 'nosniff');
      res.headers.set('referrer-policy', 'strict-origin-when-cross-origin');
    }
    // HTTPS only from now on in this browser (1 day to start; raise once it's been fine for a while)
    if (new URL(req.url).protocol === 'https:' && /^https:/.test(env.SITE_URL || '')) {
      res = new Response(res.body, res);
      res.headers.set('strict-transport-security', 'max-age=86400');
    }
    return res;
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(Promise.allSettled([upkeep(env), refreshStats(env), sweepPictures(env), sweepClearedPhotos(env), sweepGravatars(env)]).then(rs => rs.forEach((r, i) => {
      if (r.status === 'rejected') console.error(['upkeep', 'refreshStats', 'sweepPictures', 'sweepClearedPhotos', 'sweepGravatars'][i] + ' failed:', r.reason && (r.reason.stack || r.reason.message || r.reason));
    })));
  },
};
