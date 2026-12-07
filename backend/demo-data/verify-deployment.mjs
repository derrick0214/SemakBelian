// Acceptance check against a deployed SemakBelian URL with two synthetic workspaces.
// It uses only the public API, so it works against Render, Docker or a local server.
//
//   BASE_URL=https://your-app.onrender.com TOKEN_A=... TOKEN_B=... node backend/demo-data/verify-deployment.mjs
//   (restart or redeploy the service)
//   BASE_URL=... TOKEN_A=... TOKEN_B=... node backend/demo-data/verify-deployment.mjs --after-restart
//
// TOKEN_A and TOKEN_B are two workspace tokens from the server's SEMAK_TENANTS.
// The first run saves the record IDs it created in .semak-deployment-check.json
// (or CHECK_FILE); --after-restart reads them and checks everything is still there.
// Each run uses a fresh invoice number, so it can be repeated on the same database.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

const base = (process.env.BASE_URL ?? '').replace(/\/+$/, '');
const tokens = { a: process.env.TOKEN_A, b: process.env.TOKEN_B };
if (!base || !tokens.a || !tokens.b) throw new Error('Set BASE_URL, TOKEN_A and TOKEN_B');
const checkFile = process.env.CHECK_FILE ?? '.semak-deployment-check.json';
const afterRestart = process.argv.includes('--after-restart');
const pass = (text) => console.log('  ok  ' + text);

async function call(method, path, token, { body, form, expect } = {}) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {};
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(base + '/api/v1' + path, { method, headers, body: payload, signal: AbortSignal.timeout(90_000) });
  const type = res.headers.get('content-type') ?? '';
  const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  if (expect !== undefined) assert.equal(res.status, expect, `${method} ${path} → ${res.status} ${type.includes('json') ? JSON.stringify(data) : ''}`);
  return { status: res.status, data, res };
}
async function upload(token, { clean, invoiceNumber }) {
  const form = new FormData();
  form.set('branchId', 'branch-deploy-check');
  form.set('supplierId', 'supplier-deploy-check');
  for (const [role, name] of [['po', 'PO-1001.pdf'], ['do', 'DO-1001.pdf'], ['invoice', 'INV-1001.pdf']]) {
    let bytes = await readFile(new URL('./' + name, import.meta.url));
    if (role === 'invoice') {
      let text = bytes.toString('latin1').replace('INV-1001', invoiceNumber);
      if (clean) text = text.replace('20 CTN RM45.00 RM900.00', '18 CTN RM40.00 RM720.00');
      assert.equal(text.length, bytes.length);
      bytes = Buffer.from(text, 'latin1');
    }
    form.set(role, new Blob([bytes], { type: 'application/pdf' }), name);
  }
  return (await call('POST', '/reconciliations', token, { form, expect: 202 })).data;
}
async function review(token, id, decision, status) {
  const audit = (await call('POST', `/reconciliations/${id}/reconcile`, token, { body: {}, expect: 200 })).data;
  return (await call('POST', `/reconciliations/${id}/reviews`, token, { body: {
    expectedRevision: audit.revision, auditRunId: audit.auditRunId, decision, reviewedBy: 'Deployment check', receiptConfirmed: true,
    findingDecisions: audit.findings.map(({ type, productKey }) => ({ type, productKey, status, note: 'Deployment check' })),
  }, expect: 200 })).data;
}
async function denied(id, token) {
  for (const suffix of ['', '/documents/po/preview', '/export']) {
    assert.equal((await call('GET', `/reconciliations/${id}${suffix}`, token)).status, 404, `cross-workspace access to ${id}${suffix}`);
  }
}

const health = await call('GET', '/health', null, { expect: 200 });
assert.equal(health.data.ok, true);
const session = (await call('GET', '/session', null, { expect: 200 })).data;
assert.equal(session.authRequired, true, 'The deployment runs in demo mode: set DATABASE_URL and SEMAK_TENANTS');
const page = await fetch(base + '/');
assert.match(await page.text(), /SemakBelian/);
assert.equal((await call('GET', '/reconciliations', null)).status, 401);
const who = {};
for (const key of ['a', 'b']) {
  const signed = await call('POST', '/session', null, { body: { token: tokens[key] }, expect: 200 });
  who[key] = signed.data.workspace;
  assert.match(signed.res.headers.get('set-cookie') ?? '', /HttpOnly/i);
}
assert.notEqual(who.a, who.b, 'TOKEN_A and TOKEN_B must belong to different workspaces');
pass(`${base}: page, health, persistent mode, sign-in for ${who.a} and ${who.b}`);

if (!afterRestart) {
  const run = randomBytes(2).toString('hex').toUpperCase();
  const sample = await upload(tokens.a, { clean: false, invoiceNumber: 'H' + run.padEnd(7, '0').slice(0, 7) });
  assert.equal(sample.snapshot.payableAmount, '980.00');
  assert.equal(sample.snapshot.netDifference, '180.00');
  assert.equal(sample.snapshot.quantityDifferenceTotal, '90.00');
  assert.equal(sample.snapshot.priceDifferenceTotal, '90.00');
  pass('A uploads the sample: reference RM980.00, difference RM180.00 = RM90.00 quantity + RM90.00 price');
  assert.equal((await review(tokens.a, sample.reconciliationId, 'hold', 'needs_information')).status, 'on_hold');
  assert.match((await call('GET', `/reconciliations/${sample.reconciliationId}/export`, tokens.a, { expect: 200 })).data.toString('utf8'), /180\.00/);
  pass('A holds it and downloads the CSV with RM180.00');
  const invoiceNumber = 'A' + run.padEnd(7, '0').slice(0, 7);
  const clean = await upload(tokens.a, { clean: true, invoiceNumber });
  const approved = await review(tokens.a, clean.reconciliationId, 'approve', 'explained');
  assert.equal(approved.status, 'approved');
  assert.equal(approved.intelligence.comparisons.length, 3);
  pass(`A approves clean invoice ${invoiceNumber}; 3 price observations`);
  const other = await upload(tokens.b, { clean: true, invoiceNumber });
  assert.equal((await review(tokens.b, other.reconciliationId, 'approve', 'explained')).status, 'approved');
  pass('B approves its own invoice with the same number');
  await denied(sample.reconciliationId, tokens.b);
  await denied(clean.reconciliationId, tokens.b);
  await denied(other.reconciliationId, tokens.a);
  pass('A and B cannot open each other\'s records, PDFs or CSVs');
  await writeFile(checkFile, JSON.stringify({ base, held: sample.reconciliationId, approved: clean.reconciliationId, other: other.reconciliationId }, null, 2));
  console.log(`Deployment check passed. Restart the service, then run again with --after-restart (IDs saved in ${checkFile}).`);
} else {
  const saved = JSON.parse(await readFile(checkFile, 'utf8'));
  const held = (await call('GET', `/reconciliations/${saved.held}`, tokens.a, { expect: 200 })).data;
  assert.equal(held.status, 'on_hold');
  assert.equal(held.snapshot.netDifference, '180.00');
  assert.equal((await call('GET', `/reconciliations/${saved.approved}`, tokens.a, { expect: 200 })).data.status, 'approved');
  for (const role of ['po', 'do', 'invoice']) {
    const file = (await call('GET', `/reconciliations/${saved.held}/documents/${role}/preview`, tokens.a, { expect: 200 })).data;
    assert.equal(file.subarray(0, 5).toString('latin1'), '%PDF-');
  }
  assert.match((await call('GET', `/reconciliations/${saved.held}/export`, tokens.a, { expect: 200 })).data.toString('utf8'), /180\.00/);
  pass('after restart: hold and approval kept, 3 original PDFs and the CSV open');
  const prices = (await call('GET', '/intelligence/price-history', tokens.a, { expect: 200 })).data.observations;
  assert.equal(prices.filter((item) => item.sourceLineId.startsWith(saved.approved)).length, 3);
  assert.ok(prices.every((item) => !item.sourceLineId.startsWith(saved.other)));
  pass('after restart: A still has its 3 price observations and none of B\'s');
  await denied(saved.held, tokens.b);
  await denied(saved.other, tokens.a);
  pass('after restart: workspaces still isolated');
  console.log('Deployment check after restart passed.');
}
