// End-to-end check against a separate PostgreSQL server.
// Usage (after `npm run build`):
//   DATABASE_URL=postgres://user:pass@host:5432/db node backend/demo-data/verify-postgres.mjs
// Optional:
//   RESTART_DATABASE_COMMAND="..."  shell command run while the app is stopped, to also restart PostgreSQL
//   KEEP_VERIFY_DATA=1              keep the two synthetic workspaces in the database after the run
// The run uses two fresh synthetic workspace IDs, so it does not touch existing workspaces.
import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import pg from 'pg';

// Same sslmode handling as the app (database.service.ts strictSsl).
const databaseUrl = process.env.DATABASE_URL?.trim().replace(/([?&]sslmode=)(prefer|require|verify-ca)(?=&|$)/i, '$1verify-full');
if (!databaseUrl) throw new Error('Set DATABASE_URL to the PostgreSQL server under test');

const run = randomBytes(4).toString('hex');
const tenants = {
  a: { id: 'verify-a-' + run, token: randomBytes(24).toString('hex') },
  b: { id: 'verify-b-' + run, token: randomBytes(24).toString('hex') },
};
const cwd = fileURLToPath(new URL('../', import.meta.url));
let server;

async function start() {
  server = spawn(process.execPath, ['dist/backend/src/index.js'], {
    cwd, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: databaseUrl, PGLITE_DIR: '', PORT: '0', HOST: '127.0.0.1',
      NODE_ENV: 'test', OCR_ENABLED: '0', SEMAK_TENANTS: JSON.stringify(Object.values(tenants)) },
  });
  server.stderr.on('data', (chunk) => process.stderr.write(chunk));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server did not start')), 25_000);
    server.once('exit', (code) => { clearTimeout(timer); reject(new Error('Server exited: ' + code)); });
    server.stdout.on('data', (chunk) => {
      const match = String(chunk).match(/listening on 127\.0\.0\.1:(\d+)/);
      if (match) { clearTimeout(timer); resolve('http://127.0.0.1:' + match[1] + '/api/v1'); }
    });
  });
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode) return;
  const finished = once(server, 'exit');
  server.kill('SIGTERM');
  await finished;
}
const post = (data) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
function send(base, path, tenant, options = {}) {
  return fetch(base + path, { ...options, signal: AbortSignal.timeout(30_000),
    headers: { ...options.headers, ...(tenant ? { Authorization: 'Bearer ' + tenant.token } : {}) } });
}
async function json(base, path, tenant, options, expected = 200) {
  const res = await send(base, path, tenant, options);
  const body = await res.json();
  assert.equal(res.status, expected, path + ' ' + JSON.stringify(body));
  return body;
}
async function upload(base, tenant, clean) {
  const form = new FormData();
  form.set('branchId', 'branch-' + tenant.id);
  form.set('supplierId', 'supplier-one');
  for (const [role, name] of [['po', 'PO-1001.pdf'], ['do', 'DO-1001.pdf'], ['invoice', 'INV-1001.pdf']]) {
    let bytes = await readFile(new URL('./' + name, import.meta.url));
    if (clean && role === 'invoice') {
      const source = bytes.toString('latin1');
      const updated = source.replace('INV-1001', 'INV-1002').replace('20 CTN RM45.00 RM900.00', '18 CTN RM40.00 RM720.00');
      assert.notEqual(updated, source);
      bytes = Buffer.from(updated, 'latin1');
    }
    form.set(role, new Blob([bytes], { type: 'application/pdf' }), name);
  }
  return json(base, '/reconciliations', tenant, { method: 'POST', body: form }, 202);
}
async function review(base, path, tenant, decision, findingStatus, expected = 200) {
  const audit = await json(base, path + '/reconcile', tenant, post({}));
  return json(base, path + '/reviews', tenant, post({
    auditRunId: audit.auditRunId, expectedRevision: audit.revision, decision,
    reviewedBy: 'Synthetic finance ' + tenant.id, receiptConfirmed: true,
    findingDecisions: audit.findings.map(({ type, productKey }) => ({ type, productKey, status: findingStatus })),
  }), expected);
}
async function assertDenied(base, path, tenant) {
  for (const [suffix, options] of [['', {}], ['/documents/po/preview', {}], ['/documents/invoice/preview', {}],
    ['/export', {}], ['/reconcile', post({})], ['/reviews', post({})]]) {
    assert.equal((await send(base, path + suffix, tenant, options)).status, 404, 'cross-workspace ' + path + suffix);
  }
}
/** Deletes the two synthetic workspaces from the business tables, children before parents. */
async function removeWorkspaces(client, keys) {
  const orgs = (await client.query('select org_id from organizations where org_key = any($1)', [keys])).rows.map((r) => r.org_id);
  for (const table of ['idempotency_records', 'agent_tasks', 'price_observations', 'approved_invoice_keys', 'reconciliations', 'branches', 'suppliers', 'organizations']) {
    await client.query(`delete from ${table} where org_id = any($1::uuid[])`, [orgs]);
  }
}
const steps = [];
const pass = (text) => { steps.push(text); console.log('  ok  ' + text); };

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  const { rows: [info] } = await db.query("select current_database() as db, split_part(version(), ' ', 2) as version");
  console.log(`PostgreSQL ${info.version}, database ${info.db}, workspaces ${tenants.a.id} / ${tenants.b.id}`);

  let base = await start();
  assert.equal((await send(base, '/reconciliations')).status, 401);
  pass('unauthenticated API requests are refused');

  // Workspace A: sample with RM180 difference, put on hold.
  const sample = await upload(base, tenants.a, false);
  assert.equal(sample.snapshot.payableAmount, '980.00');
  assert.equal(sample.snapshot.invoiceTotal, '1160.00');
  assert.equal(sample.snapshot.netDifference, '180.00');
  assert.equal(sample.snapshot.quantityDifferenceTotal, '90.00');
  assert.equal(sample.snapshot.priceDifferenceTotal, '90.00');
  const held = '/reconciliations/' + sample.reconciliationId;
  pass('A uploads PO-1001, DO-1001, INV-1001: reference RM980.00, invoice RM1160.00, difference RM180.00 = RM90.00 quantity + RM90.00 price');
  assert.equal((await review(base, held, tenants.a, 'approve', 'needs_information', 409)).error.code, 'UNRESOLVED_FINDINGS');
  assert.equal((await review(base, held, tenants.a, 'hold', 'needs_information')).status, 'on_hold');
  const heldCsv = await (await send(base, held + '/export', tenants.a)).text();
  assert.match(heldCsv, /180\.00/);
  pass('A cannot approve unresolved findings; hold succeeds; CSV contains 180.00');

  // Workspace A: clean invoice approved -> price history.
  const clean = await upload(base, tenants.a, true);
  assert.equal(clean.snapshot.netDifference, '0.00');
  const approvedPath = '/reconciliations/' + clean.reconciliationId;
  const approved = await review(base, approvedPath, tenants.a, 'approve', 'accepted');
  assert.equal(approved.status, 'approved');
  assert.equal(approved.intelligence.comparisons.length, 3);
  pass('A approves a clean invoice; 3 price observations written');
  const duplicate = await upload(base, tenants.a, true);
  assert.equal((await review(base, '/reconciliations/' + duplicate.reconciliationId, tenants.a, 'approve', 'accepted', 409)).error.code, 'DUPLICATE_INVOICE');
  pass('A cannot approve the same supplier invoice twice');

  // Workspace B: same documents, same invoice number, separate business.
  const other = await upload(base, tenants.b, true);
  const otherPath = '/reconciliations/' + other.reconciliationId;
  assert.equal((await review(base, otherPath, tenants.b, 'approve', 'accepted')).status, 'approved');
  pass('B approves its own copy of the same invoice number');

  for (const path of [held, approvedPath]) await assertDenied(base, path, tenants.b);
  await assertDenied(base, otherPath, tenants.a);
  pass('A and B get 404 for each other\'s record, PDFs, CSV, audit and review');

  if (process.env.RESTART_DATABASE_COMMAND) {
    await db.end();
    execSync(process.env.RESTART_DATABASE_COMMAND, { stdio: 'inherit' });
    assert.equal(server.exitCode, null, 'application exited when PostgreSQL restarted');
    assert.equal((await json(base, held, tenants.a)).status, 'on_hold');
    pass('PostgreSQL restarted under the running app; the app reconnects and serves the record');
  }
  await stop();
  base = await start();
  pass('application restarted');

  const restoredHold = await json(base, held, tenants.a);
  assert.equal(restoredHold.status, 'on_hold');
  assert.equal(restoredHold.snapshot.netDifference, '180.00');
  const restoredApproved = await json(base, approvedPath, tenants.a);
  assert.equal(restoredApproved.status, 'approved');
  for (const role of ['po', 'do', 'invoice']) {
    const res = await send(base, held + '/documents/' + role + '/preview', tenants.a);
    assert.equal(res.status, 200);
    assert.match(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString('latin1'), /^%PDF-/);
  }
  pass('after restart: hold and approval decisions intact, all 3 original PDFs open');
  const csv = await (await send(base, held + '/export', tenants.a)).text();
  assert.match(csv, /180\.00/);
  assert.match(csv, new RegExp('Synthetic finance ' + tenants.a.id));
  pass('after restart: CSV opens with RM180 and the reviewer');
  const history = await json(base, '/intelligence/price-history', tenants.a);
  assert.equal(history.observations.length, 3);
  assert.ok(history.observations.every((item) => item.sourceLineId.startsWith(clean.reconciliationId)));
  const historyB = await json(base, '/intelligence/price-history', tenants.b);
  assert.equal(historyB.observations.length, 3);
  assert.ok(historyB.observations.every((item) => item.sourceLineId.startsWith(other.reconciliationId)));
  pass('after restart: each workspace sees only its own 3 price observations');
  const listA = await json(base, '/reconciliations', tenants.a);
  const listB = await json(base, '/reconciliations', tenants.b);
  assert.ok([held, approvedPath].every((p) => listA.records.some((r) => p.endsWith(r.id))));
  assert.ok(listA.records.every((r) => !otherPath.endsWith(r.id)));
  assert.deepEqual(listB.records.map((r) => r.id), [other.reconciliationId]);
  const runsA = await json(base, '/agents/runs', tenants.a);
  assert.ok(runsA.runs.length > 0 && runsA.runs.every((r) => r.reconciliationId !== other.reconciliationId));
  for (const path of [held, approvedPath]) await assertDenied(base, path, tenants.b);
  await assertDenied(base, otherPath, tenants.a);
  pass('after restart: lists, agent logs and cross-workspace denial unchanged');

  const check = new pg.Client({ connectionString: databaseUrl });
  await check.connect();
  const { rows } = await check.query(
    `select o.org_key,
       (select count(*)::int from reconciliations r where r.org_id = o.org_id) reconciliations,
       (select count(*)::int from documents d join document_files f using (document_id) where d.org_id = o.org_id) files,
       (select count(*)::int from audit_runs a where a.org_id = o.org_id) audit_runs,
       (select count(*)::int from finance_reviews v where v.org_id = o.org_id) reviews,
       (select count(*)::int from approved_invoice_keys k where k.org_id = o.org_id) approved_invoices,
       (select count(*)::int from price_observations p where p.org_id = o.org_id) prices
     from organizations o where o.org_key = any($1) order by o.org_key`,
    [[tenants.a.id, tenants.b.id]]);
  assert.equal(rows.length, 2);
  // A: held sample (audited twice: refused approval, then hold), approved clean invoice, refused duplicate. B: one approval.
  assert.deepEqual(rows.map(({ org_key: _key, ...counts }) => counts), [
    { reconciliations: 3, files: 9, audit_runs: 4, reviews: 2, approved_invoices: 1, prices: 3 },
    { reconciliations: 1, files: 3, audit_runs: 1, reviews: 1, approved_invoices: 1, prices: 3 },
  ]);
  console.log('  rows ' + rows.map((r) => `${r.org_key}: ${r.reconciliations} reconciliations, ${r.files} files, ${r.reviews} reviews, ${r.prices} prices`).join('; '));
  pass('PostgreSQL holds the records in the business tables, with each review kept against its audit run');
  if (!process.env.KEEP_VERIFY_DATA) await removeWorkspaces(check, [tenants.a.id, tenants.b.id]);
  await check.end();
  console.log(`PostgreSQL verification passed (${steps.length} checks).`);
} finally {
  await stop();
  await db.end().catch(() => {});
}
