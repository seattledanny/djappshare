// Full list for one board (/leaderboard/apps|builders|contributors): top 25 + "Show 25 more". State in the URL.
import { $, api, boot, esc, intro, toast } from './common.js?v=20261218hm2';
import { readState, stateQuery, periodSeg, modeSeg, wireSegs, markSegs, rowFor, HOW, emptyLine } from './lbrows.js?v=20261218hm2';

const board = (location.pathname.match(/^\/leaderboard\/(apps|builders|contributors)/) || [])[1] || 'apps';
const TITLE = { apps: 'Top apps', builders: 'Top builders', contributors: 'Top contributors' };
const LEDE = {
  apps: 'The apps DJs like most. Switch between up-votes and clicks out.',
  builders: 'A thank-you to the people who build the apps, ranked by up-votes and clicks across their claimed apps.',
  contributors: 'A thank-you to the people who keep this wiki going: apps added, wiki edits and walkthroughs.',
};
let introDone = false;
const firstPaint = () => { if (!introDone) { introDone = true; intro(); } };
let st = readState(), seq = 0, offset = 0, top = 0;
$('#title').textContent = TITLE[board];
$('#lede').textContent = LEDE[board];
$('#per').innerHTML = periodSeg(st.period);
if (board === 'apps') $('#mode').innerHTML = modeSeg(st.by, true);
else $('#mode').remove();

async function load(more = false) {
  const my = ++seq;
  if (!more) { offset = 0; markSegs(st); }
  $('#back').href = '/leaderboard' + stateQuery(st);
  $('#how').textContent = board === 'apps' ? HOW.apps[st.by] : HOW[board];
  const btn = $('#more button');
  try {
    btn.disabled = true;
    const r = await api(`/api/leaderboard/${board}?period=${st.period}&by=${st.by}&offset=${offset}`);
    if (my !== seq) return;
    if (!more) top = r.top;
    const html = r.rows.map(x => rowFor(board, x, r.by, { full: true, top })).join('');
    if (more) $('#list').insertAdjacentHTML('beforeend', html);
    else $('#list').innerHTML = html || `<li class="lbempty">${esc(emptyLine(board, r.period, r.claimed_any))}</li>`;
    offset += r.rows.length;
    $('#more').hidden = offset >= r.total;
  } catch (x) {
    if (my !== seq) return;
    if (!more) { $('#list').innerHTML = `<li class="lbempty">${esc(x.message)}</li>`; $('#more').hidden = true; }
    else toast('Couldn\u2019t load more. Try again.');
  } finally { if (my === seq) { btn.disabled = false; firstPaint(); } }
}

boot();
wireSegs(document, (k, v) => {
  st = { ...st, [k]: v };
  history.pushState(null, '', location.pathname + stateQuery(st, board === 'apps'));
  load();
});
addEventListener('popstate', () => { st = readState(); load(); });
$('#more button').addEventListener('click', () => load(true));
load();
