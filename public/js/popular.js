// "Most clicked" board: clicks from DJ AppShare out to each app's own links. Not downloads.
import { $, $$, api, boot, esc, betaBadge } from './common.js?v=20261218li';

const num = n => Number(n || 0).toLocaleString('en-US');
let range = new URLSearchParams(location.search).get('range') === 'all' ? 'all' : '30';
let seq = 0;

async function load() {
  const my = ++seq;
  $$('[data-range]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.range === range)));
  const list = $('#board');
  try {
    const r = await api('/api/clicks/top' + (range === 'all' ? '?range=all' : ''));
    if (my !== seq) return; // a newer tab click won
    $('#count').textContent = `${num(r.total)} ${r.total === 1 ? 'click' : 'clicks'} out ${range === 'all' ? 'all time' : 'in the last 30 days'}`;
    const top = r.apps[0] ? r.apps[0].n : 0;
    // ties share a rank (1, 2, 2, 4)
    const rank = r.apps.map((a, i) => r.apps.findIndex(b => b.n === a.n) + 1);
    list.innerHTML = r.apps.length ? r.apps.map((a, i) => `<li${rank[i] === 1 ? ' class="first"' : ''}>
        <span class="rank mono">${rank[i]}</span>
        <div class="bmain">
          <a class="bname" href="/app/${esc(a.slug)}">${esc(a.name)}</a>${betaBadge(a)}
          <p>${esc(a.tagline)}</p>
          <span class="bbar" aria-hidden="true"><i style="width:${top ? Math.max(4, Math.round(a.n / top * 100)) : 0}%"></i></span>
        </div>
        <span class="bn"><b class="mono">${num(a.n)}</b> ${a.n === 1 ? 'click' : 'clicks'}</span>
      </li>`).join('') : `<li class="empty">No clicks ${range === 'all' ? 'yet' : 'in the last 30 days'}. <a href="/">Browse the apps</a>.</li>`;
  } catch (x) {
    if (my !== seq) return;
    $('#count').textContent = '';
    list.innerHTML = `<li class="empty">${esc(x.message)}</li>`;
  }
}

boot();
document.addEventListener('click', e => {
  const b = e.target.closest('[data-range]');
  if (!b || b.dataset.range === range) return;
  range = b.dataset.range;
  history.replaceState(null, '', range === 'all' ? '?range=all' : location.pathname);
  load();
});
load();
