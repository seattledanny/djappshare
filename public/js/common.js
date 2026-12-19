// DJ AppShare — shared bits: api, header, sign-in, theme toggle, toasts, motion helpers.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// only http(s) links ever reach an href
export function safeUrl(u) {
  try { const x = new URL(u, location.origin); return (x.protocol === 'https:' || x.protocol === 'http:') ? x.href : '#'; } catch { return '#'; }
}
export function host(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }

export async function api(path, opts = {}) {
  const o = { credentials: 'same-origin', ...opts, headers: { ...(opts.headers || {}) } };
  if (o.body && !(o.body instanceof FormData) && typeof o.body !== 'string') { o.body = JSON.stringify(o.body); o.headers['content-type'] = 'application/json'; }
  const r = await fetch(path, o);
  let data = {};
  try { data = await r.json(); } catch { }
  if (!r.ok) { const e = new Error(data.error || 'Something broke. Try again.'); e.status = r.status; e.data = data; throw e; }
  return data;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(v, short = false) {
  if (!v) return '';
  const d = typeof v === 'number' ? new Date(v * 1000) : new Date(v);
  if (isNaN(d)) return '';
  return short ? `${MON[d.getMonth()]} ${d.getDate()}` : `${MON[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}
export function ago(sec) {
  const s = Math.max(0, Date.now() / 1000 - sec);
  if (s < 60) return 'just now';
  if (s < 3600) { const m = Math.floor(s / 60); return `${m} min ago`; }
  if (s < 86400) { const h = Math.floor(s / 3600); return `${h} hour${h > 1 ? 's' : ''} ago`; }
  const d = Math.floor(s / 86400);
  if (d < 7) return `${d} day${d > 1 ? 's' : ''} ago`;
  if (d < 30) { const w = Math.floor(d / 7); return `${w} week${w > 1 ? 's' : ''} ago`; }
  return fmtDate(sec);
}
// Status badge (Danny 12/18): Released = no badge; Beta = a big work in progress.
// GitHub stats (12/18): 12400 -> 12.4k
export function compact(n) {
  n = Number(n) || 0;
  if (n < 1000) return String(n);
  const [d, s] = n < 1e6 ? [1e3, 'k'] : n < 1e9 ? [1e6, 'M'] : [1e9, 'B'];
  const v = n / d;
  return (v < 10 ? Math.floor(v * 10) / 10 : Math.floor(v)).toString().replace(/\.0$/, '') + s;
}
export const GH_NOTE = 'Downloads = release files on GitHub. GitHub doesn\u2019t count clones or source-zip downloads.';
// '↓ 12.4k · ★ 830' for list cards; '' for website apps or before the first refresh
export function ghStats(a) {
  if (!a || a.source !== 'github') return '';
  const bits = [], said = [];
  if (a.downloads > 0) { bits.push(`↓ ${compact(a.downloads)}`); said.push(`${Number(a.downloads).toLocaleString('en-US')} downloads`); }
  if (a.stars != null) { bits.push(`★ ${compact(a.stars)}`); said.push(`${Number(a.stars).toLocaleString('en-US')} GitHub stars`); }
  if (!bits.length) return '';
  return `<span class="ghs" title="${a.downloads > 0 ? GH_NOTE : 'GitHub stars'}"><span class="sr">${said.join(', ')}</span><span aria-hidden="true">${bits.join(' · ')}</span></span>`;
}
export const betaBadge = a => a && a.status === 'beta' ? '<span class="beta" title="A big work in progress">Beta</span>' : '';
// One-choice pick (role=radio buttons in a .picks.one group): arrows + click, calls onPick(value).
export function wireRadio(group, onPick) {
  const btns = $$('[role="radio"]', group);
  const pick = (b, focus) => { btns.forEach(x => { x.setAttribute('aria-checked', String(x === b)); x.tabIndex = x === b ? 0 : -1; }); if (focus) b.focus(); onPick && onPick(b.dataset.v); };
  btns.forEach((b, i) => {
    b.tabIndex = b.getAttribute('aria-checked') === 'true' ? 0 : -1;
    b.onclick = () => pick(b);
    b.onkeydown = e => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (d) { e.preventDefault(); pick(btns[(i + d + btns.length) % btns.length], true); } };
  });
}
export const radioValue = group => (($$('[role="radio"]', group).find(b => b.getAttribute('aria-checked') === 'true')) || {}).dataset?.v;
export const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;

let toastTimer;
export function toast(msg) {
  let t = $('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.textContent = msg;
  t.style.animation = 'none'; t.offsetHeight; t.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), msg.length > 90 ? 6500 : 3200);   // long messages stay up long enough to read
}

// fade + rise, staggered. Nothing if reduced motion.
// Rows are visible by default; only the first few get a short fade-in.
export function stagger(els, { step = 40, count = 6, y = 6 } = {}) {
  if (reduced() || !els.length || !els[0].animate) return;
  els.slice(0, count).forEach((el, i) => el.animate(
    [{ opacity: 0, transform: `translateY(${y}px)` }, { opacity: 1, transform: 'none' }],
    { duration: 200, delay: i * step, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' }
  ));
}
export function bump(btn, n) {
  if (reduced() || !btn.animate) return;
  btn.animate([{ transform: 'scale(1)' }, { transform: 'scale(.9)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 320, easing: 'ease-out' });
  if (n) n.animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-4px)', opacity: .4 }, { transform: 'translateY(0)', opacity: 1 }], { duration: 300, easing: 'ease-out' });
}
export function reveal(el) {
  if (reduced() || !el.animate) return;
  el.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2,.8,.3,1)' });
}

// ---------- icons ----------
export const ICONS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">
<symbol id="gh" viewBox="0 0 16 16"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></symbol>
<symbol id="globe" viewBox="0 0 16 16"><g fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="6.5"/><path d="M1.5 8h13M8 1.5c2 2 2.8 4.2 2.8 6.5S10 12.5 8 14.5M8 1.5C6 3.5 5.2 5.7 5.2 8S6 12.5 8 14.5"/></g></symbol>
<symbol id="fb" viewBox="0 0 16 16"><path fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" d="M9.6 14.5V9.2h2l.3-2.3H9.6V5.5c0-.7.3-1.1 1.1-1.1h1.3V2.3a16 16 0 0 0-1.8-.1c-1.8 0-3 1.1-3 3.1v1.6H5.2v2.3h2v5.3"/></symbol>
<symbol id="ig" viewBox="0 0 16 16"><g fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.7" y="1.7" width="12.6" height="12.6" rx="3.6"/><circle cx="8" cy="8" r="3"/></g><circle cx="11.9" cy="4.1" r=".9" fill="currentColor"/></symbol>
<symbol id="branch" viewBox="0 0 16 16"><g fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="4.5" cy="3.5" r="1.7"/><circle cx="4.5" cy="12.5" r="1.7"/><circle cx="11.5" cy="5.5" r="1.7"/><path d="M4.5 5.2v5.6M11.5 7.2c0 2.6-2.4 3-7 3.6"/></g></symbol>
<symbol id="warn" viewBox="0 0 16 16"><g fill="none" stroke="currentColor" stroke-width="1.5"><path d="M8 1.8 15 14H1z" stroke-linejoin="round"/><path d="M8 6.3v3.6M8 11.6v.4"/></g></symbol>
<symbol id="check" viewBox="0 0 16 16"><path fill="none" stroke="currentColor" stroke-width="2" d="M3 8.5l3 3 7-7"/></symbol>
<symbol id="play" viewBox="0 0 16 16"><path fill="currentColor" d="M3 1.5v13L14.5 8z"/></symbol>
<symbol id="star" viewBox="0 0 16 16"><path fill="currentColor" d="M8 1.3l2 4.2 4.6.6-3.4 3.2.9 4.6L8 11.6l-4.1 2.3.9-4.6L1.4 6.1 6 5.5z"/></symbol>
<symbol id="tagi" viewBox="0 0 16 16"><path fill="none" stroke="currentColor" stroke-width="1.4" d="M1.5 8.6V2.2c0-.4.3-.7.7-.7h6.4l6 6-7.1 7.1z"/><circle cx="5" cy="5" r="1.2" fill="currentColor"/></symbol>
<symbol id="clock" viewBox="0 0 16 16"><g fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="6.5"/><path d="M8 4.5V8l2.5 1.5"/></g></symbol>
<symbol id="lock" viewBox="0 0 16 16"><g fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="7" width="10" height="7.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></g></symbol>
<symbol id="heart" viewBox="0 0 16 16"><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" d="M8 14s-5.8-3.5-5.8-7.6A3.1 3.1 0 0 1 8 4.6a3.1 3.1 0 0 1 5.8 1.8C13.8 10.5 8 14 8 14z"/></symbol>
<symbol id="pen" viewBox="0 0 16 16"><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" d="M10.8 2.2l3 3L5.5 13.5 2 14l.5-3.5z"/></symbol>
<symbol id="sun" viewBox="0 0 16 16"><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="3"/><path d="M8 1v1.6M8 13.4V15M1 8h1.6M13.4 8H15M3 3l1.1 1.1M11.9 11.9 13 13M3 13l1.1-1.1M11.9 4.1 13 3"/></g></symbol>
<symbol id="moon" viewBox="0 0 16 16"><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" d="M13.6 10.2A6 6 0 0 1 5.8 2.4a6 6 0 1 0 7.8 7.8z"/></symbol>
</svg>`;
export const UP = '<svg viewBox="0 0 14 14"><path d="M7 2 13 11H1z" fill="currentColor"/></svg>';

// ---------- state ----------
export const state = { me: { user: null, github: false } };
export const signedIn = () => !!state.me.user;

// ---------- header ----------
function headerHtml(opts) {
  const search = opts.search === false ? '' : `
    <form class="search" role="search" action="/" id="topsearch">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="7" cy="7" r="5"/><path d="m11 11 3.5 3.5"/></svg>
      <label class="sr" for="q">Search apps</label>
      <input id="q" name="q" type="search" placeholder="Search apps, tags, builders" autocomplete="off">
    </form>`;
  return `<div class="wrap">
    <a class="mark" href="/"><i></i>DJ AppShare<span class="wikitag">wiki</span></a>
    ${search}
    <nav class="mainnav" aria-label="Main">${navLinks(false)}</nav>
    <span class="grow"></span>
    <button class="themebtn" type="button" id="themebtn" aria-label="Switch to dark mode" title="Light / dark">
      <svg class="moon"><use href="#moon"/></svg><svg class="sun"><use href="#sun"/></svg><span class="rainic" aria-hidden="true">ア</span>
    </button>
    <span id="who"></span>
    ${opts.cancel ? '<a class="btn ghost" href="/">Cancel</a>' : '<a class="btn primary" href="/submit">Share<span class="hide-s">&nbsp;an app</span></a>'}
  </div>
  <nav class="subnav" aria-label="Main (small screens)"><div class="wrap">${navLinks(true)}</div></nav>`;
}
// Leaderboard + People (12/18). The top bar shows them after the search; at 820 px and under, a slim row under the top bar adds Apps.
function navLinks(withApps) {
  const p = location.pathname;
  const cur = p === '/' ? 'apps' : /^\/leaderboard(\/|$)/.test(p) ? 'board' : /^\/(people|u)(\/|$)/.test(p) ? 'people' : '';
  const a = (k, href, t) => `<a href="${href}"${cur === k ? ' aria-current="page"' : ''}>${t}</a>`;
  return (withApps ? a('apps', '/', 'Apps') : '') + a('board', '/leaderboard', 'Leaderboard') + a('people', '/people', 'People');
}

let menuCloser = null;
function renderWho() {
  const el = $('#who');
  if (!el) return;
  const u = state.me.user;
  if (!u) { el.innerHTML = '<a class="btn ghost hide-m" href="#signin">Sign in</a>'; return; }
  el.className = 'menu';
  el.innerHTML = `<button class="btn ghost" type="button" aria-haspopup="true" aria-expanded="false">${esc(u.name || 'Account')}</button>
    <div class="pop" hidden>
      <small>Signed in${u.github_login ? ' with GitHub' : ' by email'}</small>
      ${u.github_login || !state.me.github ? '' : '<a href="/api/auth/github?next=' + encodeURIComponent(location.pathname) + '">Connect GitHub</a>'}
      ${u.mod ? '<a href="/admin">Back end</a>' : ''}
      ${u.banned ? '<small>Your account is read-only.</small>' : ''}
      <button type="button" data-act="profile">Edit profile</button>
      <button type="button" data-act="name">Change name</button>
      <button type="button" data-act="hide" aria-pressed="${!!u.hidden}">${u.hidden ? 'Show me in People' : 'Hide me from People'}</button>
      <button type="button" data-act="out">Sign out</button>
    </div>`;
  const btn = el.querySelector('button'), pop = el.querySelector('.pop');
  btn.onclick = e => { e.stopPropagation(); pop.hidden = !pop.hidden; btn.setAttribute('aria-expanded', String(!pop.hidden)); };
  // one document listener for the menu, however often the menu is redrawn
  if (!menuCloser) { menuCloser = () => { const p = $('#who .pop'), b = $('#who > button'); if (p) p.hidden = true; if (b) b.setAttribute('aria-expanded', 'false'); }; document.addEventListener('click', menuCloser); }
  pop.querySelector('[data-act="out"]').onclick = async () => { await api('/api/auth/logout', { method: 'POST' }).catch(() => { }); location.reload(); };
  pop.querySelector('[data-act="name"]').onclick = () => openName(true);
  pop.querySelector('[data-act="profile"]').onclick = () => openProfile();
  // Hide me from People (Danny 12/18): off People, no person page, "someone" on the boards
  pop.querySelector('[data-act="hide"]').onclick = async () => {
    try {
      const r = await api('/api/me/hide', { method: 'POST', body: { hide: !u.hidden } });
      u.hidden = r.hide; renderWho();
      toast(r.hide ? 'Hidden. You\u2019re off People and show as \u201csomeone\u201d on the boards (can take 5 minutes). Apps you built still show their Built by name.' : 'You\u2019re back on People and the boards (can take 5 minutes).');
    } catch (x) { toast(x.message); }
  };
}

// The theme button cycles rain (default) -> light -> dark -> rain (Danny 12/18). Label + icon = what the next click gives.
// The icon (data-look) follows the look we're heading to, set on click before the fade lands.
function syncThemeLabel() {
  const b = $('#themebtn');
  if (!b) return;
  const l = look || currentLook();
  b.setAttribute('aria-label', 'Switch to ' + (l === 'rain' ? 'light mode' : l === 'light' ? 'dark mode' : 'the rain theme'));
  b.title = 'Rain / light / dark';
  b.setAttribute('data-look', l);
}

// ---------- sign-in dialog ----------
const SIGNIN = () => `<div class="scrim" id="signin" hidden>
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="st">
    <h2 id="st">Sign in</h2>
    <p>You need an account to add or edit apps, vote or comment. Reading is open to everyone.</p>
    <div class="oauth">
      ${state.me.github
        ? `<a class="btn gh" id="ghbtn" href="/api/auth/github"><svg viewBox="0 0 16 16"><use href="#gh"/></svg>Continue with GitHub</a>`
        : `<span class="btn gh" aria-disabled="true"><svg viewBox="0 0 16 16"><use href="#gh"/></svg>Continue with GitHub</span>`}
    </div>
    <p style="margin:calc(-1 * var(--s2)) 0 var(--s4);font-size:13px;color:var(--ink-3)">${state.me.github
      ? 'Built something on GitHub? Sign in with that account and you can claim your apps.'
      : 'GitHub sign-in is coming very soon. Email works now.'}</p>
    <div class="or">or</div>
    <form id="emailform" novalidate>
      <div class="field" style="margin-bottom:var(--s3)">
        <label for="em">Email</label>
        <input id="em" type="email" autocomplete="email" placeholder="you@example.com" required>
      </div>
      <button class="btn primary big" style="width:100%" type="submit">Email me a sign-in link</button>
      <p class="formerr" id="emerr"></p>
    </form>
    <p style="margin:var(--s3) 0 0;font-size:13px;color:var(--ink-3)">No password. We never show your email.</p>
  </div>
</div>`;

const NAME = `<div class="scrim" id="namebox" hidden>
  <form class="dialog" role="dialog" aria-modal="true" aria-labelledby="nt" novalidate>
    <h2 id="nt">Pick a name</h2>
    <p>This shows next to what you share and say. Not your email.</p>
    <div class="field" style="margin-bottom:var(--s3)">
      <label for="nm">Name</label>
      <input id="nm" maxlength="30" autocomplete="nickname" placeholder="djkaylee" required>
    </div>
    <p class="formerr" id="nmerr"></p>
    <div class="row"><button class="btn" type="button" id="nmcancel">Later</button><button class="btn primary" type="submit">Save</button></div>
  </form>
</div>`;

let lastFocus = null;
export function openDialog(el) {
  lastFocus = document.activeElement;
  el.hidden = false;
  const f = el.querySelector('input:not([type=hidden]):not([type=radio]):not(.sr), textarea, select, button, a[href]');
  setTimeout(() => f && f.focus(), 30);
}
export function closeDialog(el) {
  el.hidden = true;
  if (location.hash === '#' + el.id) history.replaceState(null, '', location.pathname + location.search);
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}
function wireDialog(el) {
  el.addEventListener('click', e => { if (e.target === el) closeDialog(el); });
  el.addEventListener('keydown', e => { if (e.key === 'Escape') closeDialog(el); });
}

export function openSignin() {
  const si = $('#signin');
  const gh = $('#ghbtn', si);
  if (gh) gh.href = '/api/auth/github?next=' + encodeURIComponent(location.pathname + location.search);
  openDialog(si);
}

function wireSignin() {
  const si = $('#signin');
  wireDialog(si);
  $('#emailform').onsubmit = async e => {
    e.preventDefault();
    const em = $('#em').value.trim(), errEl = $('#emerr'), btn = e.target.querySelector('button');
    errEl.textContent = '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { errEl.textContent = 'That email doesn\'t look right.'; return; }
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const r = await api('/api/auth/email', { method: 'POST', body: { email: em, next: location.pathname + location.search } });
      e.target.outerHTML = `<div class="sent" role="status"><b>Check your email.</b>We sent a sign-in link to ${esc(em)}. It works once and runs out in 15 minutes.${r.dev ? `<br><a class="devlink" href="${esc(r.dev)}">${esc(r.dev)}</a>` : ''}</div>`;
      reveal($('.sent', si));
    } catch (x) {
      errEl.textContent = x.message; btn.disabled = false; btn.textContent = 'Email me a sign-in link';
    }
  };
}

export function openName(force) {
  const nb = $('#namebox');
  $('#nm').value = (state.me.user && state.me.user.name) || '';
  $('#nmcancel').hidden = !force && false;
  openDialog(nb);
}
function wireName() {
  const nb = $('#namebox');
  wireDialog(nb);
  $('#nmcancel').onclick = () => closeDialog(nb);
  nb.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    try {
      const r = await api('/api/me/name', { method: 'POST', body: { name: $('#nm').value.trim() } });
      state.me.user.name = r.name; state.me.user.needs_name = false;
      closeDialog(nb); renderWho(); toast('Saved.');
      document.dispatchEvent(new CustomEvent('named'));
    } catch (x) { $('#nmerr').textContent = x.message; }
  };
}


// ---------- Edit profile (Danny 12/18) ----------
// Photo: cropped to a square from the middle and shrunk to 256 px here, sent as a JPEG (the server strips any
// metadata again). Heading 60, description 280, one Facebook OR Instagram link, a website (https).
const PROFILE_BOX = `<div class="scrim" id="profbox" hidden>
  <form class="dialog" role="dialog" aria-modal="true" aria-labelledby="pft" novalidate>
    <h2 id="pft">Edit profile</h2>
    <p>Shows on your page in People and in the Built by box of apps you claimed. Everything is optional.</p>
    <div class="pfphoto">
      <span class="avi pfprev" id="pfprev" aria-hidden="true"></span>
      <div class="pfbtns">
        <button class="btn" type="button" id="pfpick">Choose a photo</button>
        <button class="linkbtn" type="button" id="pfclear">Remove photo</button>
        <input type="file" id="pffile" accept="image/jpeg,image/png,image/webp" hidden>
        <span class="hint" id="pfhint">Cropped to a square. Camera and location data removed.</span>
      </div>
    </div>
    <div class="field"><label for="pfhead">Heading <span class="hint">optional</span></label>
      <input id="pfhead" maxlength="60" placeholder="Wedding DJ in Seattle. I build tools for my gigs.">
      <span class="hint count" data-for="pfhead"></span></div>
    <div class="field"><label for="pfbio">About you <span class="hint">optional</span></label>
      <textarea id="pfbio" rows="4" maxlength="280" placeholder="A few lines: what you play, what you build, what you're into."></textarea>
      <span class="hint count" data-for="pfbio"></span></div>
    <div class="pair pflinks">
      <div class="field"><label for="pfsocial">Facebook / Instagram</label><input id="pfsocial" type="url" inputmode="url" placeholder="https://instagram.com/yourname"></div>
      <div class="field"><label for="pfsite">Website</label><input id="pfsite" type="url" inputmode="url" placeholder="https://"></div>
    </div>
    <p class="formerr" id="pferr"></p>
    <div class="row pfrow"><button class="btn" type="button" id="pfcancel">Cancel</button><button class="btn primary" type="submit" id="pfsave">Save</button></div>
  </form>
</div>`;
let pf = null;   // pf.photo: undefined = unchanged, Blob = new photo, null = take it off
function pfPreview(src) {
  const el = $('#pfprev'), u = state.me.user;
  el.innerHTML = src ? `<img src="${esc(src)}" alt="">` : esc((u.name || '?').replace(/^dj\s+/i, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?');
  el.classList.toggle('pic', !!src);
  $('#pfclear').hidden = !src;
}
// show a save error under the field it's about (red border, read out by screen readers)
const pfFieldFor = m => /website/i.test(m) ? 'pfsite' : /facebook|instagram/i.test(m) ? 'pfsocial' : /heading/i.test(m) ? 'pfhead' : /description/i.test(m) ? 'pfbio' : null;
function pfMark(id, msg) {
  const err = $('#pferr');
  for (const el of document.querySelectorAll('#profbox [aria-invalid]')) { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); }
  err.textContent = msg;
  const f = id && $('#' + id);
  if (f && msg) { f.setAttribute('aria-invalid', 'true'); f.setAttribute('aria-describedby', 'pferr'); f.closest('.field').append(err); f.focus(); }
  else $('#profbox .pfrow').before(err);
}
function pfCount() {
  for (const c of document.querySelectorAll('#profbox .count')) { const f = document.getElementById(c.dataset.for); c.textContent = `${f.value.length} / ${f.maxLength}`; }
}
// square crop from the middle, max 256 px, JPEG. A canvas re-encode drops every metadata block.
async function squarePhoto(file) {
  let img;
  try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    img = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = r.result; }; r.onerror = no; r.readAsDataURL(file); })
      .catch(() => null);
  }
  if (!img) throw new Error('We can’t read that picture. Try a JPG or PNG.');
  const w = img.width, h = img.height, side = Math.min(w, h);
  if (side < 64) throw new Error('That picture is too small. Use one at least 64 pixels wide.');
  const out = Math.min(256, side), c = document.createElement('canvas'); c.width = c.height = out;
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.fillStyle = '#fff'; x.fillRect(0, 0, out, out);
  x.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, out, out);
  const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.86));
  if (!blob) throw new Error('We can’t read that picture. Try a JPG or PNG.');
  return { blob, url: c.toDataURL('image/jpeg', 0.86) };
}
export function openProfile() {
  if (!requireUser()) return;
  if (!$('#profbox')) { document.body.insertAdjacentHTML('beforeend', PROFILE_BOX); wireProfile(); }
  const p = state.me.user.profile || {};
  pf = { photo: undefined };
  $('#pfhead').value = p.heading || ''; $('#pfbio').value = p.bio || ''; $('#pfsocial').value = p.social_url || ''; $('#pfsite').value = p.site_url || '';
  const locked = !!state.me.user.photo_locked;
  pfMark(null, ''); $('#pfhint').textContent = locked ? 'A moderator took down your photo, so you can’t add a new one for now.' : 'Cropped to a square. Camera and location data removed.';
  $('#pfpick').hidden = locked;
  pfPreview(p.photo); pfCount();
  openDialog($('#profbox'));
}
function wireProfile() {
  const box = $('#profbox');
  wireDialog(box);
  $('#pfcancel').onclick = () => closeDialog(box);
  $('#pfpick').onclick = () => $('#pffile').click();
  $('#pfclear').onclick = () => { pf.photo = null; pfPreview(null); $('#pfpick').focus(); };
  $('#pffile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    pfMark(null, '');
    if (f.size > 20 * 1024 * 1024) { pfMark(null, 'That picture is over 20 MB.'); return; }
    try { const r = await squarePhoto(f); pf.photo = r.blob; pfPreview(r.url); $('#pfhint').textContent = 'New photo. Press Save to keep it.'; }
    catch (x) { pfMark(null, x.message); }
  };
  for (const id of ['pfhead', 'pfbio']) $('#' + id).addEventListener('input', pfCount);
  for (const id of ['pfhead', 'pfbio', 'pfsocial', 'pfsite']) $('#' + id).addEventListener('input', e => { if (e.target.hasAttribute('aria-invalid')) pfMark(null, ''); });
  box.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const btn = $('#pfsave'); btn.disabled = true; pfMark(null, '');
    try {
      const u = state.me.user, p = { ...(u.profile || {}) };
      if (pf.photo) { const fd = new FormData(); fd.append('file', pf.photo, 'photo.jpg'); p.photo = (await api('/api/me/photo', { method: 'POST', body: fd })).photo; }
      else if (pf.photo === null && p.photo) { await api('/api/me/photo/remove', { method: 'POST', body: {} }); p.photo = null; }
      pf.photo = undefined;
      u.profile = { ...(u.profile || {}), photo: p.photo || null };   // the photo step is done even if the text save below fails
      const r = await api('/api/me/profile', { method: 'POST', body: { heading: $('#pfhead').value, bio: $('#pfbio').value, social_url: $('#pfsocial').value, site_url: $('#pfsite').value } });
      u.profile = { ...r.profile, photo: p.photo || null };
      closeDialog(box);
      toast('Saved. Your page shows it now; the boards catch up within 5 minutes.');
      document.dispatchEvent(new CustomEvent('profile-saved'));
    } catch (x) { pfMark(pfFieldFor(x.message), x.message); }
    finally { btn.disabled = false; }
  };
}

// Call before doing anything that needs an account. Returns true if ready.
export function requireUser() {
  if (!state.me.user) { openSignin(); return false; }
  if (state.me.user.needs_name) { openName(); return false; }
  return true;
}

function hashDialogs() {
  if (location.hash === '#signin' && !state.me.user) openSignin();
}

// ---------- final polish (Sloane 12/18): intro cascade, fun theme (code rain), pill switch ----------
const EASE = 'cubic-bezier(.2,.8,.2,1)'; // Sw1tcher's dropdown ease
const root = document.documentElement;
function rise(el, delay, y, dur) {
  if (!el || !el.animate) return;
  el.animate([{ opacity: 0, transform: `translateY(${y}px)` }, { opacity: 1, transform: 'none' }],
    { duration: dur, delay, easing: EASE, fill: 'backwards' });
}
// Once per visit (theme.js adds .intro-pending; never with reduced motion). Call it right after
// the page's first content render, in the same task, so nothing flashes. Returns true if it ran.
export function intro() {
  if (!root.classList.contains('intro-pending')) return false;
  try { sessionStorage.setItem('djas-intro', '1'); } catch { }
  $$('.top .wrap > *').forEach((el, i) => rise(el, i * 24, -6, 260));
  const blocks = $$('main > *').filter(el => !el.matches('.layout'));
  blocks.concat($$('main > .layout > aside')).forEach((el, i) => rise(el, 90 + i * 40, 10, 360));
  $$('.listhead').forEach(el => rise(el, 150, 8, 320));
  $$('.apps > li').slice(0, 10).forEach((el, i) => rise(el, 180 + i * 28, 14, 380));
  root.classList.remove('intro-pending'); // fill:'backwards' holds the first frame, so no flash
  return true;
}

// Code rain: canvas #rain behind main + footer. Pauses when the tab is hidden; one still frame for reduced motion.
const Rain = (() => {
  let c, x, cols = [], W = 0, H = 0, bg = '', body = '', head = '', fs = 16, step = 1, raf = 0, last = 0, on = false, FRAME = 55; // ~18 fps
  const GLYPHS = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン0123456789<>/=+*:;$#';
  const css = n => getComputedStyle(root).getPropertyValue(n).trim();
  const pick = () => GLYPHS[(Math.random() * GLYPHS.length) | 0];
  function ensure() {
    if (c) return;
    c = document.createElement('canvas'); c.id = 'rain'; c.setAttribute('aria-hidden', 'true'); document.body.prepend(c);
    x = c.getContext('2d', { alpha: false });
    let t; addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => { if (on) { size(innerWidth === W); paintStill(); } }, 150); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else if (on) start(); });
  }
  // keep = same width (a phone URL bar showing/hiding): new canvas height, same columns, so the rain doesn't restart
  function size(keep) {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = innerWidth; H = innerHeight;
    c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    const phone = W < 700;
    fs = phone ? 14 : 16; step = phone ? 2 : 1; FRAME = phone ? 66 : 55; // phones: half the columns, ~15 fps
    if (!keep || !cols.length) { cols = []; for (let i = 0; i < Math.ceil(W / fs); i++) cols.push(Math.floor(Math.random() * -H / fs)); }
    bg = css('--paper'); body = css('--rain'); head = css('--rain-head');
    x.globalAlpha = 1; x.fillStyle = bg; x.fillRect(0, 0, W, H);
  }
  function tick() {
    x.globalAlpha = 0.2; x.fillStyle = bg; x.fillRect(0, 0, W, H); // the fade makes the trails
    x.font = `500 ${fs}px "Geist Mono", ui-monospace, monospace`;
    for (let i = 0; i < cols.length; i += step) {
      const y = cols[i];
      if (y >= 0) {
        x.globalAlpha = 0.55; x.fillStyle = body; x.fillText(pick(), i * fs, (y - 1) * fs);
        x.globalAlpha = 0.8; x.fillStyle = head; x.fillText(pick(), i * fs, y * fs);
      }
      cols[i] = (y * fs > H && Math.random() > 0.975) ? Math.floor(Math.random() * -20) : y + 1;
    }
    x.globalAlpha = 1;
  }
  function loop(t) { raf = requestAnimationFrame(loop); if (t - last < FRAME) return; last = t; tick(); }
  function start() { if (raf || reduced()) return; raf = requestAnimationFrame(loop); }
  function stop() { cancelAnimationFrame(raf); raf = 0; }
  function paintStill() { if (!reduced()) return; for (let k = 0; k < Math.ceil(H / fs) * 0.8; k++) tick(); }
  return {
    on() { ensure(); if (!x) return; on = true; size(); if (reduced()) paintStill(); else start(); },
    off() { on = false; stop(); },
  };
})();

const FONT_URL = 'https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400;500;600;700&display=swap';
function loadFont() { // only when fun turns on
  if (document.getElementById('geistmono')) return;
  const l = document.createElement('link'); l.id = 'geistmono'; l.rel = 'stylesheet'; l.href = FONT_URL; l.media = 'print';
  l.onload = () => { l.media = 'all'; }; document.head.appendChild(l); // non-blocking: a slow Google never blanks the page
}
function setMetaColor(on) {
  const m = document.querySelector('meta[name="theme-color"]');
  if (!m) return;
  if (!m.dataset.normal) m.dataset.normal = m.content;
  m.content = on ? '#1d2021' : m.dataset.normal;
}
function applyFun(on, save = true) {
  if (on) { loadFont(); root.setAttribute('data-fun', 'on'); Rain.on(); }
  else { root.removeAttribute('data-fun'); Rain.off(); }
  if (save) { try { localStorage.setItem('fun', on ? 'on' : 'off'); } catch { } }
  setMetaColor(on);
  const b = $('#funbtn');
  if (b) { b.setAttribute('aria-pressed', String(on)); b.title = on ? 'Back to the normal look' : 'Rain theme: code rain'; }
  syncThemeLabel();
}
// Switching looks = a soft 0.45 s crossfade (Danny 12/18: NO wipe, NO glitch). View Transitions where the
// browser has them; otherwise, or with reduced motion, an instant swap.
function fade(change) {
  if (reduced() || !document.startViewTransition) { change(); return; }
  document.startViewTransition(change);
}
// Three looks: 'rain' (default), 'light', 'dark'. We track the look we're heading to, so fast clicks
// during a fade still land on the right one.
const currentLook = () => root.getAttribute('data-fun') === 'on' ? 'rain' : (root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
let look = null, lastPlain = null;
function setLook(next) {
  if (look === null) look = currentLook();
  if (next === look) return;
  if (look !== 'rain') lastPlain = look;
  look = next;
  if (next === 'rain') loadFont();
  syncThemeLabel();
  fade(() => {
    if (next === 'rain') applyFun(true);
    else { try { localStorage.setItem('theme', next); } catch { } root.setAttribute('data-theme', next); applyFun(false); }
  });
}
// The pill: rain on/off (off = back to the last plain look)
function toggleFun(force) {
  if (look === null) look = currentLook();
  const on = typeof force === 'boolean' ? force : look !== 'rain';
  setLook(on ? 'rain' : (lastPlain || (root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light')));
}
function wireFun() {
  $('#funbtn')?.addEventListener('click', () => toggleFun());
  if (root.getAttribute('data-fun') === 'on') applyFun(true, false); // remembered (theme.js set the flag before paint)
}

const FOOT = `<div class="wrap">
  <span>A public wiki of DJ apps. We don't host or check apps. They live on the builder's own site or GitHub.</span>
  <span><a href="/leaderboard">Leaderboard</a> · <a href="/people">People</a> · <a href="/about">About</a> · <a href="/about#rules">Rules</a> · <a href="/about#problem">Report a problem</a></span>
  <button class="pillswitch" type="button" id="funbtn" aria-pressed="false" aria-label="Rain theme: code rain" title="Rain theme: code rain"><i class="pill blue" aria-hidden="true"></i><span class="or" aria-hidden="true">or</span><i class="pill red" aria-hidden="true"></i></button>
</div>`;

export async function boot(opts = {}) {
  document.body.insertAdjacentHTML('afterbegin', ICONS);
  const top = $('header.top');
  if (top) top.innerHTML = headerHtml(opts);
  const foot = $('footer.foot');
  if (foot && !foot.innerHTML.trim()) foot.innerHTML = FOOT;
  syncThemeLabel();
  wireFun();
  // theme button cycles rain -> light -> dark -> rain
  $('#themebtn')?.addEventListener('click', () => {
    if (look === null) look = currentLook();
    setLook(look === 'rain' ? 'light' : look === 'light' ? 'dark' : 'rain');
  });
  const qs = new URLSearchParams(location.search);
  const ts = $('#topsearch');
  if (ts && qs.get('q')) $('#q', ts).value = qs.get('q');
  state.me = opts.me || await api('/api/me').catch(() => ({ user: null, github: false }));
  document.body.insertAdjacentHTML('beforeend', SIGNIN() + NAME);
  wireSignin(); wireName(); renderWho();
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href="#signin"]');
    if (a) { e.preventDefault(); openSignin(); }
  });
  addEventListener('hashchange', hashDialogs);
  hashDialogs();
  const si = qs.get('signin');
  if (si) {
    toast({ expired: 'That sign-in link ran out or was used. Get a new one.', nogithub: 'GitHub sign-in is coming soon. Use email for now.', failed: 'GitHub sign-in didn\'t work. Try again.' }[si] || 'Sign-in didn\'t work.');
    qs.delete('signin');
    history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : '') + location.hash);
    if (!state.me.user) setTimeout(openSignin, 400);
  }
  if (state.me.user && state.me.user.needs_name) setTimeout(() => openName(), 300);
  return state.me;
}
