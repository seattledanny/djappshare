import { $, $$, api, boot, esc, safeUrl, host, plural, stagger, bump, toast, requireUser, UP, state, betaBadge, ghStats, intro } from './common.js?v=20261219fk';

const PAGE = 20;
const TAG_MAX = 24;   // sidebar tag list cap
let apps = [], categories = [];
const qs = new URLSearchParams(location.search);
// sorts (12/18): Top (votes), New, Most downloaded + Most stars (GitHub stats; website apps go last)
const SORTS = ['top', 'new', 'downloads', 'stars'];
const gn = v => (v == null ? -1 : Number(v));
const ORDER = {
  top: (a, b) => b.votes - a.votes || b.created_at - a.created_at,
  new: (a, b) => b.created_at - a.created_at,
  downloads: (a, b) => gn(b.downloads) - gn(a.downloads) || gn(b.stars) - gn(a.stars) || b.votes - a.votes,
  stars: (a, b) => gn(b.stars) - gn(a.stars) || b.votes - a.votes,
};
const f = { cat: qs.get('cat') || '', tags: new Set(qs.getAll('tag')), q: qs.get('q') || '', sort: SORTS.includes(qs.get('sort')) ? qs.get('sort') : 'top', noBeta: qs.get('beta') === '0', shown: PAGE };

const chipsOf = a => [...a.platforms, ...a.pricing, ...a.tags];
// the picked tag that matches t, ignoring case (?tag=midi still lights up the MIDI chip)
const pickedTag = t => [...f.tags].find(x => x.toLowerCase() === t.toLowerCase());

function matches(a) {
  if (f.noBeta && a.status === 'beta') return false;
  if (f.cat && a.category !== f.cat) return false;
  const chips = chipsOf(a).map(x => x.toLowerCase());
  for (const t of f.tags) if (!chips.includes(t.toLowerCase())) return false;
  if (f.q) {
    const hay = [a.name, a.tagline, a.category, a.builder.name, a.builder.login, ...chipsOf(a)].join(' ').toLowerCase();
    if (!f.q.toLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w))) return false;
  }
  return true;
}

function outLink(a) {
  if (a.source === 'github' && a.repo_url) return `<a class="out" href="${esc(safeUrl(a.repo_url))}" rel="noopener nofollow" target="_blank">GitHub ↗</a>`;
  if (a.website_url) return `<a class="out" href="${esc(safeUrl(a.website_url))}" rel="noopener nofollow" target="_blank">${esc(host(a.website_url))} ↗</a>`;
  return '';
}

function timeAgo(unixSec) {
  if (!unixSec) return '';
  const secs = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (secs < 60) return 'just now';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${plural(mins, 'min')} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${plural(hours, 'hour')} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${plural(days, 'day')} ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${plural(months, 'month')} ago`;
  return `${plural(Math.floor(months / 12), 'year')} ago`;
}

function row(a, i) {
  const shot = a.shots[0]
    ? `<a class="shot" href="/app/${a.slug}" tabindex="-1" aria-hidden="true"><img src="${esc(safeUrl(a.shots[0]))}" alt="" loading="${i < 4 ? 'eager' : 'lazy'}" decoding="async"></a>`
    : `<a class="shot none" href="/app/${a.slug}" tabindex="-1" aria-hidden="true">no screenshot</a>`;
  const chips = chipsOf(a);
  const updated = a.updated_at ? `<span class="updated">Updated ${timeAgo(a.updated_at)}</span>` : '';
  return `<li class="app" data-slug="${a.slug}">
    <div class="vote">
      <button class="up" type="button" aria-pressed="${a.voted}" aria-label="Vote up ${esc(a.name)}">${UP}</button>
      <span class="n">${a.votes}</span>
    </div>
    ${shot}
    <div class="body">
      <h3><a href="/app/${a.slug}">${esc(a.name)}</a>${betaBadge(a)}</h3>
      <p class="desc">${esc(a.tagline)}</p>
      <div class="meta">
        <span class="cat">${esc(a.category)}</span>${chips.map((t, i) => `<span class="tag static${i > 2 ? ' hide-m' : ''}">${esc(t)}</span>`).join('')}
      </div>
      <div class="byline">
        ${a.builder.name ? `<span>by ${esc(a.builder.name)}</span>` : ''}<a href="/app/${a.slug}#comments">${plural(a.comments, 'comment')}</a>${updated}${outLink(a)}${ghStats(a)}      </div>
    </div>
  </li>`;
}

function syncUrl() {
  const p = new URLSearchParams();
  if (f.cat) p.set('cat', f.cat);
  for (const t of f.tags) p.append('tag', t);
  if (f.q) p.set('q', f.q);
  if (f.sort !== 'top') p.set('sort', f.sort);
  if (f.noBeta) p.set('beta', '0');
  history.replaceState(null, '', '/' + (p.toString() ? '?' + p : ''));
}

function renderFilters() {
  const pool = f.noBeta ? apps.filter(a => a.status !== 'beta') : apps;   // Hide betas on: counts skip them too
  const count = c => pool.filter(a => !c || a.category === c).length;
  $('#cats').innerHTML = ['', ...categories].map(c =>
    `<li><a href="/?cat=${encodeURIComponent(c)}" data-cat="${esc(c)}"${f.cat === c ? ' aria-current="true"' : ''}>${c ? esc(c) : 'All'} <span>${count(c)}</span></a></li>`).join('');
  $('#mcats').innerHTML = ['', ...categories].filter(c => !c || count(c)).map(c =>
    `<a class="chip" href="/?cat=${encodeURIComponent(c)}" data-cat="${esc(c)}"${f.cat === c ? ' aria-current="true"' : ''}>${c ? esc(c) : `All ${pool.length}`}</a>`).join('');
  // Sloane 12/18: only tags the listed apps really use (platforms, pricing, tags), most used first.
  // Case-insensitive so "midi" and "MIDI" count once; the first spelling seen wins.
  const freq = new Map();
  for (const a of pool) {
    const seen = new Set();   // one count per app, whatever the case
    for (const t of chipsOf(a)) {
      const k = t.toLowerCase(); if (seen.has(k)) continue; seen.add(k);
      const e = freq.get(k); e ? e.n++ : freq.set(k, { t, n: 1 });
    }
  }
  const all = [...freq.values()].sort((x, y) => y.n - x.n || x.t.localeCompare(y.t)).slice(0, TAG_MAX).map(e => e.t);
  for (const t of f.tags) if (!all.some(x => x.toLowerCase() === t.toLowerCase())) all.push(t);   // keep picked ones clickable
  // empty-safe: no tags in use (and none picked) = hide the heading and both lists
  for (const id of ['#tagsh', '#tags', '#mtags']) $(id).hidden = !all.length;
  const html = all.map(t => `<button class="tag" type="button" data-tag="${esc(t)}" aria-pressed="${!!pickedTag(t)}">${esc(t)}</button>`).join('');
  $('#tags').innerHTML = html;
  $('#mtags').innerHTML = html;
}

function render(animate = true) {
  let list = apps.filter(matches);
  list.sort(ORDER[f.sort] || ORDER.top);
  const bits = [f.cat || 'all categories'];
  if (f.tags.size) bits.push([...f.tags].join(' + '));
  if (f.q) bits.push(`“${f.q}”`);
  if (f.noBeta) bits.push('no betas');
  $('#count').textContent = `${plural(list.length, 'app')} · ${bits.join(' · ')}`;
  const ul = $('#apps');
  if (!list.length) {
    ul.innerHTML = `<li class="empty">${apps.length ? 'Nothing matches. <button class="linkbtn" type="button" id="clear">Clear filters</button>' : 'No apps yet.'}</li>`;
    $('#clear')?.addEventListener('click', () => { f.cat = ''; f.tags.clear(); f.q = ''; f.noBeta = false; $('#hidebeta').setAttribute('aria-pressed', 'false'); $$('input[type=search]').forEach(i => i.value = ''); update(); });
  } else {
    ul.innerHTML = list.slice(0, f.shown).map(row).join('');
    if (animate) stagger($$('.app', ul));
  }
  $('#more').hidden = list.length <= f.shown;
}

function update(animate = true) { f.shown = PAGE; syncUrl(); renderFilters(); render(animate); }

function wire() {
  document.addEventListener('click', async e => {
    const cat = e.target.closest('[data-cat]');
    if (cat) { e.preventDefault(); f.cat = cat.dataset.cat; update(); return; }
    const tag = e.target.closest('button[data-tag]');
    if (tag) { const t = tag.dataset.tag, had = pickedTag(t); had ? f.tags.delete(had) : f.tags.add(t); update(); return; }
    const sort = e.target.closest('[data-sort]');
    if (sort) { f.sort = sort.dataset.sort; $$('[data-sort]').forEach(b => b.setAttribute('aria-pressed', String(b === sort))); syncUrl(); render(); return; }
    if (e.target.closest('#hidebeta')) { f.noBeta = !f.noBeta; $('#hidebeta').setAttribute('aria-pressed', String(f.noBeta)); update(); return; }
    const up = e.target.closest('.app .up');
    if (up) {
      if (!requireUser()) return;
      const li = up.closest('.app'), a = apps.find(x => x.slug === li.dataset.slug), n = li.querySelector('.n');
      const was = a.voted;
      a.voted = !was; a.votes += was ? -1 : 1;
      up.setAttribute('aria-pressed', String(a.voted)); n.textContent = a.votes; bump(up, n);
      try { const r = await api(`/api/apps/${a.slug}/vote`, { method: 'POST' }); a.voted = r.voted; a.votes = r.votes; up.setAttribute('aria-pressed', String(r.voted)); n.textContent = r.votes; }
      catch (x) { a.voted = was; a.votes += was ? 1 : -1; up.setAttribute('aria-pressed', String(was)); n.textContent = a.votes; toast(x.message); }
    }
  });
  $('#more button').onclick = () => { const before = $$('.app').length; f.shown += PAGE; render(false); stagger($$('.app').slice(before)); };
  let t;
  const onSearch = v => { clearTimeout(t); t = setTimeout(() => { f.q = v.trim(); f.shown = PAGE; syncUrl(); render(); }, 160); };
  for (const form of [$('#topsearch'), $('#msearch')].filter(Boolean)) {
    const inp = form.querySelector('input');
    inp.value = f.q;
    inp.addEventListener('input', () => { $$('#topsearch input, #msearch input').forEach(i => { if (i !== inp) i.value = inp.value; }); onSearch(inp.value); });
    form.addEventListener('submit', e => { e.preventDefault(); onSearch(inp.value); });
  }
  $$('[data-sort]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.sort === f.sort)));
  $('#hidebeta').setAttribute('aria-pressed', String(f.noBeta));
}

(async () => {
  const mePromise = boot();
  try {
    const data = await api('/api/apps');
    apps = data.apps; categories = data.categories;
  } catch { $('#count').textContent = 'Couldn\'t load apps. Refresh to try again.'; }
  await mePromise;
  $('#hidebeta').hidden = !apps.some(a => a.status === 'beta') && !f.noBeta;   // no betas listed: no toggle
  wire();
  update(false);
  if (!intro()) stagger($$('.app', $('#apps')));
  document.addEventListener('named', () => { });
  void state;
})();
