// DJ AppShare — Leaderboard + People shared bits (12/18): rows, initials circles, period switch, URL state.
import { esc, betaBadge, plural, ghStats } from './common.js?v=20261219r2b';

export const PERIODS = [['week', 'This week'], ['month', 'This month'], ['all', 'All time']];
export const PERIOD_WORDS = { week: 'this week', month: 'this month', all: 'all time' };
export const num = n => Number(n || 0).toLocaleString('en-US');
// /people/<username> (Danny 12/19); an account that never picked one still has /people/<id>
const UNAME = /^[A-Za-z0-9_-]{3,30}$/;
export const personUrl = (id, username) => username && UNAME.test(username) ? `/people/${username}` : `/people/${Number(id)}`;
// "@username" under a real name; nothing when the name shown already is the username
// (no real name: the name IS the username, so the line stays empty but keeps its height, so rows line up: Sloane 12/19)
export const handle = p => p.username && p.name && p.name.toLowerCase() !== p.username.toLowerCase() ? `<span class="handle">@${esc(p.username)}</span>` : '<span class="handle" aria-hidden="true">&nbsp;</span>';

// URL state: ?period=week|month|all (default month) &by=votes|clicks (default votes)
export function readState() {
  const q = new URLSearchParams(location.search);
  const period = ['week', 'month', 'all'].includes(q.get('period')) ? q.get('period') : 'month';
  const by = q.get('by') === 'clicks' ? 'clicks' : 'votes';
  return { period, by };
}
export function stateQuery(st, withBy = true) {
  const q = new URLSearchParams();
  if (st.period !== 'month') q.set('period', st.period);
  if (withBy && st.by !== 'votes') q.set('by', st.by);
  const s = q.toString();
  return s ? '?' + s : '';
}

export const periodSeg = cur => `<div class="seg" data-name="period" role="group" aria-label="Time">${PERIODS.map(([v, t]) =>
  `<button type="button" data-v="${v}" aria-pressed="${v === cur}">${t}</button>`).join('')}</div>`;
export const modeSeg = (cur, long) => `<div class="seg sm" data-name="by" role="group" aria-label="Rank apps by">${[['votes', long ? 'Most up-voted' : 'Votes'], ['clicks', long ? 'Most clicked' : 'Clicks']].map(([v, t]) =>
  `<button type="button" data-v="${v}" aria-pressed="${v === cur}">${t}</button>`).join('')}</div>`;
// one click handler per page for both switches
export function wireSegs(root, onPick) {
  root.addEventListener('click', e => {
    const b = e.target.closest('.seg[data-name] button');
    if (!b || b.getAttribute('aria-pressed') === 'true') return;
    onPick(b.closest('.seg').dataset.name, b.dataset.v);
  });
}
export function markSegs(st) {
  document.querySelectorAll('.seg[data-name] button').forEach(b => {
    const k = b.closest('.seg').dataset.name;
    b.setAttribute('aria-pressed', String(st[k] === b.dataset.v));
  });
}

// initials circle (GitHub photo if we have one). Tint comes from the user id, so it never changes.
export const initials = n => String(n || '?').replace(/^dj\s+/i, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
export const tint = id => 'c' + (1 + (Math.abs(Number(id) || 0) % 4));
export function who(p, cls = '') {
  if (!p.id) return `<span class="avi anon ${cls}" aria-hidden="true">?</span>`;   // someone who hid themselves
  if (p.avatar) return `<span class="avi pic ${cls}" aria-hidden="true"><img src="${esc(p.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>`;
  return `<span class="avi ${tint(p.id)} ${cls}" aria-hidden="true">${esc(initials(p.name))}</span>`;
}

const thumb = a => a.shot ? `<span class="thumb"><img src="${esc(a.shot)}" alt="" loading="lazy"></span>` : '<span class="thumb none"></span>';
const byWho = a => a.builder ? (a.builder_id ? `by <a href="${personUrl(a.builder_id, a.builder_username)}">${esc(a.builder)}</a>` : `by ${esc(a.builder)}`) : '';
// a person's name: a link to their page, or plain "someone" if they chose to hide
const personName = p => p.id ? `<a class="name" href="${personUrl(p.id, p.username)}">${esc(p.name)}</a>${handle(p)}` : `<span class="name anon">${esc(p.name)}</span>`;
const pct = (n, top) => top ? Math.max(3, Math.round(100 * n / top)) : 0;

export function appRow(a, by, { full = false, top = 0 } = {}) {
  const unit = by === 'clicks' ? (a.score === 1 ? 'click' : 'clicks') : (a.score === 1 ? 'up-vote' : 'up-votes');
  // full list: the tagline gets its own line (ellipsis); "by <builder> · ↓ 12k · ★ 830" sits under it (Sloane 12/18)
  const meta = full ? [byWho(a), ghStats(a)].filter(Boolean).join(' · ') : '';
  const line = full ? esc(a.tagline) : byWho(a);
  return `<li class="rk${a.rank === 1 ? ' top1' : ''}">
    <span class="no">${a.rank}</span>${thumb(a)}
    <div class="body"><div class="nmrow"><a class="name" href="/app/${esc(a.slug)}">${esc(a.name)}</a>${betaBadge(a)}</div>
      ${line ? `<p class="line">${line}</p>` : ''}
      ${meta ? `<p class="line by">${meta}</p>` : ''}
      ${full ? `<div class="bar" aria-hidden="true"><i style="width:${pct(a.score, top)}%"></i></div>` : ''}</div>
    <div class="score"><b>${num(a.score)}</b><small>${unit}</small></div>
  </li>`;
}
export function builderRow(b, { full = false } = {}) {
  const apps = b.apps.length === 1 ? b.apps[0] : `${b.apps.length} apps: ${b.apps.slice(0, 3).join(', ')}${b.apps.length > 3 ? '…' : ''}`;
  return `<li class="rk person${b.rank === 1 ? ' top1' : ''}">
    <span class="no">${b.rank}</span>${who(b)}
    <div class="body">${personName(b)}
      <p class="line">${esc(apps)}</p>
      ${full ? `<div class="parts"><span class="part"><b>${num(b.votes)}</b> ${b.votes === 1 ? 'up-vote' : 'up-votes'}</span><span class="part"><b>${num(b.clicks)}</b> ${b.clicks === 1 ? 'click' : 'clicks'}</span></div>` : ''}</div>
    <div class="score"><b>${num(b.score)}</b><small>votes + clicks</small></div>
  </li>`;
}
export const contribBits = c => [[c.added, 'app added', 'apps added'], [c.edits, 'wiki edit', 'wiki edits'], [c.walks, 'walkthrough', 'walkthroughs']].filter(x => x[0]);
export function contribRow(c, { full = false } = {}) {
  const bits = contribBits(c);
  return `<li class="rk person${c.rank === 1 ? ' top1' : ''}">
    <span class="no">${c.rank}</span>${who(c)}
    <div class="body">${personName(c)}
      ${full ? `<div class="parts">${bits.map(x => `<span class="part"><b>${num(x[0])}</b> ${x[0] === 1 ? x[1] : x[2]}</span>`).join('')}</div>`
    : `<p class="line">${bits.map(x => `${num(x[0])} ${x[0] === 1 ? x[1] : x[2]}`).join(' · ')}</p>`}</div>
    <div class="score"><b>${num(c.score)}</b><small>${c.score === 1 ? 'thing' : 'things'} added</small></div>
  </li>`;
}
export const HOW = {
  apps: { votes: 'Up-votes from signed-in people. One per person per app.', clicks: 'Taps through to an app’s GitHub, site or download. Once per network per app per day.' },
  appsShort: { votes: 'Up-votes from signed-in people.', clicks: 'Taps out to GitHub, site or download.' },
  builders: 'Up-votes + clicks across every app they built (claimed apps only).',
  buildersShort: 'Up-votes + clicks across their apps.',
  contributors: 'Apps added + wiki edits + walkthroughs. Reverted edits don’t count.',
  contributorsShort: 'Apps added + wiki edits + walkthroughs.',
};
export function emptyLine(board, period, claimedAny) {
  if (board === 'builders' && !claimedAny) return 'No claimed apps yet. Built one? Claim it from its page.';
  if (period === 'week') return 'Nothing yet this week. Try This month.';
  if (period === 'month') return 'Nothing yet this month. Try All time.';
  return 'Nothing here yet.';
}
export const rowFor = (board, r, by, opts) => board === 'apps' ? appRow(r, by, opts) : board === 'builders' ? builderRow(r, opts) : contribRow(r, opts);
export { plural };
