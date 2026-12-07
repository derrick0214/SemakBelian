/**
 * Generates the fixed acceptance sample PDFs into demo-data/.
 * Run: npx tsx demo-data/generate.ts
 * These PDFs exercise the deterministic text-layer extraction path.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

function simplePdf(lines: string[]): Buffer {
  // Emit each text line as its own BT…ET block at descending y so extractors
  // see one text run per visual line.
  let y = 750;
  const content = lines
    .map((l) => {
      const op = `BT /F1 10 Tf 50 ${y} Td (${l.replace(/[()\\]/g, '')}) Tj ET`;
      y -= 18;
      return op;
    })
    .join('\n');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

mkdirSync(here, { recursive: true });

const po = simplePdf([
  'ABC SUPPLIES SDN BHD',
  'PURCHASE ORDER',
  'PO No: PO-1001   Date: 01/12/2026',
  '1 Cooking Oil 5L 20 CTN RM40.00 RM800.00',
  '2 Rice 10kg 10 BAG RM25.00 RM250.00',
  '3 Sugar 1kg 5 PKT RM2.00 RM10.00',
]);
const docc = simplePdf([
  'ABC SUPPLIES SDN BHD',
  'DELIVERY ORDER',
  'DO No: DO-1001   Ref: PO-1001   Date: 02/12/2026',
  '1 Cooking Oil 5L 18 CTN',
  '2 Rice 10kg 10 BAG',
  '3 Sugar 1kg 5 PKT',
]);
const inv = simplePdf([
  'ABC SUPPLIES SDN BHD',
  'SUPPLIER INVOICE',
  'Invoice No: INV-1001   Ref: PO-1001   Date: 03/12/2026',
  '1 Cooking Oil 5L 20 CTN RM45.00 RM900.00',
  '2 Rice 10kg 10 BAG RM25.00 RM250.00',
  '3 Sugar 1kg 5 PKT RM2.00 RM10.00',
]);

writeFileSync(join(here, 'PO-1001.pdf'), po);
writeFileSync(join(here, 'DO-1001.pdf'), docc);
writeFileSync(join(here, 'INV-1001.pdf'), inv);
console.log('Sample PDFs written to demo-data/');
