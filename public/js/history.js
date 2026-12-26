// Page history: every change to one app page, a diff for each, and one-click restore.
import { $, api, boot, esc, safeUrl, host, fmtDate, ago, plural, reveal, stagger, toast, requireUser, intro } from './common.js?v=20261226vc';

const slug = (location.pathname.match(/^\/app\/([a-z0-9-]{1,60})\/history/) || [])[1];
const LABEL = {
  name: 'Name', tagline: 'One line', category: 'Category', pricing: 'Price', platforms: 'Runs on', tags: 'Tags',
  about: 'What it does', shots: 'Screenshots', website_url: 'Website', builder_name: 'Built by', builder_line: 'Builder line',
  builder_links: 'Builder links', support_url: 'Support link', status: 'Status', videos: 'Walkthroughs',
};
const KEYS = Object.keys(LABEL);
const TEXT = new Set(['name', 'tagline', 'category', 'about', 'website_url', 'builder_name', 'builder_line', 'support_url', 'status']);
const CHIPS = new Set(['pricing', 'platforms', 'tags']);
const same = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);

let H = null;

// ---- word diff (LCS). Big texts fall back to "replaced" so the page never stalls.
function wordDiff(a, b) {
  const A = String(a || '').split(/(\s+)/).filter(Boolean), B = String(b || '').split(/(\s+)/).filter(Boolean);
  if (A.length * B.length > 250000) return [['-', A.join('')], ['+', B.join('')]];
  const n = A.length, m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  const push = (t, s) => { const last = out[out.length - 1]; if (last && last[0] === t) last[1] += s; else out.push([t, s]); };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { push('=', A[i]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) push('-', A[i++]);
    else push('+', B[j++]);
  }
  while (i < n) push('-', A[i++]);
  while (j < m) push('+', B[j++]);
  // Readability: a change run split only by spaces reads as one removed block, then one added block.
  const merged = [];
  for (let k = 0; k < out.length;) {
    if (out[k][0] === '=') { merged.push(out[k++]); continue; }
    let del = '', ins = '';
    while (k < out.length && (out[k][0] !== '=' || (/^\s+$/.test(out[k][1]) && k + 1 < out.length && out[k + 1][0] !== '='))) {
      const [t, s] = out[k++];
      if (t !== '+') del += s;
      if (t !== '-') ins += s;
    }
    if (del) merged.push(['-', del]);
    if (ins) merged.push(['+', ins]);
  }
  return merged;
}
// Small edits read best word by word. A big rewrite (over 40% of words) shows old, then new, as two lines.
function textDiff(a, b) {
  const parts = wordDiff(a, b);
  const words = s => (s.match(/\S+/g) || []).length;
  const changed = parts.filter(p => p[0] !== '=').reduce((n, p) => n + words(p[1]), 0) / 2;
  const total = Math.max(words(String(a || '')), words(String(b || '')), 1);
  if (changed / total > 0.4) {
    return `<div class="dtext">${a ? `<del class="dline">${esc(a)}</del>` : ''}${b ? `<ins class="dline">${esc(b)}</ins>` : '<span class="ghost">(empty)</span>'}</div>`;
  }
  return `<div class="dtext">${parts.map(([t, s]) =>
    t === '=' ? esc(s) : t === '-' ? `<del>${esc(s)}</del>` : `<ins>${esc(s)}</ins>`).join('') || '<span class="ghost">(empty)</span>'}</div>`;
}

function listDiff(before, after, show = esc) {
  before = before || []; after = after || [];
  const items = [...new Set([...before, ...after])];
  return `<div class="dchips">${items.map(x => {
    const was = before.includes(x), now = after.includes(x);
    const label = show(x);
    return !was ? `<ins class="dchip">${label}</ins>` : !now ? `<del class="dchip">${label}</del>` : `<span class="dchip">${label}</span>`;
  }).join('') || '<span class="ghost">(none)</span>'}</div>`;
}

function shotsDiff(before, after) {
  before = before || []; after = after || [];
  const items = [...new Set([...after, ...before])];
  const moved = before.length === after.length && before.every(x => after.includes(x)) && !same(before, after);
  return `<div class="dshots">${items.map(s => {
    const cls = !before.includes(s) ? 'ins' : !after.includes(s) ? 'del' : '';
    const tag = cls === 'ins' ? 'Added' : cls === 'del' ? 'Removed' : '';
    return `<figure class="${cls}"><img src="${esc(safeUrl(s))}" alt="" loading="lazy">${tag ? `<figcaption>${tag}</figcaption>` : ''}</figure>`;
  }).join('')}</div>${moved ? '<p class="ghost">Order changed. New first image shown first.</p>' : ''}`;
}

const linkLabel = l => `${{ site: 'Site', github: 'GitHub', instagram: 'Instagram' }[l.kind] || l.kind}: ${host(l.url) || l.url}`;
const videoLabel = id => { const v = H.videos[id]; return v ? esc(v.title || `${v.provider} video`) : 'a video'; };

// status shows as a word; versions saved before status existed have none (shown as no value)
const statusWord = o => ({ ...o, status: o.status === 'beta' ? 'Beta' : o.status ? 'Released' : undefined });
function diffHtml(prev, cur) {
  prev = statusWord(prev || {}); cur = statusWord(cur || {});
  const keys = KEYS.filter(k => !same(prev[k], cur[k]) && !(prev[k] == null && cur[k] == null));
  if (!keys.length) return '<p class="ghost">No visible change.</p>';
  return keys.map(k => {
    let body;
    if (TEXT.has(k)) body = textDiff(prev[k], cur[k]);
    else if (CHIPS.has(k)) body = listDiff(prev[k], cur[k]);
    else if (k === 'shots') body = shotsDiff(prev[k], cur[k]);
    else if (k === 'builder_links') body = listDiff((prev[k] || []).map(linkLabel), (cur[k] || []).map(linkLabel));
    else if (k === 'videos') body = listDiff(prev[k], cur[k], videoLabel);
    else body = textDiff(JSON.stringify(prev[k]), JSON.stringify(cur[k]));
    return `<div class="drow"><div class="dk">${LABEL[k]}</div><div class="dv">${body}</div></div>`;
  }).join('');
}

const when = sec => { const d = new Date(sec * 1000); return `${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, ${fmtDate(sec, true)}`; };
function summaryOf(r) {
  if (r.revert_of) {
    const t = H.revisions.find(x => x.id === r.revert_of);
    return t ? `Put back ${esc(t.who)}'s version from ${when(t.created_at)}` : 'Put back an earlier version';
  }
  if (r.summary === 'Started the page') return 'Added the page';   // saved wording stays: the worker filters on it
  return esc(r.summary);
}

function render() {
  const { app, revisions, total } = H;
  const revs = revisions.slice(0, 100); // a 101st row, if any, is only used to diff the oldest one shown
  document.title = `${app.name} history — DJ AppShare`;
  $('#main').innerHTML = `
    <nav class="crumb"><a href="/">All apps</a> / <a href="/app/${esc(app.slug)}">${esc(app.name)}</a> / History</nav>
    <h1>Page history</h1>
    <p class="lede">Every change to the ${esc(app.name)} page, newest first. Anyone signed in can put back an earlier version. Every version is kept.</p>
    ${app.claimed ? '<p class="notice">The builder claimed this page. Restoring a version leaves the Built by box and the download link as the builder set them.</p>' : ''}
    <ol class="revs" id="revs">${revs.map((r, i) => `
      <li class="rev" id="rev-${r.id}" data-id="${r.id}">
        <div class="rtop">
          <div class="rwho"><b>${esc(r.who)}</b>${r.builder ? '<span class="builder">Builder</span>' : ''}
            <time datetime="${new Date(r.created_at * 1000).toISOString()}" title="${esc(new Date(r.created_at * 1000).toLocaleString())}">${ago(r.created_at)}</time>
            ${i === 0 ? '<span class="cur">Current</span>' : ''}</div>
          <div class="rsum">${summaryOf(r)}</div>
        </div>
        <div class="racts">
          <button class="linkbtn" type="button" data-diff="${i}" aria-expanded="false">Show changes</button>
        </div>
        <div class="diff" hidden></div>
      </li>`).join('')}</ol>
    ${total > revs.length ? '<p class="ghost">Showing the latest 100 changes.</p>' : ''}
    <p class="smallnote">Added by <b>${esc(app.started_by)}</b>. ${plural(total - 1, 'change')} since.</p>`;
  stagger([...document.querySelectorAll('.rev')]);
}

function wire() {
  $('#main').addEventListener('click', async e => {
    const d = e.target.closest('[data-diff]');
    if (d) {
      const i = +d.dataset.diff;
      const li = d.closest('.rev'), box = li.querySelector('.diff');
      const open = box.hidden;
      if (open && !box.innerHTML) {
        const cur = H.revisions[i].data, prev = H.revisions[i + 1] ? H.revisions[i + 1].data : {};
        box.innerHTML = (H.revisions[i + 1] ? '' : '<p class="ghost">How the page started:</p>') + diffHtml(prev, cur)
          + (i > 0 ? `<div class="restorerow"><button class="btn" type="button" data-restore="${H.revisions[i].id}">Restore this version</button></div>` : '');
      }
      box.hidden = !open;
      d.textContent = open ? 'Hide changes' : 'Show changes';
      d.setAttribute('aria-expanded', String(open));
      if (open) reveal(box);
      return;
    }
    const r = e.target.closest('[data-restore]');
    if (r) {
      if (!requireUser()) return;
      if (!confirm('Put the page back the way it was after this change? This adds a new change on top. Nothing is lost.')) return;
      r.disabled = true; r.textContent = 'Restoring…';
      try {
        await api(`/api/apps/${slug}/revert`, { method: 'POST', body: { rev_id: Number(r.dataset.restore), base_rev: H.revisions[0].id } });
        await load(); toast('Restored.');
        const top = $('.rev'); if (top) reveal(top);
      } catch (x) {
        toast(x.message); r.disabled = false; r.textContent = 'Restore this version';
      }
    }
  });
}

async function load() {
  H = await api(`/api/apps/${slug}/history`);
  render();
}

(async () => {
  const ready = boot();
  if (!slug) { $('#main').innerHTML = '<p class="empty">No page here.</p>'; intro(); return; }
  try { await load(); } catch (x) { $('#main').innerHTML = `<p class="empty">${esc(x.status === 404 ? 'That page isn\'t here.' : x.message)}</p>`; }
  intro();
  await ready;
  wire();
  // "see change" links from a person page land on #rev-<id>: mark it, open its diff, bring it into view
  const m = location.hash.match(/^#rev-(\d+)$/);
  const li = m && document.getElementById('rev-' + m[1]);
  if (li) { li.classList.add('hl'); li.querySelector('[data-diff]')?.click(); li.scrollIntoView({ block: 'center' }); }
})();
