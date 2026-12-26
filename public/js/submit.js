import { $, $$, api, boot, esc, safeUrl, host, reveal, stagger, toast, requireUser, openSignin, state, UP, wireRadio, radioValue, betaBadge, intro } from './common.js?v=20261226vc';

const qs = new URLSearchParams(location.search);
const editSlug = qs.get('edit');
const redirecting = !!editSlug && /^[a-z0-9-]{1,60}$/.test(editSlug);
if (redirecting) location.replace(`/app/${editSlug}`); // edits happen on the page now (wiki)
let src = location.hash === '#website' ? 'website' : 'github';
let gh = null;           // GitHub auto-fill result
let ghShots = [];        // [{url, from, keep}] in page order; first kept = cover
let dragFrom = -1;
const MAX_SHOTS = 8;
const FROM = { readme: 'README', social: 'Preview', release: 'Release', folder: 'Repo', page: 'Page', appstore: 'App Store' };
let webShots = [];       // ['/img/...']
const webFrom = {};      // '/img/...' -> where Website Fetch found it (uploads have none)
let webFetched = [];     // the pictures the last Website Fetch added (a new Fetch swaps them, uploads stay)
let webBusy = false;
const webFilled = {};     // box id -> what the last Fetch put there (a Fetch only fills empty boxes or its own earlier fill)
let webGuess = { platforms: [], pricing: [] };   // the last Fetch's ticks (a new Fetch swaps them; the person's own ticks stay)
let tags = [];

const initials = n => (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
const picked = id => $$(`#${id} .tag`).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent.trim());
const setPicked = (id, vals) => $$(`#${id} .tag`).forEach(b => b.setAttribute('aria-pressed', String(vals.includes(b.textContent.trim()))));

function setSrc(next) {
  src = next;
  document.body.classList.toggle('web', src === 'website');
  $('#pick-gh').setAttribute('aria-pressed', String(src === 'github'));
  $('#pick-web').setAttribute('aria-pressed', String(src === 'website'));
  if ($('#ibuiltmsg')) builderCheck();
  preview();
}

function values() {
  if (src === 'github') return {
    name: $('#name').value.trim(), tagline: $('#short').value.trim(), about: $('#long').value.trim(), website_url: $('#site').value.trim(),
    shots: ghShots.filter(s => s.keep).map(s => s.url).slice(0, MAX_SHOTS),
  };
  return {
    name: $('#wname').value.trim(), tagline: $('#wshort').value.trim(), about: $('#wlong').value.trim(), website_url: $('#wurl').value.trim(),
    shots: webShots, builder_name: $('#wby').value.trim(),
  };
}

function preview() {
  const v = values();
  const shot = v.shots[0] ? `<div class="shot"><img src="${esc(safeUrl(v.shots[0]))}" alt=""></div>` : '<div class="shot none">no screenshot</div>';
  const chips = [...picked('platforms'), ...picked('pricing'), ...tags];
  const cat = $('#cat').value;
  $('#pv').innerHTML = `<div class="vote"><button class="up" type="button" aria-pressed="false" aria-label="Vote up (preview)" tabindex="-1">${UP}</button><span class="n">0</span></div>
    ${shot}
    <div class="body"><h3>${esc(v.name || 'App name')}${betaBadge({ status: radioValue($('#status')) })}</h3><p class="desc">${esc(v.tagline || 'One line about it.')}</p>
    <div class="meta">${cat ? `<span class="cat">${esc(cat)}</span>` : '<span style="color:var(--ink-3)">Pick a category</span>'}${chips.map(t => `<span class="tag static">${esc(t)}</span>`).join('')}</div></div>`;
  $('#shortcount').textContent = `${$('#short').value.length} / 120`;
  $('#wshortcount').textContent = `${$('#wshort').value.length} / 120`;
}

function renderTags() {
  $$('#tagpick .tag').forEach(t => t.remove());
  $('#tagin').insertAdjacentHTML('beforebegin', tags.map((t, i) => `<span class="tag static">${esc(t)}<b role="button" tabindex="0" aria-label="Remove ${esc(t)}" data-i="${i}">✕</b></span>`).join(''));
  $('#tagin').disabled = tags.length >= 5;
  $('#tagin').placeholder = tags.length >= 5 ? '5 max' : 'Add a tag';
  preview();
}
function addTag(raw) {
  const t = raw.replace(/[,<>"]/g, '').trim().slice(0, 24);
  if (t && tags.length < 5 && !tags.some(x => x.toLowerCase() === t.toLowerCase())) tags.push(t);
  $('#tagin').value = '';
  renderTags();
}

// Every picture found on GitHub (already copied to DJ AppShare). Tick = keep. Drag (or the arrows) to reorder. First kept = cover.
function renderGhShots() {
  const wrap = $('#shotpick');
  if (!ghShots.length) { wrap.innerHTML = '<span class="hint">No screenshots found on GitHub. You can add some after posting.</span>'; return; }
  const cover = ghShots.findIndex(s => s.keep);
  const last = ghShots.length - 1;
  wrap.innerHTML = ghShots.map((s, i) => `<div class="st${s.keep ? '' : ' off'}" draggable="true" data-i="${i}">
      <label><input type="checkbox" data-i="${i}" ${s.keep ? 'checked' : ''} aria-label="Keep screenshot ${i + 1}"><img src="${esc(safeUrl(s.url))}" alt="" loading="lazy" draggable="false"></label>
      ${i === cover ? '<span class="cover">Cover</span>' : ''}${FROM[s.from] ? `<span class="src">${FROM[s.from]}</span>` : ''}
      <span class="mv"><button type="button" data-mv="-1" data-i="${i}" aria-label="Move screenshot ${i + 1} earlier"${i ? '' : ' disabled'}>&lsaquo;</button><button type="button" data-mv="1" data-i="${i}" aria-label="Move screenshot ${i + 1} later"${i < last ? '' : ' disabled'}>&rsaquo;</button></span>
    </div>`).join('');
}
function moveShot(from, to) {
  if (from === to || from < 0 || to < 0 || from >= ghShots.length || to >= ghShots.length) return;
  const [x] = ghShots.splice(from, 1); ghShots.splice(to, 0, x);
  renderGhShots(); preview();
}

function fillGh(info) {
  gh = info;
  const stats = [`<span><svg><use href="#star"/></svg><b>${info.stars}</b> stars</span>`];
  if (info.release_tag) stats.push(`<span><svg><use href="#tagi"/></svg>Latest release <b>${esc(info.release_tag)}</b>${info.release_date ? ' · ' + new Date(info.release_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''}</span>`);
  stats.push(`<span><svg><use href="#clock"/></svg>Updated ${new Date(info.updated).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>`);
  stats.push(`<span>License <b>${esc(info.license || 'none')}</b></span>`);
  $('#stats').innerHTML = stats.join('');
  $('#name').value = info.name;
  $('#short').value = info.tagline || '';
  $('#site').value = info.website || '';
  $('#long').value = info.about || '';
  if (info.pictures_error) toast(info.pictures_error);
  ghShots = (info.shot_meta || info.shots.map(url => ({ url }))).slice(0, MAX_SHOTS).map(m => ({ url: m.url, from: m.from, keep: true }));
  renderGhShots();
  const b = info.builder;
  $('#builtmini').innerHTML = `<span class="ph">${b.avatar ? `<img src="${esc(safeUrl(b.avatar))}" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover">` : esc(initials(b.name))}</span><div><b>${esc(b.name)}</b>github.com/${esc(b.login)} · gets the "Built by" credit</div>`;
  if (info.license && !picked('pricing').includes('Open source')) setPicked('pricing', [...picked('pricing'), 'Open source']);
  const card = $('#ghcard');
  card.hidden = false; $('#found').hidden = false;
  reveal(card); stagger($$('.field', card), { step: 45 });
  builderCheck();
  preview();
}

async function doFetch() {
  const repo = $('#repo').value.trim();
  $('#fetcherr').textContent = '';
  if (!repo) { $('#fetcherr').textContent = 'Paste a GitHub repo link first.'; return; }
  if (!requireUser()) return;
  const btn = $('#fetch'); btn.disabled = true; btn.textContent = 'Fetching…';
  try { fillGh(await api('/api/github?repo=' + encodeURIComponent(repo))); }
  catch (x) { $('#fetcherr').textContent = x.message; $('#found').hidden = true; }
  btn.disabled = false; btn.textContent = 'Fetch';
}

function renderWebShots() {
  const pv = $('#pvs');
  const mixed = new Set(webShots.map(u => webFrom[u] || 'upload')).size > 1;   // labels only when the pictures come from different places (Sloane)
  pv.innerHTML = webShots.length
    ? webShots.map((u, i) => `<div class="pv"><img src="${esc(u)}" alt="Screenshot ${i + 1}">${mixed && FROM[webFrom[u]] ? `<span class="src">${FROM[webFrom[u]]}</span>` : ''}${i === 0 && webShots.length > 1 ? '<span class="cover">Cover</span>' : ''}<button type="button" data-rm="${i}" aria-label="Remove screenshot ${i + 1}">✕</button></div>`).join('')
    : '<div class="pv" style="display:grid;place-items:center;background:repeating-linear-gradient(135deg,var(--card) 0 10px,var(--paper) 10px 20px);font:12px var(--mono);color:var(--ink-3)">none yet</div>';
  preview();
}
async function uploadFiles(files) {
  if (!requireUser()) return;
  $('#uperr').textContent = '';
  for (const file of [...files]) {
    if (webShots.length >= MAX_SHOTS) { $('#uperr').textContent = `${MAX_SHOTS} screenshots max.`; break; }
    if (file.size > 3 * 1024 * 1024) { $('#uperr').textContent = `${file.name} is over 3 MB.`; continue; }
    const fd = new FormData(); fd.append('file', file);
    try { const r = await api('/api/upload', { method: 'POST', body: fd }); webShots.push(r.url); renderWebShots(); }
    catch (x) { $('#uperr').textContent = x.message; }
  }
}

// Website Fetch (Danny 12/19): the server reads the page once and sends back what it found. We fill the boxes,
// add its pictures (already copied to DJ AppShare), and tick our guesses for Runs on and price. Nothing posts.
const pullFrom = (id, txt) => { const el = $(id); el.textContent = txt ? 'from ' + txt : ''; el.hidden = !txt; };
function guessLine(id, picks, hints, extra = '') {
  const el = $(id);
  const why = hints.filter(h => picks.some(p => h.startsWith(p + ':')));
  if (!why.length && !extra) { el.hidden = true; el.innerHTML = ''; return; }
  el.innerHTML = (why.length ? `Guessed from the page: ${why.map(h => { const i = h.indexOf(':'); return `<b>${esc(h.slice(0, i))}</b> (${esc(h.slice(i + 1).trim())})`; }).join(', ')}. Check it.` : '') + (extra ? ` ${esc(extra)}` : '');
  el.hidden = false;
}
// fills a box only if it's empty or still holds the last Fetch's text: never over what the person typed
function fillBox(id, val, fromId, from) {
  const el = $(id), now = el.value.trim();
  const mine = !now || now === webFilled[id];
  if (val && mine) { el.value = val; webFilled[id] = val; }
  if (fromId && mine) pullFrom(fromId, val ? from : '');
  if (fromId && !mine) pullFrom(fromId, '');   // the person's own words: no "from" label
  return val && mine;
}
function fillWeb(r) {
  if (r.website) $('#wurl').value = r.website;
  const kept = [];
  if (r.name && !fillBox('#wname', r.name, '#wname-from', r.name_from)) kept.push('name');
  if (r.tagline && !fillBox('#wshort', r.tagline, '#wshort-from', r.tagline_from)) kept.push('one line');
  if (r.about && !fillBox('#wlong', r.about, '#wlong-from', r.about_from)) kept.push('more about it');
  $('#wlong-opt').hidden = !$('#wlong-from').hidden;   // "optional" until a Fetch filled it
  if (r.builder_name && r.kind === 'appstore') fillBox('#wby', r.builder_name);
  // the person's own uploads stay first; this Fetch's pictures replace the last Fetch's, up to the 8 max
  const got = (r.shot_meta || (r.shots || []).map(url => ({ url }))).map(m => { webFrom[m.url] = m.from; return m.url; });
  const own = webShots.filter(u => !webFetched.includes(u) && !got.includes(u));
  const room = Math.max(0, MAX_SHOTS - own.length);
  if (got.length > room) toast(`${MAX_SHOTS} screenshots max: kept your ${own.length} and the first ${room} from the page.`);
  webFetched = got.slice(0, room);
  webShots = [...own, ...webFetched];
  renderWebShots();
  // guesses: the last Fetch's ticks are swapped for this Fetch's; ticks the person made stay
  for (const k of ['platforms', 'pricing']) {
    const next = r[k] || [];
    setPicked(k, [...new Set([...picked(k).filter(v => !webGuess[k].includes(v)), ...next])]);
    webGuess[k] = [...next];
  }
  if (kept.length) toast(`Kept what you typed in: ${kept.join(', ')}.`);
  const also = (r.also || []).length ? `It also mentions ${r.also.join(', ')} (not a choice here yet).` : '';
  guessLine('#platguess', r.platforms || [], r.hints || [], also);
  guessLine('#priceguess', r.pricing || [], r.hints || []);
  const where = r.kind === 'appstore' ? 'the App Store' : 'the page';
  $('#wfoundtxt').textContent = `Filled in from ${where}${got.length ? ` (${got.length} screenshot${got.length === 1 ? '' : 's'})` : ' (no screenshots found: add your own)'}. Check it and edit anything below.`;
  $('#wfound').hidden = false;
  const notes = [];
  if (r.already) notes.push(`This app is already on DJ AppShare. <a href="/app/${esc(r.already)}">See its page</a>`);
  if (r.note) notes.push(esc(r.note));
  $('#wnote').innerHTML = notes.join('<br>'); $('#wnote').hidden = !notes.length;
  if (r.pictures_error) toast(r.pictures_error);
  stagger($$('.src-web .field'), { step: 35 });
  preview();
}
async function doWebFetch() {
  if (webBusy) return;
  const link = $('#wurl').value.trim();
  $('#wfetcherr').textContent = ''; $('#wnote').hidden = true;
  if (!link) { $('#wfetcherr').textContent = 'Paste a website link first.'; return; }
  if (!requireUser()) return;
  const btn = $('#wfetch'); btn.disabled = true; btn.textContent = 'Fetching…'; webBusy = true;
  try {
    const r = await api('/api/website', { method: 'POST', body: { url: link } });
    if (r.github) {   // a GitHub repo: the GitHub path fills more (stars, release, Built by)
      setSrc('github'); $('#repo').value = r.github; toast('That\'s a GitHub repo, so we used the GitHub form.'); doFetch();
    } else fillWeb(r);
  } catch (x) { $('#wfetcherr').textContent = x.message; $('#wfound').hidden = true; }
  btn.disabled = false; btn.textContent = 'Fetch'; webBusy = false;
}

// "I am the builder" (Danny 12/20). Website apps: ticked = yours on trust. GitHub apps: only the repo owner's GitHub
// sign-in can claim (the server checks the GitHub id); the owner is ticked for them, anyone else is told plainly.
const ghLogin = () => (state.me.user && state.me.user.github_login || '').toLowerCase();
const ghIsOwner = () => !!gh && !!gh.builder && !!gh.builder.login && ghLogin() === gh.builder.login.toLowerCase();
function builderCheck() {
  const box = $('#ibuilt'), msg = $('#ibuiltmsg');
  let html = '', no = false;
  if (src === 'github' && gh && ghIsOwner()) {
    box.checked = true;
    html = `You own <b>${esc(gh.repo)}</b> on GitHub, so it's yours as soon as you post.`;
  } else if (src === 'github' && box.checked) {
    no = true;
    const login = gh && gh.builder && gh.builder.login;
    const link = `/api/auth/github?next=${encodeURIComponent('/submit')}`;
    html = !login
      ? `GitHub apps are claimed with the GitHub account that owns the repo. Tap Fetch first, then ${state.me.github ? `<a href="${link}">sign in with GitHub</a>` : 'sign in with GitHub'} as the owner.`
      : `Only the GitHub account <b>${esc(login)}</b> can say they built this. ${state.me.github ? `<a href="${link}">Sign in with GitHub as ${esc(login)}</a>` : `Sign in with GitHub as ${esc(login)}`} first (the form starts over), or untick this to share it anyway.`;
  } else if (src === 'website' && box.checked) {
    html = 'You get the builder badge as soon as you post. If it\'s not yours, a moderator will take it off.';
  }
  msg.innerHTML = html; msg.hidden = !html; msg.classList.toggle('no', no);
  return !no;
}

function signedLine() {
  const u = state.me.user;
  $('#signed').innerHTML = u ? `Posting as <b>${esc(u.name || '…')}</b>` : 'You\'ll need to <a href="#signin">sign in</a> to post. Browsing is open.';
}

async function submit(e) {
  e.preventDefault();
  $('#posterr').textContent = '';
  if (!requireUser()) return;
  const v = values();
  const payload = { ...v, source: src, category: $('#cat').value, tags, pricing: picked('pricing'), platforms: picked('platforms'), status: radioValue($('#status')) || 'released', i_built: $('#ibuilt').checked };
  if (src === 'github') {
    if (!gh) { $('#posterr').textContent = 'Paste the repo link and tap Fetch first.'; return; }
    payload.repo = gh.repo;
  }
  const miss = [];
  if (!payload.name) miss.push('app name');
  if (!payload.tagline) miss.push('one line');
  if (src === 'website' && !payload.website_url) miss.push('website link');
  if (!payload.pricing.length) miss.push('Free / Paid / Open source');
  if (!payload.platforms.length) miss.push('Runs on');
  if (!payload.category) miss.push('category');
  if (miss.length) { $('#posterr').textContent = 'Still needed: ' + miss.join(', ') + '.'; return; }
  if (!builderCheck()) { $('#posterr').textContent = 'Untick "I am the builder", or sign in with the GitHub account that owns the repo.'; $('#ibuilt').focus(); return; }
  const btn = $('#post'); btn.disabled = true; const label = btn.textContent; btn.textContent = 'Posting…';
  try {
    const r = await api('/api/apps', { method: 'POST', body: payload });
    location.href = `/app/${r.slug}`;
  } catch (x) {
    $('#posterr').innerHTML = esc(x.message) + (x.data && x.data.slug ? ` <a href="/app/${esc(x.data.slug)}">See it</a>` : '');
    btn.disabled = false; btn.textContent = label;
  }
}

function wire() {
  $('#pick-gh').onclick = () => setSrc('github');
  $('#pick-web').onclick = () => setSrc('website');
  $('#fetch').onclick = doFetch;
  $('#wfetch').onclick = doWebFetch;
  $('#wurl').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doWebFetch(); } });
  $('#wurl').addEventListener('paste', () => setTimeout(() => { if (/^\s*https?:\/\/[^\s/]+\.[a-z]{2,}/i.test($('#wurl').value)) doWebFetch(); }, 0));   // full links only
  $('#repo').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doFetch(); } });
  $('#repo').addEventListener('paste', () => setTimeout(() => { if (/github\.com\/[^/]+\/[^/\s]+/.test($('#repo').value)) doFetch(); }, 0));
  wireRadio($('#status'), () => preview());
  $$('.picks:not(.one) .tag').forEach(t => t.onclick = () => { t.setAttribute('aria-pressed', String(t.getAttribute('aria-pressed') !== 'true')); preview(); });
  $('#form').addEventListener('input', preview);
  $('#cat').addEventListener('change', preview);
  $('#tagin').addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag($('#tagin').value); }
    else if (e.key === 'Backspace' && !$('#tagin').value && tags.length) { tags.pop(); renderTags(); }
  });
  $('#tagin').addEventListener('blur', () => { if ($('#tagin').value.trim()) addTag($('#tagin').value); });
  $('#tagpick').addEventListener('click', e => { const b = e.target.closest('b[data-i]'); if (b) { tags.splice(+b.dataset.i, 1); renderTags(); } });
  $('#tagpick').addEventListener('keydown', e => { const b = e.target.closest('b[data-i]'); if (b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); tags.splice(+b.dataset.i, 1); renderTags(); $('#tagin').focus(); } });
  $('#shotpick').addEventListener('change', e => {
    const i = +e.target.dataset.i; if (Number.isNaN(i)) return;
    ghShots[i].keep = e.target.checked; renderGhShots(); preview();
    const again = $(`#shotpick input[data-i="${i}"]`); if (again) again.focus();
  });
  $('#shotpick').addEventListener('click', e => {
    const b = e.target.closest('button[data-mv]'); if (!b) return;
    const i = +b.dataset.i, to = i + +b.dataset.mv;
    moveShot(i, to);
    const again = $(`#shotpick button[data-i="${to}"][data-mv="${b.dataset.mv}"]:not([disabled])`) || $(`#shotpick button[data-i="${to}"]:not([disabled])`); if (again) again.focus();
  });
  const unmark = () => $$('#shotpick .st').forEach(x => { x.classList.toggle('over', false); x.classList.toggle('dragging', false); });
  $('#shotpick').addEventListener('dragstart', e => { const t = e.target.closest('.st'); if (!t) return; dragFrom = +t.dataset.i; t.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragFrom)); });
  $('#shotpick').addEventListener('dragover', e => { if (dragFrom < 0) return; const t = e.target.closest('.st'); if (!t) return; e.preventDefault(); $$('#shotpick .st').forEach(x => x.classList.toggle('over', x === t)); });
  $('#shotpick').addEventListener('drop', e => { const t = e.target.closest('.st'); if (dragFrom < 0 || !t) return; e.preventDefault(); const from = dragFrom; dragFrom = -1; unmark(); moveShot(from, +t.dataset.i); });
  $('#shotpick').addEventListener('dragend', () => { dragFrom = -1; unmark(); });
  $('#file').addEventListener('change', e => { uploadFiles(e.target.files); e.target.value = ''; });
  const drop = $('#drop');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); uploadFiles(e.dataTransfer.files); });
  $('#pvs').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { const [out] = webShots.splice(+b.dataset.rm, 1); webFetched = webFetched.filter(u => u !== out); renderWebShots(); } });
  $('#form').addEventListener('submit', submit);
  $('#ibuilt').addEventListener('change', () => { $('#posterr').textContent = ''; builderCheck(); });
  document.addEventListener('named', signedLine);
}

(async () => {
  if (redirecting) return;
  const ready = boot({ cancel: true, search: false });
  setSrc(src);
  renderTags();
  intro();
  await ready;
  signedLine();
  wire();
  if (!state.me.user && location.hash !== '#signin') setTimeout(openSignin, 250);
  preview();
})();
