// One person: who they are, apps built (claimed), apps added, recent edits. Nothing social: no follows, no follower counts.
import { $, boot, esc, betaBadge, safeUrl, host, fmtDate, ago, UP, ghStats, intro, openProfile } from './common.js?v=20261219r2b';
import { who, personUrl, num, plural } from './lbrows.js?v=20261219r2b';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
let d;
try { d = JSON.parse($('#data').textContent).person; } catch { d = null; }
const ICON = { site: 'globe', github: 'gh', instagram: 'ig', facebook: 'fb' };
function linkText(l) {
  try {
    const u = new URL(l.url);
    if (l.kind === 'github') return u.pathname.split('/')[1] || 'GitHub';
    if (l.kind === 'instagram') return '@' + (u.pathname.split('/')[1] || 'instagram');
    if (l.kind === 'facebook') return 'Facebook';
    return host(l.url);
  } catch { return l.kind; }
}
const shot = a => a.shot ? `<div class="shot"><img src="${esc(a.shot)}" alt="${esc(a.name)} screenshot" loading="lazy"></div>` : '<div class="shot none" aria-hidden="true"></div>';
const upbox = n => `<div class="upbox" aria-label="${plural(n, 'up-vote')}">${UP}<b>${num(n)}</b></div>`;
function builtCard(a) {
  return `<div class="mini">${shot(a)}
    <div><h3><a href="/app/${esc(a.slug)}">${esc(a.name)}</a>${betaBadge(a)}</h3><p>${esc(a.tagline)}</p>
      <div class="byline"><span>${esc(a.category)}</span><span class="claimed"><svg aria-hidden="true"><use href="#check"/></svg>Claimed</span>${ghStats(a)}${a.out ? `<a class="out" href="${esc(safeUrl(a.out.url))}" rel="noopener nofollow" target="_blank">${esc(a.out.kind)} ↗</a>` : ''}</div></div>
    ${upbox(a.votes)}</div>`;
}
function addedCard(a) {
  const by = a.builder ? (a.builder_id ? `Built by <a href="${personUrl(a.builder_id, a.builder_username)}">${esc(a.builder)}</a>` : `Built by ${esc(a.builder)}`) : '';
  return `<div class="mini">${shot(a)}
    <div><h3><a href="/app/${esc(a.slug)}">${esc(a.name)}</a>${betaBadge(a)}</h3><p>${esc(a.tagline)}</p>
      <div class="byline">${by ? `<span>${by}</span>` : ''}<span>Added ${fmtDate(a.added_at, true)}</span></div></div>
    ${upbox(a.votes)}</div>`;
}
const when = t => Date.now() / 1000 - t < 7 * 86400 ? ago(t) : fmtDate(t, true);
function editRow(e) {
  const app = `<a href="/app/${esc(e.slug)}">${esc(e.app)}</a>`;
  const change = `<a href="/app/${esc(e.slug)}/history#rev-${Number(e.rev)}">see change</a>`;
  if (e.type === 'added') return `<li><svg aria-hidden="true"><use href="#plus"/></svg><span>Added ${app}<small>${when(e.at)}</small></span></li>`;
  if (e.type === 'video') return `<li><svg aria-hidden="true"><use href="#play"/></svg><span>Added a walkthrough to ${app}<small>${when(e.at)} · ${change}</small></span></li>`;
  if (e.type === 'video_off') return `<li><svg aria-hidden="true"><use href="#pen"/></svg><span>Took a walkthrough off ${app}<small>${when(e.at)} · ${change}</small></span></li>`;
  if (e.type === 'restore') return `<li><svg aria-hidden="true"><use href="#pen"/></svg><span>Restored an earlier version of ${app}<small>${when(e.at)} · ${change}</small></span></li>`;
  return `<li><svg aria-hidden="true"><use href="#pen"/></svg><span>Edited ${app}${e.what.length ? ': ' + esc(e.what.join(', ')) : ''}<small>${when(e.at)} · ${change}</small></span></li>`;
}

const ready = boot();
// your own page: an Edit profile button (reloads after a save so the page shows the new profile)
ready.then(m => {
  const me = m && m.user;
  if (!d || !me || me.id !== d.id) return;
  const h = document.querySelector('.phero > div');
  if (h) h.insertAdjacentHTML('beforeend', '<p class="pedit"><button class="btn" type="button" id="peditbtn">Edit profile</button></p>');
  document.getElementById('peditbtn')?.addEventListener('click', () => openProfile());
  document.addEventListener('profile-saved', () => location.reload());
});
document.body.insertAdjacentHTML('afterbegin', `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><symbol id="plus" viewBox="0 0 16 16"><path fill="none" stroke="currentColor" stroke-width="1.7" d="M8 2.5v11M2.5 8h11"/></symbol></svg>`);
if (!d) $('#main').innerHTML = '<p class="lbempty">This person isn’t here.</p>';
else {
  const c = d.counts;
  const chips = [[c.built, 'app built', 'apps built'], [c.added, 'app added', 'apps added'], [c.edits, 'wiki edit', 'wiki edits'], [c.walks, 'walkthrough', 'walkthroughs']]
    .filter(x => x[0]).map(x => `<span class="part"><b>${num(x[0])}</b> ${x[0] === 1 ? x[1] : x[2]}</span>`).join('');
  const since = new Date(d.since * 1000);
  const links = d.links.map(l => `<a href="${esc(safeUrl(l.url))}" rel="noopener nofollow me" target="_blank"><svg aria-hidden="true"><use href="#${ICON[l.kind]}"/></svg>${esc(linkText(l))}</a>`).join('');
  $('#main').innerHTML = `
    <p class="crumb"><a href="/people">People</a> / ${esc(d.name)}</p>
    <section class="phero">
      ${who(d)}
      <div>
        <h1>${esc(d.name)}</h1>
        ${d.username && d.name.toLowerCase() !== d.username.toLowerCase() ? `<p class="phandle">@${esc(d.username)}</p>` : ''}
        ${d.line ? `<p>${esc(d.line)}</p>` : ''}
        ${d.bio ? `<p class="pbio">${esc(d.bio)}</p>` : ''}
        <div class="plinks">${links}${d.since ? `<span class="since">On DJ AppShare since ${MON[since.getUTCMonth()]} ${since.getUTCFullYear()}</span>` : ''}</div>
        ${chips ? `<div class="facts3">${chips}</div>` : ''}
      </div>
    </section>
    <div class="pcols${d.built.length || d.added.length ? '' : ' solo'}">
      ${d.built.length || d.added.length ? `<div class="sec">
        ${d.built.length ? `<h2>Apps built</h2>${d.built.map(builtCard).join('')}` : ''}
        ${d.added.length ? `<h2>Apps added to the wiki</h2>${d.added.map(addedCard).join('')}` : ''}
      </div>` : ''}
      <aside class="sec pside" aria-label="Recent edits">
        <h2>Recent edits</h2>
        ${d.recent.length ? `<ul class="edits">${d.recent.map(editRow).join('')}</ul>` : '<p class="lbempty">No edits yet.</p>'}
        ${c.edits > d.recent.length ? `<p class="lbcount">${plural(c.edits, 'wiki edit')} in all.</p>` : ''}
      </aside>
    </div>`;
}
intro();
