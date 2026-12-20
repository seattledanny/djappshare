import { $, $$, api, boot, esc, safeUrl, host, fmtDate, ago, plural, bump, reveal, stagger, toast, requireUser, openDialog, closeDialog, state, UP, betaBadge, GH_NOTE, intro } from './common.js?v=20261220sc';
import { openEditor } from './edit.js?v=20261220sc';

const boot0 = JSON.parse($('#data').textContent || '{}');
let a = boot0.app;

const initials = n => (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
const fmtDur = s => s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '';
const LINK_ICON = { site: ['globe', 'Site'], github: ['gh', 'GitHub'], instagram: ['ig', 'Instagram'], facebook: ['fb', 'Facebook'] };

const SECTION_KEYS = { basics: ['name'], shots: ['shots'], about: ['about'], links: ['website_url'], builder: ['builder_line'], support: ['support_url'] };
const SUPPORT_SITE = { 'buymeacoffee.com': 'Buy Me a Coffee', 'ko-fi.com': 'Ko-fi', 'github.com': 'GitHub Sponsors' };
const num = n => Number(n || 0).toLocaleString('en-US');
const isLocked = section => (a.locked || []).some(k => SECTION_KEYS[section].includes(k));
const pageLocked = () => a.page_locked && !(state.me.user && state.me.user.mod) && !a.is_builder;   // the claimed builder can still edit
function edBtn(section, label = 'Edit') {
  if (pageLocked()) return `<span class="lockchip" title="A moderator locked this page from edits."><svg><use href="#lock"/></svg>Locked</span>`;
  if (isLocked(section)) return `<span class="lockchip" title="The builder claimed this page. Only they can change this."><svg><use href="#lock"/></svg>Builder only</span>`;
  return `<button class="edbtn" type="button" data-edit="${section}"><svg><use href="#pen"/></svg>${label}</button>`;
}

function primaryButton() {
  if (a.source === 'github' && a.download_url) {
    const isRelease = a.download_url.includes('/releases/');
    return `<a class="btn primary big" data-out="out" href="${esc(safeUrl(a.download_url))}" rel="noopener nofollow" target="_blank">${isRelease ? 'Download on GitHub' : 'Get it on GitHub'} ↗</a>`;
  }
  if (a.website_url) return `<a class="btn primary big" data-out="out" href="${esc(safeUrl(a.website_url))}" rel="noopener nofollow" target="_blank">Visit site ↗</a>`;
  return '';   // no public link: no button (a Beta shows its badge by the name)
}

function aboutHtml(text) {
  if (!text) return '';
  const blocks = text.split(/\n{2,}/);
  return blocks.map(b => {
    const lines = b.split('\n');
    if (lines.every(l => /^\s*[-*]\s+/.test(l))) return `<ul>${lines.map(l => `<li>${esc(l.replace(/^\s*[-*]\s+/, ''))}</li>`).join('')}</ul>`;
    return `<p>${esc(b)}</p>`;
  }).join('');
}

function head() {
  const badges = [];
  if (a.source === 'github') badges.push('<span class="badge"><svg><use href="#gh"/></svg>GitHub</span>');
  else badges.push('<span class="badge"><svg><use href="#globe"/></svg>Website</span>');
  if (a.pricing.includes('Open source')) badges.push('<span class="badge os"><svg><use href="#branch"/></svg>Open source</span>');
  for (const p of a.platforms) badges.push(`<span class="badge soft">${esc(p)}</span>`);
  for (const p of a.pricing.filter(x => x !== 'Open source')) badges.push(`<span class="badge soft">${esc(p)}</span>`);
  for (const t of a.tags) badges.push(`<span class="tag static">${esc(t)}</span>`);
  const upd = a.source === 'github' ? (a.repo_updated || a.updated_at) : a.updated_at;
  const rel = a.release_tag ? ` · release ${esc(a.release_tag)}` : '';
  const second = a.source === 'github' && a.website_url ? `<a class="btn big" data-out="out" href="${esc(safeUrl(a.website_url))}" rel="noopener nofollow" target="_blank">Website ↗</a>` : '';
  return `
  <div class="crumbrow">
    <nav class="crumb"><a href="/">All apps</a> / <a href="/?cat=${encodeURIComponent(a.category)}">${esc(a.category)}</a></nav>
    <p class="wikibar"><span class="hide-s">Wiki page · ${a.last_edit ? `edited ${ago(a.last_edit.at)} by <b>${esc(a.last_edit.who)}</b>` : `started ${fmtDate(a.created_at, true)} by <b>${esc(a.shared_by)}</b>`}</span><a href="/app/${a.slug}/history"><svg><use href="#clock"/></svg>History${a.edits ? ` <span class="mono">${a.edits}</span>` : ''}</a></p>
  </div>
  ${a.hidden ? '<p class="notice warn">Hidden from the list (reports or removed). Only moderators see this.</p>' : ''}
  ${a.page_locked ? (a.is_builder ? '<p class="notice">A moderator locked this page from edits by others. You built this app, so you can still edit it.</p>' : '<p class="notice">A moderator locked this page from edits. Comments still work: leave one if something needs fixing.</p>') : ''}
  <div class="apphead" id="sec-head">
    <div>
      <h1>${esc(a.name)}${betaBadge(a)}</h1>
      <p class="lede">${esc(a.tagline)}</p>
      <div class="badges">${badges.join('')}</div>
      <div class="updated">Last updated <b>${fmtDate(upd)}</b>${rel}<span class="sep" aria-hidden="true"></span>${edBtn('basics', 'Edit details')}</div>
    </div>
    <div class="actions">
      <div class="toprow">
        <div class="vote row">
          <button class="up" type="button" id="vote" aria-pressed="${a.voted}" aria-label="Vote up, ${a.votes} votes">${UP}<span class="n">${a.votes}</span></button>
        </div>
        ${primaryButton()}
        ${second}
      </div>
      <p class="risk"><svg><use href="#warn"/></svg>We don't check apps. Download at your own risk.</p>
      ${a.link_status === 'dead' ? '<p class="notice warn">Our weekly check couldn\'t reach this link. It may be gone.</p>' : ''}
    </div>
  </div>`;
}

function gallery() {
  if (!a.shots.length) return `<div class="noshots" id="sec-shots"><span>No screenshots yet.</span>${edBtn('shots', 'Add screenshots')}</div>`;
  const thumbs = a.shots.length > 1 ? `<div class="thumbs">${a.shots.map((s, i) =>
    `<button type="button" data-src="${esc(safeUrl(s))}"${i ? '' : ' aria-current="true"'} aria-label="Screenshot ${i + 1}"><img src="${esc(safeUrl(s))}" alt="" loading="lazy"></button>`).join('')}</div>` : '';
  return `<div class="gallery" id="sec-shots"><div class="main"><img id="big" src="${esc(safeUrl(a.shots[0]))}" alt="${esc(a.name)} screenshot"></div>${thumbs}<div class="secedit">${edBtn('shots', 'Edit screenshots')}</div></div>`;
}

function videos() {
  const vids = a.videos || [];
  const pinned = vids.find(v => v.pinned);
  const rest = vids.filter(v => !v.pinned);
  const canDel = v => !!v.removable;
  const pin = pinned ? `
    <h2>Builder's walkthrough</h2>
    <a class="vid${pinned.thumb ? '' : ' none'}" href="${esc(safeUrl(pinned.url))}" rel="noopener nofollow" target="_blank" aria-label="Play the builder's walkthrough on ${esc(pinned.provider)}">
      ${pinned.thumb ? `<img src="${esc(safeUrl(pinned.thumb))}" alt="" loading="lazy">` : ''}
      <span class="play"><span><svg><use href="#play"/></svg></span></span>
      <span class="cap"><span><span class="pin">Pinned</span><b>${esc(pinned.title || 'Walkthrough')}</b></span><span>${esc(pinned.provider)}${pinned.duration ? ' · ' + fmtDur(pinned.duration) : ''}</span></span>
    </a>` : '';
  const list = rest.length ? `<ul class="vidlist">${rest.map(v => `<li>
      <a class="th${v.thumb ? '' : ' none'}" href="${esc(safeUrl(v.url))}" rel="noopener nofollow" target="_blank" aria-label="Play on ${esc(v.provider)}">${v.thumb ? `<img src="${esc(safeUrl(v.thumb))}" alt="" loading="lazy">` : ''}</a>
      <div><div class="t"><a href="${esc(safeUrl(v.url))}" rel="noopener nofollow" target="_blank" style="text-decoration:none">${esc(v.title || v.provider + ' video')}</a></div>
      <div class="m">${esc(v.provider)} · added by ${esc(v.who || 'someone')}
        <button class="linkbtn" type="button" data-report-video="${v.id}" style="margin-left:8px">Report</button>${canDel(v) ? `<button class="linkbtn del" type="button" data-del-video="${v.id}">Take off</button>` : ''}</div></div>
      <span class="len">${fmtDur(v.duration)}</span></li>`).join('')}</ul>` : '';
  return `<section class="videos" id="videos">
    ${pin}
    <h2${pinned ? ' style="margin-top:var(--s5)"' : ''}>Walkthroughs <span class="mono" style="color:var(--ink-3);font-weight:400;font-size:var(--t-sm)">${rest.length}</span></h2>
    ${list || '<p class="smallnote" style="margin:0">No walkthroughs yet. Made a short video? Add the link.</p>'}
    <form class="addvid" id="addvid" novalidate>
      <label class="sr" for="vl">Add a video link</label>
      <input id="vl" type="url" placeholder="Paste a YouTube, Vimeo, Loom or Instagram link">
      <button class="btn" type="submit">Add a video link</button>
    </form>
    <p class="formerr" id="vlerr"></p>
    <p class="smallnote">Links only. Short walkthroughs work best. Anyone signed in can add or take one off.${a.claimed ? ' The builder\'s own video is pinned on top.' : ''}</p>
  </section>`;
}

function commentHtml(c, replies) {
  const mine = c.mine || (state.me.user && state.me.user.mod);
  return `<li class="c" id="c${c.id}">
    <div class="who"><b>${esc(c.who)}</b>${c.builder ? '<span class="builder">Builder</span>' : ''}<time datetime="${new Date(c.created_at * 1000).toISOString()}">${ago(c.created_at)}</time></div>
    <p>${esc(c.body)}</p>
    <div class="tools"><button class="linkbtn" type="button" data-reply="${c.id}">Reply</button><button class="linkbtn" type="button" data-report-comment="${c.id}">Report</button>${mine ? `<button class="linkbtn" type="button" data-del-comment="${c.id}">Delete</button>` : ''}</div>
    ${replies ? `<ul class="replies">${replies.map(r => commentHtml(r, null)).join('')}</ul>` : ''}
  </li>`;
}

function thread() {
  const list = a.comments_list || [];
  const top = list.filter(c => !c.parent_id);
  const kids = id => list.filter(c => c.parent_id === id);
  return `<section class="thread" id="comments">
    <h2>Comments <span class="mono" style="color:var(--ink-3);font-weight:400">${list.length}</span></h2>
    <form class="compose" id="compose" novalidate>
      <label class="sr" for="cbody">Add a comment</label>
      <textarea id="cbody" maxlength="2000" placeholder="Ask a question or share how you use it"></textarea>
      <div class="row"><span>Plain text. Be kind. Links are OK.</span><button class="btn primary" type="submit">Post</button></div>
      <p class="formerr" id="cerr"></p>
    </form>
    ${top.length ? `<ul class="comments">${top.map(c => commentHtml(c, kids(c.id))).join('')}</ul>` : '<p class="smallnote">No comments yet. Be the first.</p>'}
  </section>`;
}

function builtBy() {
  const b = a.builder;
  const unclaimed = !a.claimed;
  // the claimed builder's own profile (photo, heading, about, links) wins over the page's Built by fields
  const pr = a.builder_profile || {};
  // a claimed app shows the claimer's own name next to their photo; the page's builder name, if different, stays as a small "Listed as" line
  const who = pr.name || b.name || 'Unknown';
  const listed = pr.name && b.name && b.name.trim().toLowerCase() !== pr.name.trim().toLowerCase() ? b.name : '';
  const pic = pr.photo || b.avatar;
  const ph = pic ? `<span class="ph" aria-hidden="true"><img src="${esc(safeUrl(pic))}" alt=""></span>` : `<span class="ph" aria-hidden="true">${esc(initials(who))}</span>`;
  const blinks = [...(b.links || [])];
  if (pr.site && !blinks.some(l => l.kind === 'site')) blinks.unshift({ kind: 'site', url: pr.site });
  if (pr.social && !blinks.some(l => l.kind === pr.social.kind)) blinks.push({ kind: pr.social.kind, url: pr.social.url });
  const line = pr.heading || b.line;
  const nm = pr.id ? `<a href="${pr.username && /^[A-Za-z0-9_-]{3,30}$/.test(pr.username) ? '/people/' + pr.username : '/people/' + Number(pr.id)}">${esc(who)}</a>` : esc(who);
  const links = blinks.map(l => LINK_ICON[l.kind] ? `<a href="${esc(safeUrl(l.url))}" rel="noopener nofollow" target="_blank"><svg><use href="#${LINK_ICON[l.kind][0]}"/></svg>${LINK_ICON[l.kind][1]}</a>` : '').join('');
  const note = a.source === 'github' ? 'From the GitHub repo owner' : 'Named by the person who shared it';
  // Self-claim (Danny 12/20): no email, no Danny step. Website apps: say so (trust). GitHub apps: the repo owner's GitHub sign-in.
  let claim = '';
  if (unclaimed && a.can_claim && a.source === 'website') {
    claim = `<div class="claimbox" style="display:block"><b>Did you build this?</b>Claim it to get the builder badge here and on your profile. Then only you edit the Built by box and download link, your video gets pinned, and you can add a Support link.<button class="btn" type="button" id="claimbtn"><svg><use href="#check"/></svg>I built this: claim it</button></div>`;
  } else if (unclaimed && a.can_claim) {
    const u = state.me.user;
    let btn;
    if (u && a.is_owner) btn = '<button class="btn" type="button" id="claimbtn"><svg viewBox="0 0 16 16"><use href="#gh"/></svg>Claim this app</button>';
    else if (u && u.github_login) btn = `<p class="ghost-note" style="margin:var(--s2) 0 0">You're signed in as ${esc(u.github_login)}. Only ${esc(b.login)} can claim this.</p>`;
    else if (state.me.github) btn = `<a class="btn" href="/api/auth/github?next=${encodeURIComponent(location.pathname)}"><svg viewBox="0 0 16 16"><use href="#gh"/></svg>Claim this app</a>`;
    else btn = '<p class="ghost-note" style="margin:var(--s2) 0 0">GitHub sign-in is coming soon.</p>';
    claim = `<div class="claimbox" style="display:block"><b>Did you build this?</b>Sign in with the GitHub account that owns the repo (${esc(b.login)}) to get the builder badge here and on your profile. Then only you edit the Built by box and download link, your video gets pinned, and you can add a Support link.${btn}</div>`;
  }
  const contrib = a.contributors || [];
  const shown = contrib.slice(0, 5).map(c => `<b>${esc(c.who)}</b>`);
  const total = Math.max(a.contributors_total || 0, contrib.length);
  const more = total > 5 ? ` and ${total - 5} more` : '';
  return `<section class="builtby" id="sec-builder" aria-label="Built by">
      <p class="lbl"><span class="lbltxt">Built by</span> ${unclaimed ? `<span class="unclaimed-note" style="display:inline">${note}</span>` : '<span class="claimed"><svg width="12" height="12"><use href="#check"/></svg>Claimed</span>'}<span class="lblr">${edBtn('builder')}</span></p>
      <div class="who">${ph}<div><div class="nm">${nm}</div>${listed ? `<div class="listed">Listed as ${esc(listed)}</div>` : ''}${pr.username ? `<div class="bbhandle">@${esc(pr.username)}</div>` : b.login && a.source === 'github' ? `<div style="font-size:13px;color:var(--ink-3)">@${esc(b.login)}</div>` : ''}</div></div>
      ${line ? `<p class="line">${esc(line)}</p>` : '<div style="height:var(--s3)"></div>'}
      ${pr.bio ? `<p class="line bbio">${esc(pr.bio)}</p>` : ''}
      ${links ? `<div class="links">${links}</div>` : ''}
      ${support()}
    </section>
    <div class="credits">
      <p class="sharedby">Started by <b>${esc(a.shared_by)}</b> · ${fmtDate(a.created_at)}</p>
      ${contrib.length ? `<p class="sharedby">Contributors ${shown.join(', ')}${more}</p>` : ''}
    </div>
    ${claim}`;
}

// The builder's tip jar: a plain link out. Shown when set; the builder (or admin) sees an add/change control.
function support() {
  const mine = !(a.locked || []).includes('support_url') && !pageLocked() && !!state.me.user;
  if (!a.support_url) return mine ? `<div class="support"><button class="linkbtn" type="button" data-edit="support"><svg><use href="#heart"/></svg>Add a Support link</button></div>` : '';
  let site = '';
  try { const h = new URL(a.support_url).hostname.replace(/^www\./, ''); site = SUPPORT_SITE[h] || h; } catch { }
  return `<div class="support">
      <a class="btn" data-out="support" href="${esc(safeUrl(a.support_url))}" rel="noopener nofollow" target="_blank"><svg><use href="#heart"/></svg>Support the builder ↗</a>
      <p>On ${esc(site)}. Tips go straight to the builder. DJ AppShare never touches the money.${mine ? ' <button class="linkbtn" type="button" data-edit="support">Change</button>' : ''}</p>
    </div>`;
}

function facts() {
  const rows = [['Status', a.status === 'beta' ? betaBadge(a) : 'Released']];
  if (a.source === 'github') rows.push(['Source', `<a data-out="out" href="${esc(safeUrl(a.repo_url))}" rel="noopener nofollow" target="_blank">GitHub repo ↗</a>`]);
  else rows.push(['Website', a.website_url ? `<a data-out="out" href="${esc(safeUrl(a.website_url))}" rel="noopener nofollow" target="_blank">${esc(host(a.website_url))} ↗</a>` : 'No public link']);
  if (a.website_url && a.source === 'github') rows.push(['Website', `<a data-out="out" href="${esc(safeUrl(a.website_url))}" rel="noopener nofollow" target="_blank">${esc(host(a.website_url))} ↗</a>`]);
  if (a.source === 'github') {
    if (a.downloads != null) rows.push(['Downloads', `<span class="mono">${num(a.downloads)}</span> <span class="dim" title="${GH_NOTE}">release files <span class="tip" aria-hidden="true">ⓘ</span><span class="sr">. GitHub doesn’t count clones or source-zip downloads.</span></span>`]);
    rows.push(['Stars', `<span class="mono">${a.stars == null ? '—' : num(a.stars)}</span>${a.forks != null ? ` <span class="dim">· ${num(a.forks)} ${a.forks === 1 ? 'fork' : 'forks'}</span>` : ''}`]);
    if (a.release_tag) rows.push(['Latest release', `${esc(a.release_tag)}${a.release_date ? ' · ' + fmtDate(a.release_date) : ''}`]);
    rows.push(['Last push', fmtDate(a.repo_updated || a.updated_at)]);
    rows.push(['License', a.license ? esc(a.license) + (a.pricing.includes('Open source') ? ' (open source)' : '') : 'None listed']);
  } else rows.push(['Updated', fmtDate(a.updated_at)]);
  rows.push(['Category', esc(a.category)]);
  rows.push(['Runs on', a.platforms.length ? esc(a.platforms.join(', ')) : 'Not set']);
  const price = a.pricing.filter(x => x !== 'Open source');
  rows.push(['Price', price.length ? esc(price.join(', ')) : (a.pricing.length ? 'Free' : 'Not set')]);
  rows.push(['Listed', fmtDate(a.created_at)]);
  const c = a.clicks || {};
  rows.push(['Clicks out', `<span class="mono">${num(c.d30)}</span> <span class="dim nowrap">last 30 days</span>${c.total > c.d30 ? ` <span class="dim nowrap">· ${num(c.total)} all time</span>` : ''}`]);
  if (a.support_url && 'support_d30' in c) rows.push(['Support clicks', `<span class="mono">${num(c.support_d30)}</span> <span class="dim">last 30 days · only the builder sees this</span>`]);
  return `<div class="facts" id="sec-links" style="position:static">
    <div class="factshead"><span>Details</span>${edBtn('links', 'Edit links + status')}</div>
    <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    <p class="clicknote">Clicks out = taps from this page to the app's own links. ${a.source === 'github' ? 'Downloads, stars and forks come from GitHub once a day. GitHub doesn’t count clones or source-zip downloads.' : 'This app lives on the builder’s own site, so we can’t see its real downloads.'} <a href="/popular">Most clicked</a></p>
    <hr>
    <div class="editlinks">
      <a class="linkbtn" href="/app/${a.slug}/history">Page history</a>
      <button class="linkbtn" type="button" id="reportapp">Report this page</button>
      ${a.can_unclaim ? `<button class="linkbtn danger" type="button" id="unclaimbtn">${a.is_builder ? 'Remove me as the builder' : 'Remove builder'}</button>` : ''}
      ${a.can_remove ? '<button class="linkbtn danger" type="button" id="removeapp">Remove this page</button>' : ''}
    </div>
  </div>`;
}

function render() {
  document.body.classList.toggle('unclaimed', !a.claimed);
  $('#main').innerHTML = `${head()}${gallery()}
  <div class="cols">
    <div>
      <div class="prose" id="sec-about"><div class="sechead"><h2>What it does</h2>${edBtn('about')}</div>${a.about ? aboutHtml(a.about) : '<p class="smallnote">Nobody has written this yet. Know the app? Tap Edit and add a few lines.</p>'}</div>
      ${videos()}
      ${thread()}
    </div>
    <aside aria-label="Credits and details" style="align-self:start">${builtBy()}${facts()}</aside>
  </div>`;
}

async function refresh() {
  const r = await api(`/api/apps/${a.slug}`);
  a = r.app; render();
}

let reportTarget = null;
function openReport(type, id) {
  if (!requireUser()) return;
  reportTarget = { type, id };
  $('#rt').textContent = type === 'app' ? 'Report this page' : type === 'comment' ? 'Report this comment' : 'Report this video';
  $('#rerr').textContent = '';
  openDialog($('#report'));
}

function wire() {
  const rep = $('#report');
  rep.addEventListener('click', e => { if (e.target === rep) closeDialog(rep); });
  rep.addEventListener('keydown', e => { if (e.key === 'Escape') closeDialog(rep); });
  $('#rcancel').onclick = () => closeDialog(rep);
  rep.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const reason = rep.querySelector('input[name=r]:checked').value;
    const body = reportTarget.type === 'app' ? { type: 'app', slug: a.slug, reason } : { type: reportTarget.type, id: reportTarget.id, reason };
    try { await api('/api/report', { method: 'POST', body }); closeDialog(rep); toast('Thanks. Report sent.'); }
    catch (x) { $('#rerr').textContent = x.message; }
  };
  if (location.hash === '#report') openReport('app');

  // count a click out (fire and forget; the link opens in a new tab either way)
  const sendClick = e => {
    const l = e.target.closest && e.target.closest('a[data-out]');
    if (!l || (e.type === 'auxclick' && e.button !== 1)) return;
    try { fetch(`/api/apps/${a.slug}/click`, { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: l.dataset.out }) }).catch(() => {}); } catch { }
  };
  if (!window.__clickWired) { window.__clickWired = true; document.addEventListener('click', sendClick); document.addEventListener('auxclick', sendClick); }

  document.addEventListener('click', async e => {
    const t = e.target;
    const th = t.closest('.thumbs button');
    if (th) {
      const big = $('#big');
      const swap = () => { big.src = th.dataset.src; };
      if (big.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) { big.style.opacity = 0; setTimeout(() => { swap(); big.style.opacity = 1; }, 120); } else swap();
      $$('.thumbs button').forEach(x => x.removeAttribute('aria-current')); th.setAttribute('aria-current', 'true');
      return;
    }
    if (t.closest('#vote')) {
      if (!requireUser()) return;
      const up = $('#vote'), n = up.querySelector('.n');
      const was = a.voted;
      a.voted = !was; a.votes += was ? -1 : 1;
      up.setAttribute('aria-pressed', String(a.voted)); n.textContent = a.votes; bump(up, n);
      try { const r = await api(`/api/apps/${a.slug}/vote`, { method: 'POST' }); a.voted = r.voted; a.votes = r.votes; }
      catch (x) { a.voted = was; a.votes += was ? 1 : -1; toast(x.message); }
      up.setAttribute('aria-pressed', String(a.voted)); n.textContent = a.votes; up.setAttribute('aria-label', `Vote up, ${a.votes} votes`);
      return;
    }
    if (t.closest('#reportapp')) return openReport('app');
    const ed = t.closest('[data-edit]');
    if (ed) {
      if (!requireUser()) return;
      const section = ed.dataset.edit;
      return openEditor(a, section, async () => { await refresh(); toast('Saved. Thanks for helping.'); const el = $(`#sec-${section === 'basics' ? 'head' : section === 'support' ? 'builder' : section}`); if (el) reveal(el); });
    }
    if (t.closest('#removeapp')) {
      if (!confirm(`Remove the ${a.name} page? This takes it off the wiki.`)) return;
      try { await api(`/api/apps/${a.slug}`, { method: 'DELETE' }); location.href = '/'; } catch (x) { toast(x.message); }
      return;
    }
    if (t.dataset.reportComment) return openReport('comment', Number(t.dataset.reportComment));
    if (t.dataset.reportVideo) return openReport('video', Number(t.dataset.reportVideo));
    if (t.dataset.delComment) {
      if (!confirm('Delete this comment?')) return;
      try { await api(`/api/comments/${t.dataset.delComment}`, { method: 'DELETE' }); await refresh(); toast('Deleted.'); } catch (x) { toast(x.message); }
      return;
    }
    if (t.dataset.delVideo) {
      if (!requireUser()) return;
      if (!confirm('Take this video off? It stays in the page history and can be put back.')) return;
      try { await api(`/api/videos/${t.dataset.delVideo}`, { method: 'DELETE' }); await refresh(); toast('Taken off.'); } catch (x) { toast(x.message); }
      return;
    }
    if (t.dataset.reply) {
      if (!requireUser()) return;
      const li = t.closest('.c');
      if (li.querySelector(':scope > .replyform')) return;
      li.querySelector(':scope > .tools').insertAdjacentHTML('afterend', `<form class="replyform" novalidate>
        <textarea maxlength="2000" aria-label="Reply" placeholder="Write a reply"></textarea>
        <div class="row"><button class="btn" type="button" data-cancel>Cancel</button><button class="btn primary" type="submit">Reply</button></div>
        <p class="formerr"></p></form>`);
      const f = li.querySelector(':scope > .replyform');
      reveal(f); f.querySelector('textarea').focus();
      f.querySelector('[data-cancel]').onclick = () => f.remove();
      f.onsubmit = async ev => {
        ev.preventDefault();
        const btn = f.querySelector('[type=submit]'); btn.disabled = true;
        try { await api(`/api/apps/${a.slug}/comments`, { method: 'POST', body: { body: f.querySelector('textarea').value, parent_id: Number(t.dataset.reply) } }); await refresh(); toast('Reply posted.'); }
        catch (x) { f.querySelector('.formerr').textContent = x.message; btn.disabled = false; }
      };
      return;
    }
    if (t.closest('#claimbtn')) {
      if (!requireUser()) return;
      try { const r = await api(`/api/apps/${a.slug}/claim`, { method: 'POST' }); await refresh(); toast(r.shots ? `Claimed. It's yours now. Copied ${plural(r.shots, 'screenshot')} from GitHub.` : 'Claimed. It\'s yours now.'); } catch (x) { toast(x.message); }
    }
    if (t.closest('#unclaimbtn')) {
      const who = (a.builder_profile && a.builder_profile.name) || a.builder.name || 'the builder';
      if (!confirm(a.is_builder ? `Remove yourself as the builder of ${a.name}? Your builder badge and your Support link come off this page. You can claim it again later.`
        : `Remove ${who} as the builder of ${a.name}? Their builder badge and Support link come off, and the page opens up to everyone again. It goes in the page history.`)) return;
      try { await api(`/api/apps/${a.slug}/unclaim`, { method: 'POST' }); await refresh(); toast(a.source === 'github' ? 'Builder removed. The repo owner can claim it again.' : 'Builder removed. Anyone signed in can claim this app now.'); } catch (x) { toast(x.message); }
    }
  });

  document.addEventListener('submit', async e => {
    if (e.target.id === 'compose') {
      e.preventDefault();
      if (!requireUser()) return;
      const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
      try {
        const r = await api(`/api/apps/${a.slug}/comments`, { method: 'POST', body: { body: $('#cbody').value } });
        await refresh(); toast('Posted.');
        const el = $(`#c${r.id}`); if (el) stagger([el]);
      } catch (x) { $('#cerr').textContent = x.message; btn.disabled = false; }
    }
    if (e.target.id === 'addvid') {
      e.preventDefault();
      if (!requireUser()) return;
      const btn = e.target.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Adding…';
      try { const r = await api(`/api/apps/${a.slug}/videos`, { method: 'POST', body: { url: $('#vl').value } }); await refresh(); toast(r.pinned ? 'Added and pinned.' : 'Video added.'); }
      catch (x) { $('#vlerr').textContent = x.message; btn.disabled = false; btn.textContent = 'Add a video link'; }
    }
  });
}

(async () => {
  if (!a) { $('#main').innerHTML = '<p class="empty">Couldn\'t load this app.</p>'; intro(); return; }
  // render now (no wait), then re-render once we know who's signed in
  state.me = boot0.me || state.me;
  const ready = boot({ me: boot0.me });
  render();
  intro();
  await ready;
  wire();
  if (location.hash === '#comments' || location.hash === '#videos') $(location.hash)?.scrollIntoView();
})();
