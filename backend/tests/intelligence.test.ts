import { describe, expect, it } from 'vitest';
import { comparePrices, findBaseline, observationFromLine, type PriceObservation } from '../src/agents/intelligence.price.js';
import type { DocumentLine } from '../../shared/types/reconciliation.js';

function obs(partial: Partial<PriceObservation>): PriceObservation {
  return {
    observationId: partial.observationId ?? 'OBS-T',
    sourceLineId: partial.sourceLineId ?? 'L1',
    branchId: partial.branchId ?? 'b1',
    supplierId: partial.supplierId ?? 's1',
    productKey: partial.productKey ?? 'Cooking Oil 5L',
    unit: partial.unit ?? 'CTN',
    currency: 'MYR',
    pricingBasis: 'standard',
    quantity: '20',
    unitPrice: partial.unitPrice ?? '40.00',
    purchaseDate: partial.purchaseDate ?? '2026-11-01',
    isDemo: true,
  };
}

describe('Intelligence Agent price analysis', () => {
  it('RM40 → RM48 with same comparability key gives +20%', () => {
    const history = [obs({ unitPrice: '40.00', purchaseDate: '2026-11-01' })];
    const latest = obs({ unitPrice: '48.00', purchaseDate: '2026-12-01' });
    const cmp = comparePrices(latest, history);
    expect(cmp.status).toBe('ok');
    expect(cmp.priceChangePct).toBe('20.00');
  });

  it('no comparable baseline → explicit no_baseline, not an invented number', () => {
    const history = [obs({ branchId: 'other-branch', unitPrice: '40.00' })];
    const latest = obs({ unitPrice: '48.00', purchaseDate: '2026-12-01' });
    const cmp = comparePrices(latest, history);
    expect(cmp.status).toBe('no_baseline');
    expect(cmp.priceChangePct).toBeNull();
    expect(cmp.reason).toBeTruthy();
  });

  it('different spec/unit/currency blocks comparison', () => {
    const history = [obs({ unit: 'BTL', unitPrice: '4.00' })];
    const latest = obs({ unit: 'CTN', unitPrice: '48.00', purchaseDate: '2026-12-01' });
    expect(findBaseline(latest, history)).toBeNull();
  });

  it('baseline must be EARLIER: same-day or later observations excluded', () => {
    const history = [obs({ unitPrice: '30.00', purchaseDate: '2026-12-01' })];
    const latest = obs({ unitPrice: '48.00', purchaseDate: '2026-12-01' });
    expect(findBaseline(latest, history)).toBeNull();
    const earlier = [obs({ unitPrice: '30.00', purchaseDate: '2026-11-01' })];
    expect(findBaseline(latest, earlier)?.unitPrice).toBe('30.00');
  });

  it('monthly cost impact uses constant volume (blueprint §7.3: RM8 × 100 = RM800/mo)', () => {
    const history = [obs({ unitPrice: '40.00' })];
    const latest = obs({ unitPrice: '48.00', purchaseDate: '2026-12-01' });
    const cmp = comparePrices(latest, history, '100');
    expect(cmp.monthlyCostImpact).toBe('800.00');
    expect(cmp.annualCostImpact).toBe('9600.00');
  });

  it('zero or negative price observation rejected', () => {
    const line: DocumentLine = { lineNumber: 1, rawName: 'X', productId: null, supplierSku: null, quantity: '5', unit: 'CTN', unitPrice: '0.00', netAmount: null };
    expect(observationFromLine(line, { observationId: 'o', sourceLineId: 's', branchId: 'b', supplierId: 'sp', purchaseDate: '2026-12-01' })).toBeNull();
  });

  it('line with missing unit/price/qty cannot become an observation', () => {
    const line: DocumentLine = { lineNumber: 1, rawName: 'X', productId: null, supplierSku: null, quantity: '5', unit: null, unitPrice: '40.00', netAmount: null };
    expect(observationFromLine(line, { observationId: 'o', sourceLineId: 's', branchId: 'b', supplierId: 'sp', purchaseDate: '2026-12-01' })).toBeNull();
  });
});
