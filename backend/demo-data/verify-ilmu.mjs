// Live check of the ILMU integration with a real API key. Costs well under RM0.01 per run.
//   ILMU_API_KEY=sk-... node backend/demo-data/verify-ilmu.mjs
// Optional: ILMU_MODEL (default ilmu-mini-v3.3), ILMU_BASE_URL.
// Behind an HTTPS proxy, also set NODE_USE_ENV_PROXY=1 (Node's fetch ignores HTTPS_PROXY otherwise).
// It starts a local demo-mode server, uploads the RM180 sample with the invoice in Bahasa Malaysia,
// asks ILMU for pairings, applies them and checks that the RM180 result comes back.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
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
  console.log('ILMU live check passed.');
} finally {
  if (server.exitCode === null) { const done = once(server, 'exit'); server.kill(); await done; }
}
