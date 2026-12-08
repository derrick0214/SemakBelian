import { describe, expect, it } from 'vitest';
import { compareBranches } from '../src/agents/intelligence.branches.js';
import type { PriceObservation } from '../src/agents/intelligence.price.js';
import { looseInvoiceNumber } from '../src/services/workspace.service.js';

let n = 0;
const obs = (branchId: string, unitPrice: string, quantity: string, purchaseDate: string, extra: Partial<PriceObservation> = {}): PriceObservation => ({
  observationId: String(++n), sourceLineId: 'L' + n, branchId, supplierId: 'abc', productKey: 'Cooking Oil 5L', unit: 'CTN', currency: 'MYR',
  pricingBasis: 'standard', quantity, unitPrice, purchaseDate, isDemo: false, ...extra,
});

describe('cross-branch price comparison', () => {
  it('benchmarks the lowest latest price and estimates the saving for dearer branches', () => {
    const [c] = compareBranches([
      obs('Subang', '42.00', '10', '2026-10-01'),
      obs('Subang', '45.00', '20', '2026-11-20'),
      obs('Sri Petaling', '40.00', '15', '2026-11-25', { supplierId: 'xyz' }),
    ]);
    expect(c.lowestPrice).toBe('40.00');
    expect(c.lowestBranchId).toBe('Sri Petaling');
    expect(c.spreadPct).toBe('12.5');
    expect([c.windowStart, c.windowEnd]).toEqual(['2026-08-28', '2026-11-25']);
    // Subang's latest price is RM45; it bought 30 CTN in the window: 5 × 30.
    expect(c.branches.map((b) => [b.branchId, b.latestPrice, b.windowQuantity, b.estimatedSaving])).toEqual([
      ['Sri Petaling', '40.00', '15', '0.00'],
      ['Subang', '45.00', '30', '150.00'],
    ]);
    expect(c.estimatedSaving).toBe('150.00');
  });

  it('leaves out purchases before the 90-day window', () => {
    const [c] = compareBranches([obs('A', '50.00', '100', '2026-01-01'), obs('A', '50.00', '4', '2026-11-01'), obs('B', '48.00', '1', '2026-11-30')]);
    expect(c.branches.find((b) => b.branchId === 'A')?.windowQuantity).toBe('4');
    expect(c.estimatedSaving).toBe('8.00');
  });

  it('needs two branches, and keeps units, demo data and branch spelling apart', () => {
    expect(compareBranches([obs('A', '40.00', '1', '2026-11-01'), obs('a ', '41.00', '1', '2026-11-02')])).toEqual([]);
    expect(compareBranches([obs('A', '40.00', '1', '2026-11-01'), obs('B', '3.50', '12', '2026-11-02', { unit: 'BTL' })])).toEqual([]);
    expect(compareBranches([obs('A', '40.00', '1', '2026-11-01'), obs('B', '45.00', '1', '2026-11-02', { isDemo: true })])).toEqual([]);
  });

  it('sorts products by estimated saving', () => {
    const list = compareBranches([
      obs('A', '10.00', '1', '2026-11-01', { productKey: 'Sugar', unit: 'PKT' }), obs('B', '11.00', '1', '2026-11-01', { productKey: 'Sugar', unit: 'PKT' }),
      obs('A', '40.00', '10', '2026-11-01'), obs('B', '44.00', '10', '2026-11-01'),
    ]);
    expect(list.map((c) => [c.productKey, c.estimatedSaving])).toEqual([['Cooking Oil 5L', '40.00'], ['Sugar', '1.00']]);
  });
});

describe('similar invoice numbers', () => {
  it('ignores punctuation, spaces, case and leading zeros', () => {
    expect(new Set(['INV-01001', 'inv 1001', 'INV1001', 'INV/1001', 'Inv-0001001'].map(looseInvoiceNumber))).toEqual(new Set(['INV|1001']));
    expect(looseInvoiceNumber('INV-1001')).not.toBe(looseInvoiceNumber('INV-10010'));
    expect(looseInvoiceNumber('2026-001')).toBe(looseInvoiceNumber('2026/1'));
    expect(looseInvoiceNumber('2026-001')).not.toBe(looseInvoiceNumber('20261'));
  });
});
