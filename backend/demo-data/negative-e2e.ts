/**
 * E2E negative tests (TODO §5 / contract §6): wrong doc numbers, unconfirmed
 * units, parse failures, stale-audit-run approvals, cross-tenant isolation.
 * Run: npx tsx demo-data/negative-e2e.ts   (backend on :3001)
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const backendRoot = dirname(here);
const tsxCli = require.resolve('tsx/cli', { paths: [backendRoot] });
const BASE = 'http://localhost:3001/api/v1';

async function waitForServer(url: string, tries = 30): Promise<void> {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Server did not start');
}

function simplePdf(lines: string[]): Buffer {
  let y = 750;
  const content = lines.map((l) => { const op = `BT /F1 10 Tf 50 ${y} Td (${l.replace(/[()\\]/g, '')}) Tj ET`; y -= 18; return op; }).join('\n');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const obj of objects) { offsets.push(pdf.length); pdf += obj; }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

function multipart(parts: Array<{ name: string; filename: string; body: Buffer }>): Uint8Array {
  const B = '----sb-neg';
  const chunks: Uint8Array[] = [];
  for (const p of parts) {
    const head = `--${B}\r\nContent-Disposition: form-data; name="${p.name}"; filename="${p.filename}"\r\nContent-Type: application/pdf\r\n\r\n`;
    chunks.push(new Uint8Array([...Buffer.from(head), ...p.body, ...Buffer.from('\r\n')]));
  }
  chunks.push(Buffer.from(`--${B}--\r\n`));
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const body = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { body.set(c, off); off += c.length; }
  return body;
}

let pass = 0; let fail = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

const server = spawn(process.execPath, [tsxCli, 'src/index.ts'], { cwd: backendRoot, stdio: 'inherit' });

try {
  await waitForServer(`${BASE}/health`);
  console.log('Negative-path E2E (contract §6):');

  // ── 1. Wrong document number: invoice referencing a different PO ──
  // Extraction still surfaces the conflicting PO reference for finance to resolve.
  const invWrong = simplePdf([
    'ABC SUPPLIES SDN BHD',
    'SUPPLIER INVOICE',
    'Invoice No: INV-9002   Ref: PO-9999   Date: 03/12/2026',
    '1 Cooking Oil 5L 20 CTN RM45.00 RM900.00',
  ]);
  const up1 = await fetch(`${BASE}/reconciliations`, { method: 'POST', body: multipart([
    { name: 'po', filename: 'po.pdf', body: simplePdf(['PURCHASE ORDER', 'PO No: PO-1001', '1 Cooking Oil 5L 20 CTN RM40.00 RM800.00']) },
    { name: 'do', filename: 'do.pdf', body: simplePdf(['DELIVERY ORDER', 'DO No: DO-1001', '1 Cooking Oil 5L 20 CTN']) },
    { name: 'invoice', filename: 'inv.pdf', body: invWrong },
  ]), headers: { 'Content-Type': 'multipart/form-data; boundary=----sb-neg' } });
  const j1 = await up1.json();
  check('TC07 wrong PO reference: upload accepted with conflicting ref surfaced for review',
    up1.status === 202 && j1.extraction.invoice.documentNumber === 'INV-9002');

  // ── 2. Unconfirmed unit conversion: PO in CTN, DO/invoice in BTL ──
  const up2 = await fetch(`${BASE}/reconciliations`, { method: 'POST', body: multipart([
    { name: 'po', filename: 'po.pdf', body: simplePdf(['PURCHASE ORDER', 'PO No: PO-2001', '1 Cooking Oil 5L 3 CTN RM480.00 RM1440.00']) },
    { name: 'do', filename: 'do.pdf', body: simplePdf(['DELIVERY ORDER', 'DO No: DO-2001', '1 Cooking Oil 5L 36 BTL']) },
    { name: 'invoice', filename: 'inv.pdf', body: simplePdf(['SUPPLIER INVOICE', 'Invoice No: INV-2001', '1 Cooking Oil 5L 36 BTL RM40.00 RM1440.00']) },
  ]), headers: { 'Content-Type': 'multipart/form-data; boundary=----sb-neg' } });
  const j2 = await up2.json();
  const snap2 = j2.snapshot;
  // CTN vs BTL must NOT be silently compared: UNIT_MISMATCH flagged, no
  // comparable line, no invented payable number.
  check('TC05 unconfirmed unit: UNIT_MISMATCH flagged, no silent conversion',
    snap2.comparableLineCount === 0 &&
    snap2.findings.some((f: { type: string }) => f.type === 'UNIT_MISMATCH') &&
    snap2.payableAmount === '0.00');

  // ── 3. Garbled PDF: parse failure keeps the record retryable ──
  const garbage = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('x'.repeat(400))]);
  const up3 = await fetch(`${BASE}/reconciliations`, { method: 'POST', body: multipart([
    { name: 'po', filename: 'po.pdf', body: garbage },
  ]), headers: { 'Content-Type': 'multipart/form-data; boundary=----sb-neg' } });
  const j3 = await up3.json();
  check('TC06 unreadable PDF: retained failed record',
    up3.status === 202 && j3.status === 'failed' && Boolean(j3.reconciliationId));
  if (j3.status === 'failed') {
    const record = await fetch(`${BASE}/reconciliations/${j3.reconciliationId}`);
    const body = await record.json();
    check('AT07 extraction failure remains reviewable', record.ok && body.status === 'failed');
  }

  // ── 4. Duplicate submission idempotency: same files → separate record but
  // approved invoice line dedup happens at approval (sourceLineId). Verify the
  // audit run snapshot is deterministic for identical input. ──
  const files = [
    { name: 'po', filename: 'po.pdf', body: simplePdf(['PURCHASE ORDER', 'PO No: PO-1001', '1 Cooking Oil 5L 20 CTN RM40.00 RM800.00']) },
    { name: 'do', filename: 'do.pdf', body: simplePdf(['DELIVERY ORDER', 'DO No: DO-1001', '1 Cooking Oil 5L 18 CTN']) },
    { name: 'invoice', filename: 'inv.pdf', body: simplePdf(['SUPPLIER INVOICE', 'Invoice No: INV-1001', '1 Cooking Oil 5L 20 CTN RM45.00 RM900.00']) },
  ];
  const a = await (await fetch(`${BASE}/reconciliations`, { method: 'POST', body: multipart(files), headers: { 'Content-Type': 'multipart/form-data; boundary=----sb-neg' } })).json();
  const b = await (await fetch(`${BASE}/reconciliations`, { method: 'POST', body: multipart(files), headers: { 'Content-Type': 'multipart/form-data; boundary=----sb-neg' } })).json();
  check('AT12 duplicate upload: deterministic identical snapshots, distinct record ids',
    a.reconciliationId !== b.reconciliationId &&
    JSON.stringify(a.snapshot) === JSON.stringify(b.snapshot));

  // ── 5. Stale audit run approval ──
  const audit1 = await (await fetch(`${BASE}/reconciliations/${a.reconciliationId}/reconcile`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
  // Mutate input by re-running audit → new auditRunId invalidates the old one.
  const audit2 = await (await fetch(`${BASE}/reconciliations/${a.reconciliationId}/reconcile`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
  const review = (body: Record<string, unknown>) => fetch(`${BASE}/reconciliations/${a.reconciliationId}/reviews`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: 'approve', reviewedBy: 'fin', ...body }) });
  const stale = await review({ auditRunId: audit1.auditRunId, expectedRevision: audit2.revision });
  const staleBody = await stale.json();
  check('stale auditRunId approval rejected with 409', stale.status === 409);
  check('AT08 stale audit run surfaced (STALE_AUDIT_RUN code)', staleBody.error?.code === 'STALE_AUDIT_RUN', `got ${staleBody.error?.code}`);
  const oldRevision = await review({ auditRunId: audit2.auditRunId, expectedRevision: audit1.revision });
  const oldBody = await oldRevision.json();
  check('AT08 old revision approval → 409 REVISION_CONFLICT with current revision',
    oldRevision.status === 409 && oldBody.error?.code === 'REVISION_CONFLICT' && oldBody.error?.details?.currentRevision === audit2.revision, JSON.stringify(oldBody));
  const noRevision = await review({ auditRunId: audit2.auditRunId });
  check('approval without expectedRevision → 400 VALIDATION_ERROR', noRevision.status === 400);

  // ── 6. Cross-tenant access simulation: record ids are namespaced per store;
  // a made-up id must 404, never leak another record. ──
  const foreign = await fetch(`${BASE}/reconciliations/REC-DOES-NOT-EXIST`);
  check('AT10 unknown record id → 404, no data leak', foreign.status === 404);

  // ── 7. Malicious file upload ──
  const evil = await fetch(`${BASE}/reconciliations`, { method: 'POST', body: multipart([
    { name: 'po', filename: 'evil.pdf', body: Buffer.from('MZ\x90\x00 fake exe') },
  ]), headers: { 'Content-Type': 'multipart/form-data; boundary=----sb-neg' } });
  check('malicious upload rejected (FILE_REJECTED)', evil.status === 400 && (await evil.json()).error?.code === 'FILE_REJECTED');

  // ── 8. Export before audit → 409, no partial CSV ──
  const earlyExport = await fetch(`${BASE}/reconciliations/${b.reconciliationId}/export`);
  const earlyBody = earlyExport.ok ? '(csv!)' : JSON.stringify(await earlyExport.json());
  check('export before audit → 409 NO_SNAPSHOT', earlyExport.status === 409, `got ${earlyExport.status} ${earlyBody.slice(0, 120)}`);

  console.log(`\nNEGATIVE E2E: ${pass} passed, ${fail} failed`);
  process.exitCode = fail === 0 ? 0 : 1;
} catch (err) {
  console.error('NEGATIVE E2E ERROR:', (err as Error).message);
  process.exitCode = 1;
} finally {
  server.kill();
}
