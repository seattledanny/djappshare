#!/usr/bin/env node
// Load SQL files into a LOCAL dev server's database through its test hook (/api/dev/sql, needs DEV_SQL=1).
// Used by scripts/test-all.sh. Usage: node scripts/dev-sql.mjs <base> <file.sql>...
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';


// split on ; outside quotes and comments; comments are dropped
export function splitSql(text) {
  const out = []; let cur = '', i = 0, q = null;
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (q) { cur += c; if (c === q) q = null; i++; continue; }          // '' inside a string toggles twice: fine
    if (c === "'" || c === '"' || c === '`') { q = c; cur += c; i++; continue; }
    if (c === '-' && n === '-') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? text.length : e + 2; continue; }
    if (c === ';') { if (cur.trim()) out.push(cur.trim()); cur = ''; i++; continue; }
    cur += c; i++;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

async function main() {
  const [base, ...files] = process.argv.slice(2);
  if (!base || !files.length) { console.error('usage: DEV_SQL_KEY=... dev-sql.mjs <base> <file.sql>...'); process.exit(2); }
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base)) { console.error('local servers only'); process.exit(2); }
  for (const f of files) {
  const batch = splitSql(readFileSync(f, 'utf8'));
  const r = await fetch(base + '/api/dev/sql', { method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'x-dev-sql': process.env.DEV_SQL_KEY || '' },
    body: JSON.stringify({ batch }), signal: AbortSignal.timeout(30000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) { console.error(`FAILED ${f}: HTTP ${r.status} ${d.error || ''}`); process.exit(1); }
  console.log(`  ok  ${f.split('/').slice(-2).join('/')} (${batch.length} statements)`);
  }
}
// run main() only when started as a script (tests import splitSql). Compare real paths: on a Mac /tmp is a link to
// /private/tmp, and a checkout under a linked folder must still seed (it used to skip silently).
const isMain = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (process.argv[1] && isMain()) await main();
