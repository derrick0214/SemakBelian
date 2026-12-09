// Checks the public demo on a real database (SEMAK_DEMO=1 with DATABASE_URL).
// Usage (after `npm run build`): DATABASE_URL=postgres://... node backend/demo-data/verify-demo-database.mjs
// Use an empty test database: the check empties the demo workspace in it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Set DATABASE_URL to an empty test database');
const backend = fileURLToPath(new URL('../', import.meta.url));
const pass = (text) => console.log('  ok  ' + text);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function start() {
  const server = spawn(process.execPath, ['dist/backend/src/index.js'], {
    cwd: backend, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: url, SEMAK_DEMO: '1', SEMAK_TENANTS: '', PGLITE_DIR: '', PORT: '0', HOST: '127.0.0.1', OCR_ENABLED: '0', ILMU_API_KEY: '', NODE_USE_ENV_PROXY: '' },
  });
  let log = '';
  server.stderr.on('data', (c) => { log += c; });
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server did not start: ' + log)), 30_000);
    server.once('exit', (code) => { clearTimeout(timer); reject(new Error('Server exited: ' + code + ' ' + log)); });
    server.stdout.on('data', (chunk) => {
      log += chunk;
      const match = String(chunk).match(/listening on 127\.0\.0\.1:(\d+)/);
      if (match) { clearTimeout(timer); resolve('http://127.0.0.1:' + match[1] + '/api/v1'); }
    });
  });
  return { base, log: () => log, stop: async () => { const done = once(server, 'exit'); server.kill(); await done; } };
}
const get = async (base, path) => { const r = await fetch(base + path); assert.equal(r.status, 200, path); return r.json(); };
const records = async (base) => (await get(base, '/reconciliations')).records;
async function settled(base, count) {
  for (let i = 0; i < 120; i += 1) { if ((await records(base)).length >= count) return records(base); await wait(250); }
  throw new Error('The sample checks did not appear');
}

const db = new pg.Client({ connectionString: url });
await db.connect();
let server;
try {
  server = await start();
  const session = await get(server.base, '/session');
  assert.equal(session.authRequired, false);
  assert.deepEqual([session.workspace, session.actor.kind], ['demo', 'demo']);
  const signIn = await fetch(server.base + '/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'x'.repeat(40) }) });
  assert.equal(signIn.status, 401, 'the demo takes no workspace token');
  pass('no sign-in; the visitor is the demo owner; workspace tokens are refused');

  for (let i = 0; i < 240 && !/sample checks/.test(server.log()); i += 1) await wait(250);
  const samples = await records(server.base);
  assert.equal(samples.length, 14, 'five months of history (two a month) and four this month');
  const dashboard = await get(server.base, '/dashboard');
  assert.deepEqual(dashboard.trend.map((t) => t.checks), [2, 2, 2, 2, 2, 4]);
  assert.ok(dashboard.alerts.some((a) => a.kind === 'duplicate'));
  assert.ok(dashboard.alerts.some((a) => a.kind === 'overcharge' && a.amount === '180.00'));
  const prices = await get(server.base, '/intelligence/branch-prices');
  assert.equal(prices.results.creditNotes.total, '80.00');
  assert.ok(prices.comparisons.some((c) => c.productKey === 'Cooking Oil 5L' && c.lowestBranchId === 'Sri Petaling'));
  pass('an empty demo is filled with sample checks: five months of history, RM180 to decide, a credit note, a cheaper branch and a resent invoice');

  const form = new FormData();
  for (const [role, name] of [['po', 'PO-1001.pdf'], ['do', 'DO-1001.pdf'], ['invoice', 'INV-1001.pdf']]) {
    form.set(role, new Blob([await readFile(new URL('./' + name, import.meta.url))], { type: 'application/pdf' }), name);
  }
  assert.equal((await fetch(server.base + '/reconciliations', { method: 'POST', body: form })).status, 202);
  assert.equal((await records(server.base)).length, 15);
  await server.stop();

  server = await start();
  await wait(1500);
  assert.equal((await records(server.base)).length, 15, 'a restart the same day keeps what visitors added');
  pass('a restart the same day neither resets nor adds samples again');
  await server.stop();

  // Another workspace in the same database, and a reset that is due.
  await db.query(`insert into organizations (org_key, org_name) values ('verify-other', 'verify-other') on conflict do nothing`);
  await db.query(`insert into branches (org_id, branch_code) select org_id, 'Keep me' from organizations where org_key = 'verify-other'`);
  await db.query(`update app_state set value = $1 where key = 'demo.last_reset'`, [new Date(Date.now() - 2 * 86_400_000).toISOString()]);
  server = await start();
  for (let i = 0; i < 120 && !/Reset the demo workspace/.test(server.log()); i += 1) await wait(250);
  const reset = await records(server.base);
  assert.equal((await records(server.base)).length, 14, 'the visitor upload is gone after the reset');
  assert.ok(reset.every((r) => samples.every((s) => s.id !== r.id)), 'the samples are new records');
  assert.match(server.log(), /Reset the demo workspace/);
  const kept = await db.query(`select count(*)::int n from branches b join organizations o using (org_id) where o.org_key = 'verify-other'`);
  assert.equal(kept.rows[0].n, 1, 'other workspaces are untouched');
  const last = await db.query(`select value from app_state where key = 'demo.last_reset'`);
  assert.ok(Date.now() - new Date(last.rows[0].value).getTime() < 60_000);
  pass('after 03:00 Malaysia time the demo is emptied and refilled; other workspaces are untouched');
  await server.stop();

  // Samples from an older version of the code are replaced at the next start, without waiting for 03:00.
  await db.query(`update app_state set value = '1' where key = 'demo.samples'`);
  server = await start();
  for (let i = 0; i < 240 && !/Reset the demo workspace/.test(server.log()); i += 1) await wait(250);
  assert.match(server.log(), /Reset the demo workspace/);
  assert.equal((await db.query(`select value from app_state where key = 'demo.samples'`)).rows[0].value, '3');
  pass('samples from an older version are replaced at the next start');
  console.log('Demo-on-database verification passed.');
} finally {
  await server?.stop().catch(() => undefined);
  await db.query(`delete from branches where org_id in (select org_id from organizations where org_key = 'verify-other')`).catch(() => undefined);
  await db.query(`delete from organizations where org_key = 'verify-other'`).catch(() => undefined);
  await db.end();
}
