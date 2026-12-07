import { describe, expect, it } from 'vitest';
import { reconcile } from '../src/engines/reconciliation.engine.js';
import type { DocumentLine, ReconciliationInput } from '../../shared/types/reconciliation.js';

function line(
  lineNumber: number,
  rawName: string,
  quantity: string,
  unit: string,
  unitPrice: string | null,
  netAmount?: string,
): DocumentLine {
  return { lineNumber, rawName, quantity, unit, unitPrice, netAmount: netAmount ?? null, productId: null };
}

const oil = 'Cooking Oil 5L';

/** Contract §4.3 gold sample: PO 20 CTN × RM40, DO 18, invoice 20 × RM45. */
function goldSample(): ReconciliationInput {
  return {
    poLines: [line(1, oil, '20', 'CTN', '40.00', '800.00')],
    doLines: [line(1, oil, '18', 'CTN', null)],
    invoiceLines: [line(1, oil, '20', 'CTN', '45.00', '900.00')],
  };
}

describe('reconciliation engine — contract acceptance samples', () => {
  it('gold sample: payable RM720, quantity diff RM90, price diff RM90, net RM180', () => {
    const snap = reconcile(goldSample());
    expect(snap.payableAmount).toBe('720.00');
    expect(snap.invoiceTotal).toBe('900.00');
    expect(snap.netDifference).toBe('180.00');
    expect(snap.quantityDifferenceTotal).toBe('90.00');
    expect(snap.priceDifferenceTotal).toBe('90.00');

    const qtyFinding = snap.findings.find((f) => f.type === 'QUANTITY_OVERBILLING');
    expect(qtyFinding?.amount).toBe('90.00');
    expect(qtyFinding?.quantityDelta).toBe('2');
    const priceFinding = snap.findings.find((f) => f.type === 'PRICE_MISMATCH');
    expect(priceFinding?.amount).toBe('90.00');
    // Quantity and price findings stay separate even though both are RM90.
    expect(snap.findings).toHaveLength(2);
  });

  it('clean trade: all amounts equal → no findings, no difference', () => {
    const snap = reconcile({
      poLines: [line(1, 'Rice 10kg', '10', 'BAG', '25.00', '250.00')],
      doLines: [line(1, 'Rice 10kg', '10', 'BAG', null)],
      invoiceLines: [line(1, 'Rice 10kg', '10', 'BAG', '25.00', '250.00')],
    });
    expect(snap.netDifference).toBe('0.00');
    expect(snap.findings).toHaveLength(0);
    expect(snap.payableAmount).toBe('250.00');
    expect(snap.comparableLineCount).toBe(1);
  });

  it('overbilled quantity with LOWER invoice price: quantity finding still stands', () => {
    const snap = reconcile({
      poLines: [line(1, 'Sugar 1kg', '20', 'PKT', '2.00', '40.00')],
      doLines: [line(1, 'Sugar 1kg', '18', 'PKT', null)],
      invoiceLines: [line(1, 'Sugar 1kg', '20', 'PKT', '1.50', '30.00')],
    });
    // Billable 18 × 1.50 = 27 payable (PO price 2.00 × 18 = 36 reference);
    // invoice 30. Quantity excess 2 × 1.50 = 3.
    // Signed price delta on billable qty: 18 × (1.50−2.00) = −9 (saving on
    // received units) — kept separately per contract, quantity finding stands.
    expect(snap.quantityDifferenceTotal).toBe('3.00');
    expect(snap.priceDifferenceTotal).toBe('-9.00');
    expect(snap.netDifference).toBe('-6.00'); // 30 − 36
    // Price finding exists but is a saving; quantity finding still stands.
    expect(snap.findings.map((f) => f.type)).toEqual(['QUANTITY_OVERBILLING', 'PRICE_MISMATCH']);
  });

  it('both quantity and price wrong on the same line: two findings, no double counting', () => {
    const snap = reconcile({
      poLines: [
        line(1, oil, '20', 'CTN', '40.00'),
        line(2, 'Rice 10kg', '10', 'BAG', '25.00'),
      ],
      doLines: [
        line(1, oil, '18', 'CTN', null),
        line(2, 'Rice 10kg', '10', 'BAG', null),
      ],
      invoiceLines: [
        line(1, oil, '20', 'CTN', '45.00', '900.00'),
        line(2, 'Rice 10kg', '12', 'BAG', '30.00', '360.00'),
      ],
    });
    // Oil: as gold sample → qty 90 + price 90.
    // Rice: billable 10 × 30 = 300 payable; excess 2 × 30 = 60 qty; price (30-25) × 10 = 50.
    expect(snap.quantityDifferenceTotal).toBe('150.00');
    expect(snap.priceDifferenceTotal).toBe('140.00');
    expect(snap.netDifference).toBe('290.00');
    expect(snap.findings).toHaveLength(4);
  });

  it('unauthorized extra item on invoice → UNAUTHORIZED_ITEM', () => {
    const snap = reconcile({
      poLines: [line(1, oil, '20', 'CTN', '40.00')],
      doLines: [line(1, oil, '20', 'CTN', null)],
      invoiceLines: [
        line(1, oil, '20', 'CTN', '40.00', '800.00'),
        line(2, 'Delivery Fee', '1', 'TRIP', '80.00', '80.00'),
      ],
    });
    expect(snap.findings.some((f) => f.type === 'UNAUTHORIZED_ITEM' && f.amount === '80.00')).toBe(true);
    expect(snap.netDifference).toBe('80.00');
  });

  it('missing DO line → MISSING_DELIVERY_EVIDENCE, no price analysis', () => {
    const snap = reconcile({
      poLines: [line(1, oil, '20', 'CTN', '40.00')],
      doLines: [],
      invoiceLines: [line(1, oil, '20', 'CTN', '45.00', '900.00')],
    });
    expect(snap.findings.map((f) => f.type)).toEqual(['MISSING_DELIVERY_EVIDENCE']);
    expect(snap.findings[0].amount).toBe('0.00');
    expect(snap.comparableLineCount).toBe(0);
  });

  it('partial delivery paid fully is caught via billable min()', () => {
    const snap = reconcile({
      poLines: [line(1, oil, '10', 'CTN', '40.00')],
      doLines: [line(1, oil, '6', 'CTN', null)],
      invoiceLines: [line(1, oil, '10', 'CTN', '40.00', '400.00')],
    });
    // Billable = min(10,6,10)=6 → payable 240; invoice 400 → net 160 = 4 excess × 40.
    expect(snap.payableAmount).toBe('240.00');
    expect(snap.quantityDifferenceTotal).toBe('160.00');
  });

  it('unit mismatch without conversion → UNIT_MISMATCH, no silent math', () => {
    const snap = reconcile({
      poLines: [line(1, oil, '3', 'CTN', '480.00', '1440.00')],
      doLines: [line(1, oil, '36', 'BTL', null)],
      invoiceLines: [line(1, oil, '36', 'BTL', '40.00', '1440.00')],
    });
    expect(snap.comparableLineCount).toBe(0);
    expect(snap.findings.map((f) => f.type)).toContain('UNIT_MISMATCH');
    expect(snap.payableAmount).toBe('0.00');
  });

  it('confirmed conversion 1 CTN = 12 BTL: 3 CTN ordered, 36 BTL delivered matches (contract §6)', () => {
    const snap = reconcile({
      poLines: [line(1, oil, '3', 'CTN', '480.00', '1440.00')],
      doLines: [line(1, oil, '36', 'BTL', null)],
      invoiceLines: [line(1, oil, '36', 'BTL', '40.00', '1440.00')],
    }, { [oil]: { fromUnit: 'CTN', toUnit: 'BTL', numerator: '12', denominator: '1' } });
    // DO/invoice normalized: 36 BTL = 3 CTN; invoice price 40.00/12 ≈ 3.33/BTL
    // → normalized 480.00/CTN. All quantities agree → clean, payable 1440.
    expect(snap.comparableLineCount).toBe(1);
    expect(snap.findings).toHaveLength(0);
    expect(snap.payableAmount).toBe('1440.00');
    expect(snap.netDifference).toBe('0.00');
  });

  it('determinism: same input → identical snapshot', () => {
    expect(reconcile(goldSample())).toEqual(reconcile(goldSample()));
  });
});
