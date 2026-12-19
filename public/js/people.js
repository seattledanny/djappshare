// People: A–Z, no ranks. Find a person, Everyone / Builders, letter jump bar. "DJ " is ignored for sorting.
import { $, api, boot, esc, intro } from './common.js?v=20261219r2b';
import { who, personUrl, handle, plural } from './lbrows.js?v=20261219r2b';

const key = n => String(n).replace(/^dj\s+/i, '').toLowerCase();
const letterOf = n => { const c = key(n).charAt(0).toUpperCase(); return /[A-Z]/.test(c) ? c : '#'; };
function subLine(p) {
  const bits = [];
  if (p.built.length) bits.push('Built ' + p.built.slice(0, 2).join(', ') + (p.built.length > 2 ? ' +' + (p.built.length - 2) : ''));
  if (p.added) bits.push('added ' + plural(p.added, 'app'));
  if (p.edits && (bits.length || p.walks)) bits.push(plural(p.edits, 'edit'));
  else if (p.edits) bits.push('Fixed ' + plural(p.pages, 'page'));
  if (p.walks) bits.push(plural(p.walks, 'walkthrough'));
  const s = bits.join(' · ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
let people = [], st = { q: '', who: 'all' };

function draw() {
  const list = people.filter(p => (st.who === 'all' || p.built.length) && (!st.q || p.name.toLowerCase().includes(st.q)));
  const g = new Map();
  for (const p of list) { const L = letterOf(p.name); if (!g.has(L)) g.set(L, []); g.get(L).push(p); }
  $('#pcount').textContent = plural(list.length, 'person', 'people');
  $('#az').innerHTML = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(L => g.has(L)
    ? `<a href="#L-${L}" aria-label="Jump to ${L}">${L}</a>` : `<span aria-hidden="true">${L}</span>`).join('');
  const order = [...g.keys()].sort((a, b) => (a === '#') - (b === '#') || a.localeCompare(b));
  $('#groups').innerHTML = list.length ? order.map(L => `<div class="grp"><h2 class="letter" id="L-${L === '#' ? 'other' : L}">${L}</h2><ul class="plist">${g.get(L).map(p =>
    `<li><a class="prow" href="${personUrl(p.id, p.username)}">${who(p)}<span><span class="nm">${esc(p.name)}</span>${handle(p)}${p.built.length ? '<span class="role">Builder</span>' : ''}<span class="sub">${esc(subLine(p))}</span></span><span class="go" aria-hidden="true">›</span></a></li>`).join('')}</ul></div>`).join('')
    : `<p class="lbempty">${people.length ? 'Nobody by that name yet.' : 'Nobody here yet.'}</p>`;
}

boot();
$('#pform').addEventListener('submit', e => e.preventDefault());
$('#pq').addEventListener('input', e => { st.q = e.target.value.trim().toLowerCase(); draw(); });
document.addEventListener('click', e => {
  const b = e.target.closest('.seg[data-name="who"] button');
  if (!b) return;
  st.who = b.dataset.v;
  document.querySelectorAll('.seg[data-name="who"] button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  draw();
});
try {
  people = (await api('/api/people')).people;
  draw();
} catch (x) { $('#pcount').textContent = ''; $('#groups').innerHTML = `<p class="lbempty">${esc(x.message)}</p>`; }
intro();
