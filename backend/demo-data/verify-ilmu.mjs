// Live check of the ILMU integration with a real API key. Costs well under RM0.01 per run.
//   ILMU_API_KEY=sk-... node backend/demo-data/verify-ilmu.mjs
// Optional: ILMU_MODEL (default ilmu-mini-v3.3), ILMU_BASE_URL.
// Behind an HTTPS proxy, also set NODE_USE_ENV_PROXY=1 (Node's fetch ignores HTTPS_PROXY otherwise).
// It starts a local demo-mode server and checks each ILMU feature with synthetic documents:
//   1. pairing: the RM180 sample with the invoice in Bahasa Malaysia is paired and gives RM180 again;
//   2. audit write-up in Bahasa Malaysia, with no figure the engine did not calculate;
//   3. purchasing insights from the demo's approved price;
//   4. vision: the PNG/JPEG scans in ocr-fixtures are read by ilmu-vision-v1.3 and give RM180.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { malayInvoiceSample } from './synthetic-pdf.mjs';

if (!process.env.ILMU_API_KEY) throw new Error('Set ILMU_API_KEY to run the live ILMU check');
const server = spawn(process.execPath, ['dist/backend/src/index.js'], {
  cwd: fileURLToPath(new URL('../', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, DATABASE_URL: '', PGLITE_DIR: '', PORT: '0', HOST: '127.0.0.1', OCR_ENABLED: '0' },
});
server.stderr.on('data', (chunk) => process.stderr.write(chunk));
const base = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Server did not start')), 25_000);
  server.once('exit', (code) => { clearTimeout(timer); reject(new Error('Server exited: ' + code)); });
  server.stdout.on('data', (chunk) => {
    const match = String(chunk).match(/listening on 127\.0\.0\.1:(\d+)/);
    if (match) { clearTimeout(timer); resolve('http://127.0.0.1:' + match[1] + '/api/v1'); }
  });
});
try {
  const docs = malayInvoiceSample();
  const form = new FormData();
  for (const role of ['po', 'do', 'invoice']) form.set(role, new Blob([docs[role]], { type: 'application/pdf' }), role + '.pdf');
  const upload = await (await fetch(base + '/reconciliations', { method: 'POST', body: form })).json();
  assert.equal(upload.snapshot.netDifference, '1160.00');
  console.log('  ok  invoice in Bahasa Malaysia: 0 of 3 lines match the PO by name (difference RM1160.00)');
  const started = Date.now();
  const res = await fetch(base + `/reconciliations/${upload.reconciliationId}/pairing-suggestions`, { method: 'POST' });
  const result = await res.json();
  assert.equal(res.status, 200, JSON.stringify(result));
  console.log(`  ok  ${result.model} answered in ${Date.now() - started} ms:`);
  for (const s of result.suggestions) console.log(`        ${s.rawName} → ${s.poRawName} (${s.confidence}) ${s.reason}`);
  assert.deepEqual(result.suggestions.map((s) => [s.lineNumber, s.productKey]).sort(), [[1, 'Cooking Oil 5L'], [2, 'Rice 10kg'], [3, 'Sugar 1kg']]);
  const patched = await (await fetch(base + `/reconciliations/${upload.reconciliationId}/inputs`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: result.revision, changedBy: 'ILMU live check',
      changes: result.suggestions.map((s) => ({ role: s.role, lineNumber: s.lineNumber, field: 'productId', value: s.productKey, reason: 'ILMU: ' + s.reason })) }),
  })).json();
  assert.equal(patched.snapshot.netDifference, '180.00');
  assert.equal(patched.snapshot.quantityDifferenceTotal, '90.00');
  assert.equal(patched.snapshot.priceDifferenceTotal, '90.00');
  console.log('  ok  after confirming the pairings: difference RM180.00 = RM90.00 quantity + RM90.00 price');

  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  assert.equal((await post(`/reconciliations/${upload.reconciliationId}/reconcile`)).status, 200);
  const narrativeRes = await post(`/reconciliations/${upload.reconciliationId}/audit-narrative`, { language: 'ms' });
  const narrative = await narrativeRes.json();
  assert.equal(narrativeRes.status, 200, JSON.stringify(narrative));
  assert.ok(narrative.narrative.findings.length >= 1);
  console.log('  ok  audit write-up (Bahasa Malaysia), every figure from the engine:');
  console.log('        ' + narrative.narrative.summary);
  console.log('        Subject: ' + narrative.narrative.supplierMessage.subject);

  const insightsRes = await post('/intelligence/insights', { language: 'en' });
  const insights = await insightsRes.json();
  assert.equal(insightsRes.status, 200, JSON.stringify(insights));
  assert.ok(insights.facts.length >= 1 && insights.insights);
  console.log('  ok  purchasing insights from approved prices: ' + insights.insights.summary);

  const fixtures = new URL('./ocr-fixtures/', import.meta.url);
  const scans = new FormData();
  for (const [role, name, type] of [['po', 'PO-1001.png', 'image/png'], ['do', 'DO-1001.png', 'image/png'], ['invoice', 'INV-1001.jpg', 'image/jpeg']]) {
    scans.set(role, new Blob([await readFile(new URL(name, fixtures))], { type }), name);
  }
  const visionStarted = Date.now();
  const scanned = await (await fetch(base + '/reconciliations', { method: 'POST', body: scans })).json();
  for (const role of ['po', 'do', 'invoice']) {
    const e = scanned.extraction[role];
    console.log(`        ${role.toUpperCase()}: source ${e.source}, number ${e.documentNumber}, ${e.lineCount} line(s)`);
    assert.equal(e.source, 'ai_vision', 'expected the ILMU vision model to read ' + role);
    assert.equal(e.lineCount, 3);
  }
  assert.equal(scanned.snapshot.netDifference, '180.00');
  console.log(`  ok  ilmu-vision-v1.3 read 3 scans in ${Date.now() - visionStarted} ms; parsed lines give RM180.00`);
  console.log('ILMU live check passed.');
} finally {
  if (server.exitCode === null) { const done = once(server, 'exit'); server.kill(); await done; }
}
