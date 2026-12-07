import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const backend = fileURLToPath(new URL('../', import.meta.url));
const server = spawn(process.execPath, ['dist/backend/src/index.js'], {
  cwd: backend,
  env: { ...process.env, HOST: '127.0.0.1', PORT: '0', TESSERACT_PATH: '', OCR_ENABLED: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const port = await new Promise((resolve, reject) => {
  const timeout = globalThis.setTimeout(() => reject(new Error('Server startup timed out')), 8000);
  server.once('error', reject);
  server.once('exit', (code) => reject(new Error('Server exited: ' + code)));
  server.stdout.on('data', (chunk) => {
    const match = String(chunk).match(/listening on 127\.0\.0\.1:(\d+)/);
    if (match) { clearTimeout(timeout); resolve(Number(match[1])); }
  });
  server.stderr.on('data', (chunk) => process.stderr.write(chunk));
}).catch((error) => { server.kill(); throw error; });
const base = 'http://127.0.0.1:' + port;
async function request(path, options = {}) {
  return fetch(base + path, { ...options, signal: AbortSignal.timeout(35_000) });
}
async function json(path, options, expected = 200) {
  const res = await request('/api/v1' + path, options);
  const result = await res.json();
  assert.equal(res.status, expected, JSON.stringify(result));
  return result;
}
const post = (data) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

async function upload(clean, raster) {
  const form = new FormData();
  for (const [role, name] of [['po', 'PO-1001.pdf'], ['do', 'DO-1001.pdf'], ['invoice', 'INV-1001.pdf']]) {
    const uploadName = raster ? name.replace('.pdf', raster.suffix) : name;
    let bytes = await readFile(raster ? join(raster.directory, uploadName) : new URL('./' + name, import.meta.url));
    if (clean && role === 'invoice') {
      const source = bytes.toString('latin1');
      const updated = source.replace('INV-1001', 'INV-1002').replace('20 CTN RM45.00 RM900.00', '18 CTN RM40.00 RM720.00');
      assert.notEqual(updated, source);
      assert.equal(updated.length, source.length);
      bytes = Buffer.from(updated, 'latin1');
    }
    form.append(role, new Blob([bytes], { type: raster?.mime ?? 'application/pdf' }), uploadName);
  }
  return json('/reconciliations', { method: 'POST', body: form }, 202);
}

try {
  assert.match(await (await request('/')).text(), /SemakBelian/);
  const sample = await upload(false);
  assert.equal(sample.snapshot.netDifference, '180.00');
  assert.equal(sample.snapshot.quantityDifferenceTotal, '90.00');
  assert.equal(sample.snapshot.priceDifferenceTotal, '90.00');
  const path = '/reconciliations/' + sample.reconciliationId;
  assert.match(await (await request('/api/v1' + path + '/documents/do/preview')).text(), /^%PDF-/);
  const audit = await json(path + '/reconcile', post({}));
  assert.ok(audit.findings.every((finding) => finding.evidence.some((evidence) => evidence.sourcePage === 1)));
  const decision = {
    expectedRevision: audit.revision, auditRunId: audit.auditRunId, reviewedBy: 'Synthetic finance reviewer',
    receiptConfirmed: true, findingDecisions: audit.findings.map(({ type, productKey }) => ({ type, productKey, status: 'needs_information' })),
  };
  const blocked = await json(path + '/reviews', post({ ...decision, decision: 'approve' }), 409);
  assert.equal(blocked.error.code, 'UNRESOLVED_FINDINGS');
  assert.equal((await json(path + '/reviews', post({ ...decision, decision: 'hold' }))).status, 'on_hold');
  assert.match(await (await request('/api/v1' + path + '/export')).text(), /180\.00/);

  const clean = await upload(true);
  assert.equal(clean.snapshot.netDifference, '0.00');
  const cleanPath = '/reconciliations/' + clean.reconciliationId;
  const cleanAudit = await json(cleanPath + '/reconcile', post({}));
  const approved = await json(cleanPath + '/reviews', post({
    expectedRevision: cleanAudit.revision, auditRunId: cleanAudit.auditRunId, reviewedBy: 'Synthetic finance reviewer',
    receiptConfirmed: true, decision: 'approve', findingDecisions: [],
  }));
  assert.equal(approved.status, 'approved');
  assert.equal(approved.intelligence.comparisons.length, 3);
  const ocrFixtures = process.env.SEMAK_OCR_FIXTURES ||
    (process.argv.includes('--ocr') ? fileURLToPath(new URL('./ocr-fixtures/', import.meta.url)) : '');
  if (ocrFixtures) {
    for (const [suffix, mime] of [['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['-scanned.pdf', 'application/pdf']]) {
      const result = await upload(false, { suffix, mime, directory: ocrFixtures });
      assert.equal(result.status, 'input_review', JSON.stringify(result.extraction));
      for (const entry of Object.values(result.extraction)) {
        assert.equal(entry.source, 'ocr');
        assert.equal(entry.lineCount, 3, JSON.stringify(result));
      }
      assert.equal(result.snapshot.netDifference, '180.00', JSON.stringify(result.snapshot));
      const audit = await json('/reconciliations/' + result.reconciliationId + '/reconcile', post({}));
      assert.ok(audit.findings.length >= 2);
      assert.ok(audit.findings.every((finding) => finding.evidence.some((evidence) => evidence.sourcePage === 1)));
      console.log('OCR fixture passed: ' + suffix + ', 9 item rows, RM180 difference, and source-page evidence.');
    }
  }
  console.log('Release smoke passed: built frontend, PDF upload and preview, RM180 split, hold and CSV, clean approval and price observations.');
} finally {
  server.kill();
}
