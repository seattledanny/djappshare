// Leaderboard dashboard (C): period switch, 3 panels, top 5 each. State lives in the URL (?period=&by=).
import { $, api, boot, esc, intro } from './common.js?v=20261219r2b';
import { readState, stateQuery, periodSeg, modeSeg, wireSegs, markSegs, rowFor, HOW, emptyLine, PERIOD_WORDS } from './lbrows.js?v=20261219r2b';

let introDone = false;
const firstPaint = () => { if (!introDone) { introDone = true; intro(); } };
let st = readState(), seq = 0;
$('#per').innerHTML = periodSeg(st.period);
$('#mode').innerHTML = modeSeg(st.by, false);
$('#how-builders').textContent = HOW.buildersShort;
$('#how-contributors').textContent = HOW.contributorsShort;

async function load() {
  const my = ++seq;
  markSegs(st);
  $('#hint').textContent = `Top 5, ${PERIOD_WORDS[st.period]}`;
  $('#how-apps').textContent = HOW.appsShort[st.by];
  const q = stateQuery(st), qp = stateQuery(st, false);
  $('#all-apps').href = '/leaderboard/apps' + q;
  $('#all-builders').href = '/leaderboard/builders' + qp;
  $('#all-contributors').href = '/leaderboard/contributors' + qp;
  try {
    const r = await api(`/api/leaderboard?period=${st.period}&by=${st.by}`);
    if (my !== seq) return;
    for (const b of ['apps', 'builders', 'contributors']) {
      $('#list-' + b).innerHTML = r[b].length ? r[b].map(x => rowFor(b, x, r.by, {})).join('')
        : `<li class="lbempty">${esc(emptyLine(b, r.period, r.claimed_any))}</li>`;
    }
  } catch (x) {
    if (my !== seq) return;
    for (const b of ['apps', 'builders', 'contributors']) $('#list-' + b).innerHTML = `<li class="lbempty">${esc(x.message)}</li>`;
  }
  firstPaint();
}

boot();
wireSegs(document, (k, v) => { st = { ...st, [k]: v }; history.pushState(null, '', location.pathname + stateQuery(st)); load(); });
addEventListener('popstate', () => { st = readState(); load(); });
load();
