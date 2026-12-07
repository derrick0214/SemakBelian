import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const alpha = randomBytes(24).toString('hex');
const beta = randomBytes(24).toString('hex');
const directory = await mkdtemp(join(tmpdir(), 'semak-db-verification-'));
const cwd = fileURLToPath(new URL('../', import.meta.url));
let server;

async function start() {
  server = spawn(process.execPath, ['dist/backend/src/index.js'], {
    cwd, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: '', PGLITE_DIR: directory, PORT: '0', HOST: '127.0.0.1',
      NODE_ENV: 'test', SEMAK_TENANTS: JSON.stringify([{ id: 'alpha', token: alpha }, { id: 'beta', token: beta }]) },
  });
  server.stderr.on('data', (chunk) => process.stderr.write(chunk));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Persistent server did not start')), 25_000);
    server.once('exit', (code) => { clearTimeout(timer); reject(new Error('Server exited: ' + code)); });
    server.once('error', (error) => { clearTimeout(timer); reject(error); });
    server.stdout.on('data', (chunk) => {
      const match = String(chunk).match(/listening on 127\.0\.0\.1:(\d+)/);
      if (match) { clearTimeout(timer); resolve('http://127.0.0.1:' + match[1] + '/api/v1'); }
    });
  });
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode) return;
  const finished = once(server, 'exit');
  server.kill();
  await finished;
}
const json = (data) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
async function send(base, path, token, options = {}) {
  return fetch(base + path, { ...options, signal: AbortSignal.timeout(15_000),
    headers: { ...options.headers, ...(token ? { Authorization: 'Bearer ' + token } : {}) } });
}
async function upload(base, token) {
  const form = new FormData();
  form.set('branchId', 'branch-one');
  form.set('supplierId', 'supplier-one');
  for (const [role, name] of [['po', 'PO-1001.pdf'], ['do', 'DO-1001.pdf'], ['invoice', 'INV-1001.pdf']]) {
    let bytes = await readFile(new URL('./' + name, import.meta.url));
    if (role === 'invoice') bytes = Buffer.from(bytes.toString('latin1').replace('20 CTN RM45.00 RM900.00', '18 CTN RM40.00 RM720.00'), 'latin1');
    form.set(role, new Blob([bytes], { type: 'application/pdf' }), name);
  }
  const res = await send(base, '/reconciliations', token, { method: 'POST', body: form });
  const data = await res.json();
  assert.equal(res.status, 202, JSON.stringify(data));
  return '/reconciliations/' + data.reconciliationId;
}
async function approve(base, path, token, status) {
  const auditRes = await send(base, path + '/reconcile', token, json({}));
  assert.equal(auditRes.status, 200);
  const audit = await auditRes.json();
  const result = await send(base, path + '/reviews', token, json({ auditRunId: audit.auditRunId,
    expectedRevision: audit.revision, decision: 'approve', reviewedBy: 'Synthetic finance user',
    receiptConfirmed: true, findingDecisions: [] }));
  const body = await result.json();
  assert.equal(result.status, status, JSON.stringify(body));
  return body;
}
try {
  let base = await start();
  assert.equal((await send(base, '/agents/runs')).status, 401);
  const a = await upload(base, alpha);
  assert.equal((await send(base, a, beta)).status, 404);
  assert.equal((await send(base, a + '/documents/po/preview', beta)).status, 404);
  assert.equal((await send(base, a + '/export', beta)).status, 404);
  assert.equal((await send(base, a + '/reconcile', beta, json({}))).status, 404);
  const signedIn = await send(base, '/session', null, json({ token: alpha }));
  assert.equal(signedIn.status, 200);
  const cookie = signedIn.headers.get('set-cookie').split(';')[0];
  assert.equal((await send(base, a, null, { headers: { Cookie: cookie } })).status, 200);
  const approved = await approve(base, a, alpha, 200);
  assert.equal(approved.intelligence.comparisons.length, 3);
  const another = await upload(base, alpha);
  assert.equal((await approve(base, another, alpha, 409)).error.code, 'DUPLICATE_INVOICE');
  const b = await upload(base, beta);
  assert.equal((await approve(base, b, beta, 200)).status, 'approved');
  await stop();

  base = await start();
  const restored = await (await send(base, a, alpha)).json();
  assert.equal(restored.status, 'approved');
  assert.equal(restored.branchId, 'branch-one');
  assert.equal(restored.snapshot.invoiceTotal, '980.00');
  assert.match(await (await send(base, a + '/documents/po/preview', alpha)).text(), /^%PDF-/);
  assert.match(await (await send(base, a + '/export', alpha)).text(), /Synthetic finance user/);
  assert.equal((await send(base, a, beta)).status, 404);
  assert.equal((await send(base, b, alpha)).status, 404);
  const recent = await (await send(base, '/reconciliations', alpha)).json();
  assert.ok(recent.records.some((record) => record.id === restored.id));
  assert.ok(recent.records.every((record) => record.id !== b.split('/').at(-1)));
  const history = await (await send(base, '/intelligence/price-history', alpha)).json();
  assert.equal(history.observations.length, 3);
  assert.ok(history.observations.every((item) => item.sourceLineId.startsWith(restored.id)));
  const runs = await (await send(base, '/agents/runs', alpha)).json();
  assert.ok(runs.runs.length > 0 && runs.runs.every((run) => run.reconciliationId !== b.split('/').at(-1)));
  console.log('Persistence smoke passed: login, two workspaces, cross-workspace access denied, restart, PDF and CSV recovery, prices and logs, duplicate approval blocked.');
} finally {
  await stop();
}
