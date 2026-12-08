import { describe, expect, it } from 'vitest';
import { buildDashboard, laterDuplicates, monthOf } from '../src/services/dashboard.service.js';
import type { DashboardCheck } from '../src/services/workspace.service.js';
import type { PriceObservation } from '../src/agents/intelligence.price.js';

let n = 0;
const check = (over: Partial<DashboardCheck> & { net?: string; total?: string; credit?: string; findings?: Array<{ type: string; amount: string; remainingAmount?: string }> }): DashboardCheck => {
  const { net = '0.00', total = '1000.00', credit, findings = [], ...rest } = over;
  return {
    id: 'c' + ++n, createdAt: '2026-12-05T02:00:00Z', status: 'approved', branchId: 'Subang', supplierId: 'ABC', invoiceNumber: 'INV-' + n, invoiceDate: `0${n % 9 + 1}/12/2026`,
    snapshot: { invoiceTotal: total, netDifference: net, payableAmount: '0', quantityDifferenceTotal: '0', priceDifferenceTotal: '0', comparableLineCount: 1, unmatchedLines: [],
      ...(credit ? { creditTotal: credit } : {}),
      findings: findings.map((f) => ({ productKey: 'Oil', description: '', evidence: [], status: 'open', ...f })) as never },
    ...rest,
  };
};
const price = (branchId: string, unitPrice: string, purchaseDate: string): PriceObservation => ({
  observationId: 'p' + ++n, sourceLineId: 'L' + n, branchId, supplierId: 'ABC', productKey: 'Oil', unit: 'CTN', currency: 'MYR', pricingBasis: 'standard',
  quantity: '10', unitPrice, purchaseDate, isDemo: false,
});

describe('dashboard', () => {
  it('counts a check in the Malaysian month it was checked in', () => {
    expect(monthOf('2026-11-30T16:30:00Z')).toBe('2026-12');
    expect(monthOf('2026-11-30T15:59:00Z')).toBe('2026-11');
  });

  it('sums the month, keeps what a credit note settled out, and makes the KPI equal the breakdown', () => {
    const checks = [
      check({ status: 'finance_review', total: '1160.00', net: '180.00', findings: [{ type: 'QUANTITY_OVERBILLING', amount: '90.00' }, { type: 'PRICE_MISMATCH', amount: '90.00' }] }),
      check({ status: 'approved', total: '800.00', net: '0.00', credit: '80.00', findings: [{ type: 'QUANTITY_OVERBILLING', amount: '80.00', remainingAmount: '0.00' }] }),
      check({ status: 'on_hold', total: '760.00', net: '40.00', findings: [{ type: 'PRICE_MISMATCH', amount: '40.00' }] }),
      check({ createdAt: '2026-10-05T02:00:00Z', total: '500.00' }),
    ];
    const dash = buildDashboard(checks, [], {});
    expect(dash.month).toBe('2026-12');
    expect(dash.kpis).toEqual({ invoiced: '2720.00', detected: '220.00', prevented: '120.00', potentialSavings: '0.00', invoicesChecked: 3, waiting: 1 });
    expect(dash.breakdown).toEqual([
      { kind: 'quantity', amount: '90.00' }, { kind: 'price', amount: '130.00' }, { kind: 'not_ordered', amount: '0.00' }, { kind: 'duplicate', amount: '0.00' }]);
    expect(dash.trend.map((t) => [t.month, t.invoiced, t.checks])).toEqual([
      ['2026-07', '0.00', 0], ['2026-08', '0.00', 0], ['2026-09', '0.00', 0], ['2026-10', '500.00', 1], ['2026-11', '0.00', 0], ['2026-12', '2720.00', 3]]);
    expect(dash.alerts).toEqual([expect.objectContaining({ kind: 'overcharge', amount: '180.00' })]);
  });

  it('filters by branch and by month', () => {
    const checks = [check({ branchId: 'Subang', total: '100.00' }), check({ branchId: 'Sri Petaling', total: '200.00' }), check({ createdAt: '2026-11-02T02:00:00Z', total: '50.00' })];
    expect(buildDashboard(checks, [], { branch: 'sri petaling' }).kpis.invoiced).toBe('200.00');
    expect(buildDashboard(checks, [], { month: '2026-11' }).kpis.invoiced).toBe('50.00');
    expect(buildDashboard(checks, [], { month: 'not-a-month' }).month).toBe('2026-12');
    expect(buildDashboard(checks, [], {}).branches).toEqual(['Sri Petaling', 'Subang']);
  });

  it('counts a resent invoice once, as a duplicate of the earlier one', () => {
    const first = check({ createdAt: '2026-12-01T02:00:00Z', invoiceNumber: 'INV-01002', total: '944.00' });
    const again = check({ createdAt: '2026-12-06T02:00:00Z', status: 'input_review', invoiceNumber: 'inv 1002', total: '944.00', net: '30.00',
      findings: [{ type: 'PRICE_MISMATCH', amount: '30.00' }] });
    expect([...laterDuplicates([first, again]).keys()]).toEqual([again.id]);
    const dash = buildDashboard([first, again], [], {});
    expect(dash.breakdown.find((b) => b.kind === 'duplicate')?.amount).toBe('944.00');
    expect(dash.breakdown.find((b) => b.kind === 'price')?.amount).toBe('0.00');
    expect(dash.alerts[0]).toMatchObject({ kind: 'duplicate', matches: 'INV-01002' });
  });

  it('raises price rises and branch gaps from approved prices', () => {
    const prices = [price('Subang', '38.00', '2026-10-09'), price('Subang', '40.00', '2026-11-09'), price('Sri Petaling', '37.00', '2026-11-09')];
    const dash = buildDashboard([check({})], prices, {});
    expect(dash.alerts).toEqual([
      expect.objectContaining({ kind: 'price_rise', branchId: 'Subang', from: '38.00', to: '40.00', changePct: '5.3' }),
      expect.objectContaining({ kind: 'branch_gap', lowBranchId: 'Sri Petaling', highBranchId: 'Subang', gap: '3.00' }),
    ]);
    expect(dash.kpis.potentialSavings).toBe('60.00');
    expect(buildDashboard([check({})], prices, { branch: 'Sri Petaling' }).kpis.potentialSavings).toBe('0.00');
  });
});

describe('monthly report', () => {
  it('lists the month\'s checks with totals by branch and supplier', async () => {
    const { buildReport } = await import('../src/services/dashboard.service.js');
    const checks = [
      check({ branchId: 'Subang', supplierId: 'ABC', status: 'on_hold', total: '1160.00', net: '180.00' }),
      check({ branchId: 'Subang', supplierId: 'XYZ', status: 'approved', total: '800.00', net: '0.00', credit: '80.00' }),
      check({ branchId: 'Sri Petaling', supplierId: 'ABC', status: 'approved', total: '944.00' }),
      check({ createdAt: '2026-11-02T02:00:00Z', total: '50.00' }),
    ];
    const report = buildReport(checks, {});
    expect(report.month).toBe('2026-12');
    expect(report.totals).toEqual({ checks: 3, approved: 2, onHold: 1, invoiced: '2904.00', toQuery: '180.00', credited: '80.00', heldBack: '180.00' });
    expect(report.byBranch.map((b) => [b.name, b.checks, b.invoiced])).toEqual([['Sri Petaling', 1, '944.00'], ['Subang', 2, '1960.00']]);
    expect(report.bySupplier.map((b) => [b.name, b.checks])).toEqual([['ABC', 2], ['XYZ', 1]]);
    expect(buildReport(checks, { branch: 'subang' }).rows).toHaveLength(2);
    expect(buildReport(checks, { month: '2026-11' }).totals.invoiced).toBe('50.00');
  });
});
