import { describe, expect, it } from 'vitest';
import { reconcile } from '../src/engines/reconciliation.engine.js';
import type { DocumentLine, ReconciliationInput } from '../../shared/types/reconciliation.js';

const line = (lineNumber: number, rawName: string, quantity: string, unit: string, unitPrice: string | null, netAmount: string | null = null): DocumentLine =>
  ({ lineNumber, rawName, quantity, unit, unitPrice, netAmount, productId: null });
const oil = 'Cooking Oil 5L';
const rice = 'Rice 10kg';

/** PO 20 CTN oil at RM40 and 10 bags of rice at RM25, delivered over two trips. */
function split(): ReconciliationInput {
  return {
    poLines: [line(1, oil, '20', 'CTN', '40.00', '800.00'), line(2, rice, '10', 'BAG', '25.00', '250.00')],
    doLines: [line(1, oil, '12', 'CTN', null), line(2, rice, '10', 'BAG', null)],
    do2Lines: [line(1, oil, '8', 'CTN', null)],
    invoiceLines: [line(1, oil, '20', 'CTN', '40.00', '800.00'), line(2, rice, '10', 'BAG', '25.00', '250.00')],
  };
}

describe('several delivery orders, returns and credit notes', () => {
  it('adds up two delivery orders: 12 + 8 CTN covers an invoice for 20', () => {
    const snap = reconcile(split());
    expect(snap.findings).toEqual([]);
    expect(snap.unmatchedLines).toEqual([]);
    expect(snap.payableAmount).toBe('1050.00');
    expect(snap.netDifference).toBe('0.00');
    expect(snap.comparableLineCount).toBe(2);
    expect(snap).not.toHaveProperty('creditTotal');
  });

  it('a product only on the second delivery order still counts as delivered', () => {
    const input = split();
    input.doLines = [line(2, rice, '10', 'BAG', null)];
    input.do2Lines = [line(1, oil, '20', 'CTN', null)];
    expect(reconcile(input).findings).toEqual([]);
  });

  it('subtracts returned goods: 2 CTN sent back are billed as overbilling', () => {
    const input = { ...split(), returnLines: [line(1, oil, '2', 'CTN', null)] };
    const snap = reconcile(input);
    const finding = snap.findings.find((f) => f.type === 'QUANTITY_OVERBILLING')!;
    expect(finding.amount).toBe('80.00');
    expect(finding.quantityDelta).toBe('2');
    expect(finding.description).toContain('DO 12 + 8, 2 returned, so 18 received');
    expect(finding.evidence.map((e) => e.role)).toEqual(['po', 'do', 'do2', 'return', 'invoice']);
    expect(snap.netDifference).toBe('80.00');
  });

  it('a credit note for the returned goods settles the difference', () => {
    const input = { ...split(), returnLines: [line(1, oil, '2', 'CTN', null)], creditLines: [line(1, oil, '2', 'CTN', '40.00', '80.00')] };
    const snap = reconcile(input);
    expect(snap.creditTotal).toBe('80.00');
    expect(snap.netDifference).toBe('0.00');
    const finding = snap.findings[0];
    expect([finding.amount, finding.creditedAmount, finding.remainingAmount]).toEqual(['80.00', '80.00', '0.00']);
    expect(finding.evidence.at(-1)?.role).toBe('credit');
    expect(snap.unmatchedLines).toEqual([]);
  });

  it('a credit note covers quantity first, then price; a short credit leaves the rest to query', () => {
    // Gold sample (RM90 quantity + RM90 price) with a RM120 credit note.
    const input: ReconciliationInput = {
      poLines: [line(1, oil, '20', 'CTN', '40.00', '800.00')],
      doLines: [line(1, oil, '18', 'CTN', null)],
      invoiceLines: [line(1, oil, '20', 'CTN', '45.00', '900.00')],
      creditLines: [line(1, oil, '1', 'LOT', null, '120.00')],
    };
    const snap = reconcile(input);
    const [quantity, price] = snap.findings;
    expect([quantity.type, quantity.creditedAmount, quantity.remainingAmount]).toEqual(['QUANTITY_OVERBILLING', '90.00', '0.00']);
    expect([price.type, price.creditedAmount, price.remainingAmount]).toEqual(['PRICE_MISMATCH', '30.00', '60.00']);
    expect(snap.netDifference).toBe('60.00');
    expect(snap.quantityDifferenceTotal).toBe('90.00');
  });

  it('a credit note line that matches no invoiced product, or has no amount, needs a person', () => {
    const input = { ...split(), creditLines: [line(1, 'Sugar 1kg', '1', 'PKT', '2.00', '2.00'), line(2, oil, '1', 'CTN', null)] };
    const snap = reconcile(input);
    expect(snap.unmatchedLines).toEqual([
      { role: 'credit', lineNumber: 2, reason: 'Credit note line needs an amount' },
      { role: 'credit', lineNumber: 1, reason: 'Credit note line does not match an invoiced product' },
    ]);
    expect(snap.creditTotal).toBe('2.00');
  });

  it('more returned than delivered is flagged, not computed', () => {
    const input = { ...split(), returnLines: [line(1, oil, '25', 'CTN', null)] };
    const snap = reconcile(input);
    expect(snap.unmatchedLines).toContainEqual({ role: 'return', lineNumber: 1, reason: 'More returned than delivered' });
    expect(snap.comparableLineCount).toBe(1);
  });

  it('a return for a product that was never delivered is flagged', () => {
    const input = { ...split(), returnLines: [line(1, 'Sugar 1kg', '1', 'PKT', null)] };
    expect(reconcile(input).unmatchedLines).toContainEqual({ role: 'return', lineNumber: 1, reason: 'Return note line has no delivery to subtract from' });
  });

  it('the same product twice on one extra delivery order needs manual matching', () => {
    const input = split();
    input.do2Lines = [line(1, oil, '4', 'CTN', null), line(2, oil, '4', 'CTN', null)];
    expect(reconcile(input).unmatchedLines).toContainEqual({ role: 'do2', lineNumber: 2, reason: 'Repeated product on the same document requires manual matching' });
  });

  it('converts second-delivery and return quantities with a confirmed conversion', () => {
    const input: ReconciliationInput = {
      poLines: [line(1, oil, '2', 'CTN', '48.00', '96.00')],
      doLines: [line(1, oil, '12', 'BTL', null)],
      do2Lines: [line(1, oil, '12', 'BTL', null)],
      returnLines: [line(1, oil, '6', 'BTL', null)],
      invoiceLines: [line(1, oil, '2', 'CTN', '48.00', '96.00')],
    };
    const snap = reconcile(input, { [oil]: { fromUnit: 'CTN', toUnit: 'BTL', numerator: '12', denominator: '1' } });
    const finding = snap.findings.find((f) => f.type === 'QUANTITY_OVERBILLING')!;
    expect(finding.quantityDelta).toBe('0.5');
    expect(finding.amount).toBe('24.00');
    expect(snap.payableAmount).toBe('72.00');
  });

  it('a credit note never cancels a unit problem', () => {
    const input: ReconciliationInput = {
      poLines: [line(1, oil, '2', 'CTN', '48.00', '96.00')],
      doLines: [line(1, oil, '24', 'BTL', null)],
      invoiceLines: [line(1, oil, '2', 'CTN', '48.00', '96.00')],
      creditLines: [line(1, oil, '1', 'CTN', '48.00', '48.00')],
    };
    const snap = reconcile(input);
    expect(snap.findings.map((f) => [f.type, f.creditedAmount])).toEqual([['UNIT_MISMATCH', undefined]]);
  });
});
