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
  toastTimer = setTimeout(() => t.remove(), 3200);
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
    <span class="grow"></span>
    <button class="themebtn" type="button" id="themebtn" aria-label="Switch to dark mode" title="Light / dark">
      <svg class="moon"><use href="#moon"/></svg><svg class="sun"><use href="#sun"/></svg>
    </button>
    <span id="who"></span>
    ${opts.cancel ? '<a class="btn ghost" href="/">Cancel</a>' : '<a class="btn primary" href="/submit">Share<span class="hide-s">&nbsp;an app</span></a>'}
  </div>`;
}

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
      <button type="button" data-act="name">Change name</button>
      <button type="button" data-act="out">Sign out</button>
    </div>`;
  const btn = el.querySelector('button'), pop = el.querySelector('.pop');
  btn.onclick = e => { e.stopPropagation(); pop.hidden = !pop.hidden; btn.setAttribute('aria-expanded', String(!pop.hidden)); };
  document.addEventListener('click', () => { pop.hidden = true; btn.setAttribute('aria-expanded', 'false'); });
  pop.querySelector('[data-act="out"]').onclick = async () => { await api('/api/auth/logout', { method: 'POST' }).catch(() => { }); location.reload(); };
  pop.querySelector('[data-act="name"]').onclick = () => openName(true);
}

function syncThemeLabel() {
  const b = $('#themebtn');
  if (b) b.setAttribute('aria-label', document.documentElement.dataset.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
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

// Call before doing anything that needs an account. Returns true if ready.
export function requireUser() {
  if (!state.me.user) { openSignin(); return false; }
  if (state.me.user.needs_name) { openName(); return false; }
  return true;
}

function hashDialogs() {
  if (location.hash === '#signin' && !state.me.user) openSignin();
}

const FOOT = `<div class="wrap">
  <span>A public wiki of DJ apps. We don't host or check apps. They live on the builder's own site or GitHub.</span>
  <span><a href="/popular">Most clicked</a> · <a href="/about">About</a> · <a href="/about#rules">Rules</a> · <a href="/about#problem">Report a problem</a></span>
</div>`;

export async function boot(opts = {}) {
  document.body.insertAdjacentHTML('afterbegin', ICONS);
  const top = $('header.top');
  if (top) top.innerHTML = headerHtml(opts);
  const foot = $('footer.foot');
  if (foot && !foot.innerHTML.trim()) foot.innerHTML = FOOT;
  syncThemeLabel();
  $('#themebtn')?.addEventListener('click', () => {
    const root = document.documentElement;
    if (!reduced()) { root.classList.add('theme-anim'); setTimeout(() => root.classList.remove('theme-anim'), 320); }
    window.__theme.toggle(); syncThemeLabel();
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
