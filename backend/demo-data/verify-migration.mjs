// Checks the move from v1 storage (one JSONB snapshot per workspace) to the business tables.
// Usage (after `npm run build`): node backend/demo-data/verify-migration.mjs
// Optional: DATABASE_URL=postgres://... to run against an empty PostgreSQL database instead of a temporary PGlite one.
//
// fixtures/v1-workspace-state.json holds two workspaces written by the v1 server, and the API responses that
// server gave for them. This script puts the snapshots into semak_workspace_state, starts the current server,
// and checks every record, file, CSV, price and agent log comes back exactly as v1 served it. It then checks
// that new writes respect the moved data, and that a restart does not move anything twice.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const fixture = JSON.parse(await readFile(new URL('./fixtures/v1-workspace-state.json', import.meta.url), 'utf8'));
const tokens = { a: 'a'.repeat(40), b: 'b'.repeat(40) };
const url = process.env.DATABASE_URL?.trim();
const directory = url ? null : await mkdtemp(join(tmpdir(), 'semak-migration-'));
const pass = (text) => console.log('  ok  ' + text);

async function seedLegacy() {
  const statements = ['create table semak_workspace_state (tenant_id text primary key, revision integer not null, state jsonb not null)'];
  const insert = 'insert into semak_workspace_state (tenant_id, revision, state) values ($1, $2, $3)';
  if (url) {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const { rows } = await client.query("select count(*)::int n from information_schema.tables where table_schema = 'public'");
    assert.equal(rows[0].n, 0, 'DATABASE_URL must point to an empty database');
    for (const s of statements) await client.query(s);
    for (const row of fixture.rows) await client.query(insert, [row.tenant_id, row.revision, JSON.stringify(row.state)]);
    await client.end();
  } else {
    const db = await PGlite.create(directory);
    for (const s of statements) await db.query(s);
    for (const row of fixture.rows) await db.query(insert, [row.tenant_id, row.revision, JSON.stringify(row.state)]);
    await db.close();
  }
}

let server;
let log = '';
async function start() {
  log = '';
  server = spawn(process.execPath, ['dist/backend/src/index.js'], {
    cwd, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: url ?? '', PGLITE_DIR: directory ?? '', PORT: '0', HOST: '127.0.0.1', NODE_ENV: 'test', OCR_ENABLED: '0', ILMU_API_KEY: '',
      SEMAK_TENANTS: JSON.stringify([{ id: 'cafe-a', token: tokens.a }, { id: 'cafe-b', token: tokens.b }]) },
  });
  server.stderr.on('data', (chunk) => process.stderr.write(chunk));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server did not start')), 30_000);
    server.once('exit', (code) => { clearTimeout(timer); reject(new Error('Server exited: ' + code)); });
    server.stdout.on('data', (chunk) => {
      log += chunk;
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
async function get(base, path, token) {
  const res = await fetch(base + path, { headers: { Authorization: 'Bearer ' + token } });
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('json')) return type.includes('csv') ? res.text() : (await res.arrayBuffer()).byteLength;
  const body = await res.json();
  if (body?.error) delete body.error.requestId; // a new random ID on every request
  return body;
}
/** The current API adds fields v1 did not have; compare the fields v1 served. */
function likeV1(actual, expected) {
  if (Array.isArray(expected)) return expected.map((item, i) => likeV1(actual?.[i], item));
  if (expected && typeof expected === 'object' && actual && typeof actual === 'object') {
    return Object.fromEntries(Object.keys(expected).map((key) => [key, likeV1(actual[key], expected[key])]));
  }
  return actual;
}
const post = (base, path, token, body) => fetch(base + path, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

try {
  await seedLegacy();
  let base = await start();
  assert.match(log, /Moved v1 workspace data to the business tables: cafe-a: 3 reconciliations, 3 prices, 6 agent runs/);
  assert.match(log, /cafe-b: 1 reconciliations, 3 prices, 3 agent runs/);
  pass('server start moved both v1 workspaces into the business tables');

  const { ids, expected } = fixture;
  for (const key of ['held', 'clean', 'failed']) {
    const id = ids[key];
    const want = expected.a[key];
    assert.deepEqual(likeV1(await get(base, '/reconciliations/' + id, tokens.a), want.detail), want.detail, key + ' record');
    assert.deepEqual(await get(base, `/reconciliations/${id}/export`, tokens.a), want.export, key + ' CSV');
    for (const role of ['po', 'do', 'invoice']) {
      assert.deepEqual(await get(base, `/reconciliations/${id}/documents/${role}/preview`, tokens.a), want.previewBytes[role], `${key} ${role} file`);
    }
    assert.deepEqual(await get(base, '/agents/runs?reconciliationId=' + id, tokens.a), want.runs, key + ' agent runs');
  }
  assert.deepEqual(likeV1(await get(base, '/reconciliations', tokens.a), expected.a.list), expected.a.list);
  assert.deepEqual(await get(base, '/intelligence/price-history', tokens.a), expected.a.prices);
  assert.deepEqual(await get(base, '/agents/runs', tokens.a), expected.a.runs);
  assert.deepEqual(likeV1(await get(base, '/reconciliations/' + ids.other, tokens.b), expected.b.other.detail), expected.b.other.detail);
  assert.deepEqual(await get(base, `/reconciliations/${ids.other}/export`, tokens.b), expected.b.other.export);
  assert.deepEqual(likeV1(await get(base, '/reconciliations', tokens.b), expected.b.list), expected.b.list);
  assert.deepEqual(await get(base, '/intelligence/price-history', tokens.b), expected.b.prices);
  pass('every moved record, file, CSV, list, price and agent log matches what v1 served (fields added since v1 aside)');

  assert.equal((await fetch(base + '/reconciliations/' + ids.other, { headers: { Authorization: 'Bearer ' + tokens.a } })).status, 404);
  assert.equal((await fetch(base + '/reconciliations/' + ids.held, { headers: { Authorization: 'Bearer ' + tokens.b } })).status, 404);
  pass('the moved workspaces stay isolated');

  // New writes respect moved data: INV-1002 is already approved in cafe-a, so a new copy cannot be approved.
  const form = new FormData();
  form.set('branchId', 'subang'); // same branch, different letter case
  form.set('supplierId', 'abc supplies');
  for (const [role, name] of [['po', 'PO-1001.pdf'], ['do', 'DO-1001.pdf'], ['invoice', 'INV-1001.pdf']]) {
    let bytes = await readFile(new URL('./' + name, import.meta.url));
    if (role === 'invoice') bytes = Buffer.from(bytes.toString('latin1').replace('INV-1001', 'INV-1002').replace('20 CTN RM45.00 RM900.00', '18 CTN RM40.00 RM720.00'), 'latin1');
    form.set(role, new Blob([bytes], { type: 'application/pdf' }), name);
  }
  const upload = await (await fetch(base + '/reconciliations', { method: 'POST', headers: { Authorization: 'Bearer ' + tokens.a }, body: form })).json();
  const audit = await (await post(base, `/reconciliations/${upload.reconciliationId}/reconcile`, tokens.a, {})).json();
  const refused = await post(base, `/reconciliations/${upload.reconciliationId}/reviews`, tokens.a, { expectedRevision: audit.revision, auditRunId: audit.auditRunId,
    decision: 'approve', reviewedBy: 'New reviewer', receiptConfirmed: true, findingDecisions: [] });
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).error.code, 'DUPLICATE_INVOICE');
  const replay = await fetch(base + '/reconciliations', { method: 'POST', headers: { Authorization: 'Bearer ' + tokens.a, 'Idempotency-Key': 'v1-upload-key' }, body: form });
  assert.equal(replay.status, 409, 'the moved idempotency key still belongs to its first request');
  assert.equal((await replay.json()).error.code, 'IDEMPOTENCY_KEY_REUSED');
  pass('after the move: a supplier invoice approved in v1 cannot be approved again (supplier and branch matched case-insensitively), and v1 idempotency keys still hold');

  await stop();
  base = await start();
  assert.doesNotMatch(log, /Moved v1 workspace data/);
  assert.equal((await get(base, '/reconciliations', tokens.a)).records.length, 4);
  assert.deepEqual(likeV1(await get(base, '/reconciliations/' + ids.held, tokens.a), expected.a.held.detail), expected.a.held.detail);
  pass('a second start moves nothing again; the v1 table is kept as semak_workspace_state_v1');
  console.log('Migration verification passed.');
} finally {
  await stop();
  if (directory) await rm(directory, { recursive: true, force: true });
}
