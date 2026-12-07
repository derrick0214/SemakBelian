// Document Agent E2E: upload → preview → correct fields → confirm conversion → re-match.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const http = require('node:http');
const fs = require('fs');
const path = require('path');

const D = fileURLToPath(new URL('.', import.meta.url));
const B = '----sb-da';
let pass = 0, fail = 0;
const check = (n, ok, d) => { if (ok) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (d ? ' — ' + d : '')); } };

function req(pathName, method, headers, body) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: 'localhost', port: 3001, path: pathName, method, headers }, (res) => {
      let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => {
        if (b.startsWith('<!DOCTYPE') || b.startsWith('<html')) return reject(new Error(`HTML response ${res.statusCode} from ${method} ${pathName}: ${b.slice(0, 120)}`));
        resolve({ s: res.statusCode, j: b ? JSON.parse(b) : null, raw: b, headers: res.headers });
      });
    });
    r.on('error', reject);
    if (body) r.end(body); else r.end();
  });
}
function json(pathName, method, obj) {
  if (method === 'GET') return req(pathName, method, {}, null);
  const data = JSON.stringify(obj);
  return req(pathName, method, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }, data);
}

(async () => {
  try {
    // 1. Upload unit-mismatch case (PO CTN vs DO/INV BTL) — proper one-op-per-line PDFs
    function pdf(lines: string[]): Buffer {
      let y = 750;
      const content = lines.map((l) => { const op = `BT /F1 10 Tf 50 ${y} Td (${l}) Tj ET`; y -= 18; return op; }).join('\n');
      const objects = [
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
        `4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`,
        '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
      ];
      let p = '%PDF-1.4\n'; const offs: number[] = [];
      for (const o of objects) { offs.push(p.length); p += o; }
      const xs = p.length;
      p += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
      for (const o of offs) p += `${String(o).padStart(10, '0')} 00000 n \n`;
      p += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xs}\n%%EOF\n`;
      return Buffer.from(p, 'latin1');
    }
    const po = pdf(['PURCHASE ORDER', 'PO No: PO-3001', '1 Cooking Oil 5L 3 CTN RM480.00 RM1440.00']);
    const docc = pdf(['DELIVERY ORDER', 'DO No: DO-3001', '1 Cooking Oil 5L 36 BTL']);
    const inv = pdf(['SUPPLIER INVOICE', 'Invoice No: INV-3001', '1 Cooking Oil 5L 36 BTL RM40.00 RM1440.00']);
    const parts = [['po', 'PO-3001.pdf', po], ['do', 'DO-3001.pdf', docc], ['invoice', 'INV-3001.pdf', inv]]
      .map(([n, f, buf]) => { const h = `--${B}\r\nContent-Disposition: form-data; name="${n}"; filename="${f}"\r\nContent-Type: application/pdf\r\n\r\n`; return Buffer.concat([Buffer.from(h), buf, Buffer.from('\r\n')]); });
    const body = Buffer.concat([...parts, Buffer.from(`--${B}--\r\n`)]);
    const up = await req('/api/v1/reconciliations', 'POST', { 'Content-Type': `multipart/form-data; boundary=${B}`, 'Content-Length': body.length }, body);
    const id = up.j.reconciliationId;
    check('upload unit-mismatch case', up.s === 202 && up.j.snapshot.findings.some((f) => f.type === 'UNIT_MISMATCH'));

    // 2. Line evidence present with page numbers
    const det = await json(`/api/v1/reconciliations/${id}`, 'GET', null);
    check('line evidence recorded (page + source text)',
      det.j.lineEvidence?.invoice?.[0]?.sourcePage === 1 && det.j.lineEvidence.invoice[0].sourceText.includes('Cooking Oil'));

    // 3. Original preview (binary PDF — use raw request, no JSON parse)
    const prev = await new Promise((resolve, reject) => {
      http.get({ host: 'localhost', port: 3001, path: `/api/v1/reconciliations/${id}/documents/invoice/preview` }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ s: res.statusCode, buf: Buffer.concat(chunks), ct: res.headers['content-type'] }));
      }).on('error', reject);
    });
    check('original invoice preview served (application/pdf)',
      prev.s === 200 && prev.ct.includes('pdf') && prev.buf.slice(0, 5).toString() === '%PDF-');
    const prevMiss = await req(`/api/v1/reconciliations/REC-XXX/documents/po/preview`, 'GET', {}, null);
    check('preview on unknown id → 404', prevMiss.s === 404);

    // 4. Correct the invoice line: quantity 36 → 35 BTL and amount RM1440 → RM1400 (35 × RM40).
    // Correcting only the quantity would leave a genuine CALCULATION_MISMATCH on the line.
    const patched = await json(`/api/v1/reconciliations/${id}/inputs`, 'PATCH', {
      expectedRevision: up.j.revision, changedBy: 'fin-1',
      changes: [
        { role: 'invoice', lineNumber: 1, field: 'quantity', value: '35', reason: 'typo correction' },
        { role: 'invoice', lineNumber: 1, field: 'netAmount', value: '1400.00', reason: 'typo correction' },
      ],
    });
    check('PATCH inputs: applied, version bumped, history kept',
      patched.s === 200 && patched.j.inputVersion === 2 && patched.j.changes.length === 2 && patched.j.changes[0].oldValue === '36');
    check('re-match after correction: quantity diff 1 BTL flagged (no conversion yet → still UNIT_MISMATCH)',
      patched.j.snapshot.findings.some((f) => f.type === 'UNIT_MISMATCH'));

    // 5. Confirm conversion 1 CTN = 12 BTL
    const conv = await json(`/api/v1/reconciliations/${id}/conversions`, 'POST', {
      expectedRevision: patched.j.revision, productKey: 'Cooking Oil 5L', fromUnit: 'CTN', toUnit: 'BTL', numerator: '12', denominator: '1', confirmedBy: 'fin-1',
    });
    check('conversion confirmed → re-matched with conversion applied',
      conv.s === 200 && conv.j.conversions['Cooking Oil 5L'] && conv.j.snapshot.comparableLineCount === 1);
    // 35 BTL ≈ 2.917 CTN vs 3 CTN PO → billable 2.917; qty under-billed not flagged
    // (only overbilling is); price normalized 40×12=480 → no price diff.
    check('converted snapshot: payable ≈ 1400.00 (2.917 CTN × 480)',
      conv.j.snapshot.payableAmount === '1400.00' && conv.j.snapshot.findings.length === 0);

    // 6. Validation errors
    const badField = await json(`/api/v1/reconciliations/${id}/inputs`, 'PATCH', {
      expectedRevision: conv.j.revision, changedBy: 'fin-1', changes: [{ role: 'invoice', lineNumber: 1, field: 'secretField', value: 'x' }],
    });
    check('invalid correction field → 400', badField.s === 400);
    const badDen = await json(`/api/v1/reconciliations/${id}/conversions`, 'POST', {
      expectedRevision: conv.j.revision, productKey: 'X', fromUnit: 'A', toUnit: 'B', numerator: '1', denominator: '0', confirmedBy: 'fin',
    });
    check('denominator 0 rejected → 400 (contract §3)', badDen.s === 400);

    console.log(`\nDOCUMENT AGENT E2E: ${pass} passed, ${fail} failed`);
    process.exitCode = fail === 0 ? 0 : 1;
  } catch (e) {
    console.log('DOCUMENT AGENT E2E FAIL:', e.message);
    process.exitCode = 1;
  }
})();
