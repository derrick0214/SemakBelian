import { describe, expect, it } from 'vitest';
import { investigate } from '../src/agents/audit.investigation.js';
import { reconcile } from '../src/engines/reconciliation.engine.js';
import { snapshotToCsv } from '../src/services/csv-export.service.js';
import type { ReconciliationInput } from '../../shared/types/reconciliation.js';

const gold: ReconciliationInput = {
  poLines: [{ lineNumber: 1, rawName: 'Cooking Oil 5L', productId: null, supplierSku: null, quantity: '20', unit: 'CTN', unitPrice: '40.00', netAmount: '800.00' }],
  doLines: [{ lineNumber: 1, rawName: 'Cooking Oil 5L', productId: null, supplierSku: null, quantity: '18', unit: 'CTN', unitPrice: null, netAmount: null }],
  invoiceLines: [{ lineNumber: 1, rawName: 'Cooking Oil 5L', productId: null, supplierSku: null, quantity: '20', unit: 'CTN', unitPrice: '45.00', netAmount: '900.00' }],
};

describe('Audit Agent investigation', () => {
  it('quantity finding triggers delivery-record search; inconclusive is flagged, not asserted', () => {
    const snap = reconcile(gold);
    const report = investigate(snap, gold);
    const qtyFinding = report.findings.find((f) => f.type === 'QUANTITY_OVERBILLING')!;
    const step = qtyFinding.investigation.find((s) => s.tool === 'search_delivery_records()')!;
    expect(step.inconclusive).toBe(true);
    expect(step.result).toContain('No additional delivery records');
    // Never claims the supplier failed to deliver.
    expect(step.result).not.toMatch(/did not deliver/i);
    expect(qtyFinding.recommendation).toContain('Verify with the supplier');
  });

  it('price finding checks purchase agreement and binds evidence', () => {
    const snap = reconcile(gold);
    const report = investigate(snap, gold);
    const priceFinding = report.findings.find((f) => f.type === 'PRICE_MISMATCH')!;
    const step = priceFinding.investigation.find((s) => s.tool === 'check_purchase_agreement()')!;
    expect(step.result).toContain('RM40.00');
    expect(step.inconclusive).toBeUndefined();
    const evidence = priceFinding.investigation.find((s) => s.tool === 'retrieve_document_evidence()')!;
    expect(evidence.result).toContain('PO #1');
    expect(evidence.result).toContain('INVOICE #1');
  });

  it('a related delivery record makes the search conclusive', () => {
    const snap = reconcile(gold);
    const report = investigate(snap, gold, [
      { documentNumber: 'DO-1001b', productKey: 'Cooking Oil 5L', quantity: '2', date: '2026-12-03' },
    ]);
    const step = report.findings.find((f) => f.type === 'QUANTITY_OVERBILLING')!
      .investigation.find((s) => s.tool === 'search_delivery_records()')!;
    expect(step.inconclusive).toBeUndefined();
    expect(step.result).toContain('DO-1001b');
  });

  it('missing DO produces blockers requiring finance input', () => {
    const snap = reconcile({ ...gold, doLines: [] });
    const report = investigate(snap, gold);
    expect(report.blockers.some((b) => b.includes('Missing delivery evidence'))).toBe(true);
  });
});

describe('CSV export', () => {
  it('escapes quotes and guards CSV injection in user text', () => {
    const snap = reconcile(gold);
    const report = investigate(snap, gold, []);
    const reviewed = report.findings.map((f) => ({ ...f, status: 'confirmed' as const }));
    const csv = snapshotToCsv('REC-0001', snap, reviewed, {
      decision: 'hold',
      reviewedBy: 'user-1',
      decidedAt: '2026-12-08T00:00:00Z',
      note: '=cmd|"/c calc"!A0 said "hello"',
    });
    // Injection guarded: leading = prefixed.
    expect(csv).toContain("'=cmd");
    // Quotes doubled.
    expect(csv).toContain('""hello""');
    // Amount columns match the snapshot.
    expect(csv).toContain('180.00');
    expect(csv).toContain('90.00');
    // CRLF line endings.
    expect(csv).toContain('\r\n');
  });

  it('export matches snapshot totals', () => {
    const snap = reconcile(gold);
    const csv = snapshotToCsv('REC-X', snap, [], null);
    expect(csv).toContain('REC-X');
    expect(csv).toContain('"720.00"');
    expect(csv).toContain('"180.00"');
  });
});
