// DJ AppShare usernames (Danny 12/19): the unique handle in /people/<username>.
// Shared by the Worker (src/worker.js) and the one-time backfill (scripts/backfill-usernames.mjs), so both follow the same rules.
// Rules: 3 to 30 letters, numbers, dashes or underscores; not only numbers (those are old /people/<id> links);
// not a reserved word. Case is kept as typed, but two names that differ only in case are the same name.

export const USERNAME_MIN = 3, USERNAME_MAX = 30;
export const USERNAME_RULE = 'Use 3 to 30 letters, numbers, dashes or underscores.';

// words that are site paths, roles, or would let someone pose as the site. Compared without - and _ and case.
const RESERVED = new Set([
  'about', 'account', 'accounts', 'admin', 'administrator', 'api', 'app', 'apps', 'auth', 'backend', 'board', 'boards',
  'builder', 'builders', 'contact', 'contributor', 'contributors', 'css', 'dashboard', 'delete', 'djappshare', 'appshare',
  'edit', 'email', 'everyone', 'explore', 'faq', 'github', 'google', 'gravatar', 'help', 'history', 'home', 'img', 'index',
  'js', 'leaderboard', 'login', 'logout', 'me', 'mod', 'moderator', 'moderators', 'mods', 'new', 'nobody', 'null', 'official',
  'owner', 'people', 'person', 'popular', 'privacy', 'profile', 'register', 'report', 'reports', 'root', 'search', 'security',
  'settings', 'share', 'signin', 'signout', 'signup', 'someone', 'staff', 'static', 'submit', 'support', 'system', 'team',
  'terms', 'test', 'undefined', 'user', 'users', 'webmaster', 'wiki', 'www',
]);
const squash = s => String(s).toLowerCase().replace(/[-_]/g, '');

// null = fine, else the reason (one plain sentence)
export function usernameProblem(s) {
  if (typeof s !== 'string' || s.length < USERNAME_MIN || s.length > USERNAME_MAX || !/^[A-Za-z0-9_-]+$/.test(s)) return USERNAME_RULE;
  if (/^[0-9]+$/.test(s)) return 'Add at least one letter.';
  if (/^[-_]|[-_]$/.test(s)) return 'Start and end with a letter or number.';
  if (RESERVED.has(squash(s))) return 'That username is reserved. Pick another.';
  return null;
}

// Turn any text (a GitHub login, a real name) into usernames to try, best first. Nothing here touches a database.
export function usernameCandidates(raw, extra = '') {
  let s = String(raw || '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, USERNAME_MAX).replace(/[-_]+$/, '');
  if (!s) s = 'dj';
  if (/^[0-9]+$/.test(s) || s.length < USERNAME_MIN) s = ('dj-' + s).slice(0, USERNAME_MAX);
  if (RESERVED.has(squash(s))) s = (s + '-dj').slice(0, USERNAME_MAX);
  const out = [s];
  for (let n = 2; n <= 9; n++) out.push(s.slice(0, USERNAME_MAX - 2) + '-' + n);
  if (extra) out.push(s.slice(0, USERNAME_MAX - 1 - extra.length) + '-' + extra);
  return out.filter(c => !usernameProblem(c));
}
