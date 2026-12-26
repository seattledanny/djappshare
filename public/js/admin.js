// DJ AppShare back end (/admin, 12/18). Moderators and the admin. The server checks the role on every call;
// this page only hides buttons someone can't use.
import { $, $$, api, boot, esc, ago, plural, toast, stagger, intro } from './common.js?v=20261226vc';

const TABS = [
  ['overview', 'Overview'], ['reports', 'Reports'], ['apps', 'Apps'], ['users', 'Users'],
  ['mods', 'Moderators'], ['edits', 'Recent edits'], ['log', 'Mod log'],
];
const SEARCH = { apps: 'Search apps', users: 'Search people' };
let tab = new URLSearchParams(location.search).get('tab') || 'overview';
if (!TABS.some(t => t[0] === tab)) tab = 'overview';
let me = null, counts = null, q = '';

const when = s => s ? `<span title="${esc(new Date(s * 1000).toLocaleString())}">${ago(s)}</span>` : '';
const pill = (t, kind = '') => `<span class="pill ${kind}">${esc(t)}</span>`;
const btn = (label, data, kind = '') => `<button class="btn ${kind}" type="button" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${esc(label)}</button>`;
const row = (title, meta, quote, acts) => `<li class="arow"><div><h3>${title}</h3><div class="meta">${meta}</div>${quote ? `<p class="quote">${quote}</p>` : ''}</div><div class="acts">${acts}</div></li>`;
const list = (rows, none) => rows.length ? `<ul class="arows">${rows.join('')}</ul>` : `<p class="empty">${none}</p>`;
const appLink = (slug, name) => `<a href="/app/${esc(slug)}">${esc(name)}</a>`;
const state = h => h === 2 ? pill('removed', 'ink') : h === 1 ? pill('hidden', 'red') : '';
const reasons = r => r ? Object.entries(r.split(',').reduce((o, x) => (o[x] = (o[x] || 0) + 1, o), {})).map(([k, n]) => `${k}${n > 1 ? ' ×' + n : ''}`).join(', ') : '';
const handle = u => u.github_login ? ` <span class="mono" style="font-weight:400;color:var(--ink-3)">@${esc(u.github_login)}</span>` : '';

function tabsHtml() {
  const n = counts ? counts.open_reports : 0;
  $('#tabs').innerHTML = TABS.map(([id, t]) => `<li><a href="?tab=${id}" data-tab="${id}"${id === tab ? ' aria-current="page"' : ''}>${t}${id === 'reports' && n ? `<span>${n}</span>` : ''}</a></li>`).join('');
  $('#mtabs').innerHTML = TABS.map(([id, t]) => `<a class="tag mtab" href="?tab=${id}" data-tab="${id}" aria-pressed="${id === tab}">${t}${id === 'reports' && n ? ` · ${n}` : ''}</a>`).join('');
}

const VIEWS = {
  async overview() {
    const c = counts;
    const tile = (n, label, to, hot) => `<a class="stat${hot && n ? ' hot' : ''}" href="?tab=${to}" data-tab="${to}"><b>${n}</b><span>${label}</span></a>`;
    $('#count').textContent = 'At a glance';
    return `<div class="stats">
      ${tile(c.open_reports, 'open reports', 'reports', true)}
      ${tile(c.apps_hidden, 'hidden apps', 'reports', true)}
      ${tile(c.dead_links, 'dead links', 'reports', true)}
      ${tile(c.apps_live, 'live apps', 'apps')}
      ${tile(c.apps_locked, 'locked pages', 'apps')}
      ${tile(c.edits_day, 'edits today', 'edits')}
      ${tile(c.edits_week, 'edits this week', 'edits')}
      ${tile(c.users, 'people', 'users')}
      ${tile(c.new_users_week, 'new this week', 'users')}
      ${tile(c.banned, 'banned', 'users')}
      ${tile(c.mods, c.mods === 1 ? 'moderator' : 'moderators', 'mods')}
      ${tile(c.mod_actions_week, 'mod actions this week', 'log')}
      ${tile(c.comments, 'comments', 'reports')}
    </div>`;
  },
  async reports() {
    const r = await api('/api/admin/queue');
    const out = [];
    for (const a of r.apps) out.push(row(appLink(a.slug, a.name),
      `${pill('app')} ${state(a.hidden)} ${a.reports ? plural(a.reports, 'report') + ` · ${esc(reasons(a.reasons))}` : ''} ${a.link_status === 'dead' ? pill('link dead', 'red') : ''} ${when(a.reported_at)}`, '',
      (a.hidden ? btn('Unhide', { t: 'app', id: a.id, a: 'unhide' }) : btn('Hide', { t: 'app', id: a.id, a: 'hide' }, 'warnbtn'))
      + (a.reports && !a.hidden ? btn('Keep it, clear reports', { t: 'app', id: a.id, a: 'dismiss' }) : '')
      + (a.link_status === 'dead' ? btn('Link is fine', { t: 'app', id: a.id, a: 'link_ok' }) : '')));
    for (const c of r.comments) out.push(row(`Comment by ${esc(c.who || 'someone')} on ${appLink(c.slug, c.app_name)}`,
      `${pill('comment')} ${state(c.hidden)} ${plural(c.reports, 'report')}${c.reasons ? ` · ${esc(reasons(c.reasons))}` : ''} · ${when(c.reported_at || c.created_at)}`, esc(c.body.slice(0, 300)),
      btn('Delete comment', { t: 'comment', id: c.id, a: 'delete' }, 'warnbtn')
      + (c.hidden ? btn('Unhide', { t: 'comment', id: c.id, a: 'unhide' }) : btn('Keep it, clear reports', { t: 'comment', id: c.id, a: 'dismiss' }))
      + (c.user_id && c.user_id !== me.id ? btn('Ban author', { u: c.user_id, ua: 'ban', name: c.who || 'this person' }) : '')));
    for (const v of r.videos) out.push(row(`<a href="${esc(v.url)}" rel="noopener nofollow" target="_blank">${esc(v.title || v.url)}</a> on ${appLink(v.slug, v.app_name)}`,
      `${pill('walkthrough')} ${state(v.hidden)} ${plural(v.reports, 'report')}${v.reasons ? ` · ${esc(reasons(v.reasons))}` : ''}`, '',
      v.hidden ? btn('Unhide', { t: 'video', id: v.id, a: 'unhide' }) : btn('Hide', { t: 'video', id: v.id, a: 'hide' }, 'warnbtn') + btn('Keep it, clear reports', { t: 'video', id: v.id, a: 'dismiss' })));
    $('#count').textContent = out.length ? plural(out.length, 'item') + ' to look at' : 'All clear';
    return list(out, 'Nothing reported. Nice.');
  },
  async apps() {
    const r = await api('/api/admin/apps?q=' + encodeURIComponent(q));
    $('#count').textContent = plural(r.apps.length, 'app') + (q ? ` matching “${q}”` : '');
    return list(r.apps.map(a => row(appLink(a.slug, a.name),
      `${state(a.hidden)} ${a.locked ? pill('locked', 'ink') : ''} ${a.claimed ? pill('claimed') : ''} added by ${esc(a.started_by || 'someone')} · ${plural(a.revisions, 'version')} · ${plural(a.votes, 'vote')} · ${a.reports ? plural(a.reports, 'report') + ' · ' : ''}updated ${when(a.updated_at)}`, '',
      `<a class="btn" href="/app/${esc(a.slug)}/history">History</a>`
      + (a.hidden === 2 ? (me.admin ? btn('Bring back', { t: 'app', id: a.id, a: 'unhide' }) : '')
        : (a.locked ? btn('Unlock', { t: 'app', id: a.id, a: 'unlock' }) : btn('Lock edits', { t: 'app', id: a.id, a: 'lock' }))
          + (a.hidden ? btn('Unhide', { t: 'app', id: a.id, a: 'unhide' }) : btn('Hide', { t: 'app', id: a.id, a: 'hide' }, 'warnbtn'))
          + (me.admin ? btn('Remove', { t: 'app', id: a.id, a: 'remove' }, 'warnbtn') : '')))), 'No apps found.');
  },
  async users() {
    const r = await api('/api/admin/users?q=' + encodeURIComponent(q));
    $('#count').textContent = plural(r.users.length, 'person', 'people') + (q ? ` matching “${q}”` : '');
    return list(r.users.map(u => row(esc(u.name) + handle(u),
      `${u.role !== 'user' ? pill(u.role, 'ink') : ''} ${u.banned ? pill('banned', 'red') : ''} ${u.photo_locked ? pill('photo locked', 'red') : ''} ${u.email ? esc(u.email) + ' · ' : ''}joined ${when(u.created_at)} · ${plural(u.edits, 'edit')} · ${plural(u.comments, 'comment')} · started ${u.started}${u.reported ? ` · ${plural(u.reported, 'report')} on their comments` : ''}`,
      [u.banned && u.banned_reason ? 'Ban reason: ' + esc(u.banned_reason) : '', profileLine(u)].filter(Boolean).join('<br>'), userActs(u))), 'Nobody found.');
  },
  async mods() {
    const r = await api('/api/admin/mods');
    $('#count').textContent = plural(r.mods.length, 'person', 'people') + ' with moderator powers';
    const note = `<p class="quote" style="padding-top:var(--s3)">${r.can_manage ? 'To add a moderator, find them under Users and press Make moderator.' : 'Only the admin adds or removes moderators.'}</p>`;
    return note + list(r.mods.map(u => row(esc(u.name) + handle(u),
      `${pill(u.role, 'ink')} ${u.email ? esc(u.email) + ' · ' : ''}${plural(u.actions, 'action')}${u.last_action ? ' · last ' + when(u.last_action) : ''}`, '',
      r.can_manage && u.role === 'moderator' ? btn('Remove moderator', { u: u.id, ua: 'remove_mod', name: u.name }, 'warnbtn') : '')), 'No moderators yet.');
  },
  async edits() {
    const r = await api('/api/admin/edits');
    $('#count').textContent = 'Last ' + plural(r.edits.length, 'edit');
    return list(r.edits.map(e => row(`${appLink(e.slug, e.app_name)} · ${e.summary === 'Started the page' ? 'Added the page' : esc(e.summary)}`,
      `by ${esc(e.who || 'someone')} ${e.new_account ? pill('new account') : ''} ${e.banned ? pill('banned', 'red') : ''} ${e.revert_of ? pill('restore') : ''} ${e.locked ? pill('locked', 'ink') : ''} · ${when(e.created_at)}`, '',
      `<a class="btn" href="/app/${esc(e.slug)}/history">Review and revert</a>`
      + (e.user_id && !e.banned && e.user_id !== me.id ? btn('Ban', { u: e.user_id, ua: 'ban', name: e.who || 'this person' }) : ''))), 'No edits yet.');
  },
  async log() {
    const r = await api('/api/admin/log');
    $('#count').textContent = 'Last ' + plural(r.log.length, 'action');
    const WORD = { hide: 'hid', unhide: 'unhid', remove: 'removed', delete_comment: 'deleted a comment:', delete: 'deleted a comment:', lock: 'locked', unlock: 'unlocked',
      revert: 'reverted', ban: 'banned', unban: 'unbanned', make_mod: 'made a moderator:', remove_mod: 'removed a moderator:', dismiss: 'cleared reports on', link_ok: 'marked the link fine:', unclaim: 'took the builder off', edit_locked: 'edited a locked page:', remove_video: 'took off a walkthrough on', clear_photo: 'cleared the photo of', delete_photo: 'deleted for good the photo of', clear_profile: 'cleared the profile text of', allow_photo: 'allowed a new photo for' };
    return list(r.log.map(l => row(`${esc(l.who || 'someone')} ${esc(WORD[l.action] || l.action)} ${esc(l.detail || '')}`,
      `${pill(l.target_type)} ${when(l.created_at)}`, '', '')), 'No moderator actions yet.');
  },
};

// a person's profile, so a moderator can judge it (photo thumb, heading, bio, links)
function profileLine(u) {
  const p = u.profile || {};
  const bits = [p.heading && `<b>${esc(p.heading)}</b>`, p.bio && esc(p.bio), p.social && esc(p.social.url), p.site && esc(p.site)].filter(Boolean);
  // their own upload, else the auto photo (Google, GitHub, Gravatar) the site would show; a locked one is marked hidden
  const ap = !u.photo && u.auto_photo ? u.auto_photo : null, src = u.photo || (ap && ap.url);
  if (!src && !bits.length && !u.username) return '';
  const pic = src ? `<img class="aphoto" src="${esc(src)}" alt="" width="28" height="28" loading="lazy" referrerpolicy="no-referrer"> ` : '';
  const from = ap ? ` (${esc(ap.from)} photo${u.photo_locked ? ', hidden by the lock' : u.auto_off ? ', turned off by them' : ''})` : '';
  return `${pic}${u.username ? `@${esc(u.username)} · ` : ''}Profile: ${bits.join(' · ') || (src ? '(photo only)' : '(empty)')}${from}`;
}
function userActs(u) {
  if (u.me || u.role === 'admin') return '';
  let h = '';
  if (u.role === 'user' || me.admin) h += u.banned ? btn('Unban', { u: u.id, ua: 'unban', name: u.name }) : btn('Ban', { u: u.id, ua: 'ban', name: u.name }, 'warnbtn');
  if (u.role === 'user' || me.admin) {
    if (u.photo || (u.auto_photo && !u.photo_locked && !u.auto_off)) h += btn('Clear photo', { u: u.id, ua: 'clear_photo', name: u.name });
    if (u.photo || u.photo_kept) h += btn('Delete now', { u: u.id, ua: 'delete_photo', name: u.name }, 'warnbtn');
    if (u.photo_locked) h += btn('Allow a new photo', { u: u.id, ua: 'allow_photo', name: u.name });
    const p = u.profile || {};
    if (p.heading || p.bio || p.social || p.site) h += btn('Clear profile text', { u: u.id, ua: 'clear_profile', name: u.name });
  }
  if (me.admin && !u.banned) h += u.role === 'moderator' ? btn('Remove moderator', { u: u.id, ua: 'remove_mod', name: u.name }) : btn('Make moderator', { u: u.id, ua: 'make_mod', name: u.name });
  return h;
}

async function show() {
  tabsHtml();
  const s = $('#asearch');
  s.hidden = !SEARCH[tab];
  if (SEARCH[tab]) { $('input', s).placeholder = SEARCH[tab]; $('input', s).setAttribute('aria-label', SEARCH[tab]); if ($('input', s).value !== q) $('input', s).value = q; }
  $('#count').textContent = 'Loading…';
  try {
    $('#pane').innerHTML = await VIEWS[tab]();
    stagger($$('#pane .arow, #pane .stat'));
  } catch (x) { $('#pane').innerHTML = `<p class="empty">${esc(x.message)}</p>`; $('#count').textContent = ''; }
}
async function refreshCounts() { try { counts = (await api('/api/admin/summary')).counts; } catch { } }

const CONFIRM = {
  remove: 'Remove this page for good? Only the admin can bring it back.', delete: 'Delete this comment?', hide: 'Hide it from the site?',
  ban: n => `Ban ${n}? They can still read the site but can't post, edit, vote or report.`,
  make_mod: n => `Make ${n} a moderator?`,
  clear_photo: n => `Clear ${n}'s photo? It comes off the site now and is kept privately for 30 days, then deleted. They can't add a new photo until a moderator allows it.`,
  delete_photo: n => `Delete ${n}'s photo for good, right now? Use this for illegal content. No private copy is kept (a copy kept from an earlier Clear is deleted too), and this can't be undone. They can't add a new photo until a moderator allows it.`,
  allow_photo: n => `Let ${n} add a photo again?`, clear_profile: n => `Clear ${n}'s heading, description and links?`, remove_mod: n => `Remove ${n} as a moderator?`,
};

(async () => {
  const m = await boot();
  me = m.user;
  const out = () => { $('#pane').innerHTML = '<p class="empty">Moderators only.</p>'; $('#count').textContent = ''; intro(); };
  if (!me || !me.mod) return out();
  $('#whoami').textContent = `Reports, pages, people and the moderator log. You're ${me.admin ? 'the admin' : 'a moderator'}. Every action here is logged.`;
  await refreshCounts();
  if (!counts) return out();
  document.addEventListener('click', async e => {
    const t = e.target.closest('[data-tab]');
    if (t) { e.preventDefault(); tab = t.dataset.tab; q = ''; history.replaceState(null, '', '?tab=' + tab); window.scrollTo(0, 0); return show(); }
    const b = e.target.closest('button[data-a], button[data-ua]');
    if (!b) return;
    const act = b.dataset.a || b.dataset.ua, c = CONFIRM[act], msg = typeof c === 'function' ? c(b.dataset.name) : c;
    let reason = '';
    if (act === 'ban') { reason = prompt(`${msg}\n\nReason (goes in the mod log):`, ''); if (reason === null) return; }
    else if (msg && !confirm(msg)) return;
    b.disabled = true;
    try {
      if (b.dataset.a) await api('/api/admin/act', { method: 'POST', body: { type: b.dataset.t, id: Number(b.dataset.id), action: act } });
      else { const r = await api('/api/admin/user', { method: 'POST', body: { id: Number(b.dataset.u), action: act, reason } }); if (r && r.more) { toast(r.message); await refreshCounts(); return show(); } }
      toast('Done. Logged.');
      await refreshCounts(); show();
    } catch (x) { toast(x.message); b.disabled = false; }
  });
  let tm;
  $('#asearch').addEventListener('submit', e => e.preventDefault());
  $('#asearch input').addEventListener('input', e => { clearTimeout(tm); tm = setTimeout(() => { q = e.target.value.trim(); show(); }, 250); });
  show().finally(intro);
})();
