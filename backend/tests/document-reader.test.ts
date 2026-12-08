import { beforeEach, describe, expect, it } from 'vitest';
import { extractHeaderFields, parseLineItems, parseMoney } from '../src/services/document-reader.service.js';
import { validateUpload } from '../src/services/upload.service.js';

const PO_PDF_TEXT = `
ABC SUPPLIES SDN BHD
PURCHASE ORDER
PO No: PO-1001          Date: 01/12/2026
Supplier: Supplier A          Branch: Subang

1  Cooking Oil 5L            20 CTN   RM40.00   RM800.00
2  Rice 10kg                 10 BAG   RM25.00   RM250.00
3  Sugar 1kg                  5 PKT   RM2.00    RM10.00

Total: RM1,060.00
`;

describe('Document Agent deterministic layer', () => {
  it('parses money with RM prefix and thousands separators', () => {
    expect(parseMoney('RM45.00')).toBe('45.00');
    expect(parseMoney('RM1,060.00')).toBe('1060.00');
    expect(parseMoney('2.5')).toBe('2.5');
    expect(parseMoney('abc')).toBeNull();
  });

  it('extracts line items from PO text with page evidence', () => {
    const { lines, evidence } = parseLineItems(PO_PDF_TEXT);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatchObject({
      rawName: 'Cooking Oil 5L',
      quantity: '20',
      unit: 'CTN',
      unitPrice: '40.00',
      netAmount: '800.00',
    });
    expect(lines[1].unit).toBe('BAG');
    expect(lines[2].quantity).toBe('5');
    // Provenance: every line carries its source text and page.
    expect(evidence).toHaveLength(3);
    expect(evidence[0]).toMatchObject({ lineNumber: 1, sourcePage: 1 });
    expect(evidence[0].sourceText).toContain('Cooking Oil 5L');
  });

  it('extracts header fields (doc number, PO ref, date)', () => {
    const header = extractHeaderFields(PO_PDF_TEXT);
    expect(header.documentNumber).toBe('PO-1001');
    expect(header.documentDate).toBe('01/12/2026');
  });

  it('rejects non-document uploads (magic byte check)', () => {
    const fake = Buffer.from('this is definitely not a pdf, just renamed');
    const result = validateUpload('invoice', { ...fakeFile, buffer: fake } as any);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('does not look like');
  });

  it('rejects invalid document role', () => {
    const result = validateUpload('quote', { ...fakeFile, buffer: fakePdf() } as any);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('role');
  });

  it('accepts a real PDF buffer', () => {
    const result = validateUpload('invoice', { ...fakeFile, buffer: fakePdf() } as any);
    expect(result.ok).toBe(true);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
});

let fakeFile: { originalname: string; mimetype: string; size: number; buffer: Buffer };
function fakePdf(): Buffer {
  return Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('1 2 3')]);
}
beforeEach(() => {
  fakeFile = { originalname: 'test.pdf', mimetype: 'application/pdf', size: 100, buffer: fakePdf() };
});

import { strictSsl } from '../src/services/postgres-state.service.js';

describe('PostgreSQL connection strings', () => {
  it('keeps full certificate checks for sslmode=require and leaves other settings alone', () => {
    expect(strictSsl('postgresql://u:p@ep-x.aws.neon.tech/neondb?sslmode=require&channel_binding=require'))
      .toBe('postgresql://u:p@ep-x.aws.neon.tech/neondb?sslmode=verify-full&channel_binding=require');
    expect(strictSsl('postgres://u:p@h/db?channel_binding=require&sslmode=prefer')).toBe('postgres://u:p@h/db?channel_binding=require&sslmode=verify-full');
    expect(strictSsl('postgres://u:p@127.0.0.1:5432/db')).toBe('postgres://u:p@127.0.0.1:5432/db');
    expect(strictSsl('postgres://u:p@h/db?sslmode=disable')).toBe('postgres://u:p@h/db?sslmode=disable');
  });
});
