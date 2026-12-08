import { Decimal } from 'decimal.js';
import { d, money, qty } from '../engines/decimal.js';
import type { PriceObservation } from './intelligence.price.js';

/**
 * Cross-branch price comparison (Intelligence Agent, deterministic).
 *
 * For each product and unit bought by two or more branches, take each branch's latest approved
 * price. The lowest is the benchmark. A branch above it gets an ESTIMATED saving: the price gap
 * times what that branch bought in the window (90 days up to the latest purchase of the product).
 * It is an estimate, not money saved: the cheaper price may come from another supplier, another
 * pack or a one-off offer. Only approved, non-demo-mixed observations are used, as for price history.
 */

export const BRANCH_WINDOW_DAYS = 90;

export interface BranchPrice {
  branchId: string;
  supplierId: string;
  latestPrice: string;
  purchaseDate: string;
  /** Quantity this branch bought in the window, in the product's unit. */
  windowQuantity: string;
  /** (latestPrice − lowest) × windowQuantity; 0.00 for the cheapest branch. */
  estimatedSaving: string;
}

export interface BranchComparison {
  productKey: string;
  unit: string;
  lowestPrice: string;
  lowestBranchId: string;
  /** Highest latest price over the lowest, in percent, 1 decimal. */
  spreadPct: string;
  windowStart: string;
  windowEnd: string;
  branches: BranchPrice[];
  estimatedSaving: string;
}

const daysBefore = (date: string, days: number) => {
  const t = new Date(date + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() - days);
  return t.toISOString().slice(0, 10);
};

export function compareBranches(observations: PriceObservation[]): BranchComparison[] {
  const groups = new Map<string, PriceObservation[]>();
  for (const o of observations) {
    const key = JSON.stringify([o.productKey, o.unit.toUpperCase(), o.currency, o.pricingBasis, o.isDemo]);
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  const result: BranchComparison[] = [];
  for (const list of groups.values()) {
    const windowEnd = list.reduce((max, o) => (o.purchaseDate > max ? o.purchaseDate : max), list[0].purchaseDate);
    const windowStart = daysBefore(windowEnd, BRANCH_WINDOW_DAYS - 1);
    const byBranch = new Map<string, PriceObservation[]>();
    for (const o of list) {
      const branch = o.branchId.trim().toLowerCase();
      byBranch.set(branch, [...(byBranch.get(branch) ?? []), o]);
    }
    if (byBranch.size < 2) continue;
    // Latest per branch: newest date, then the one recorded last.
    const latest = [...byBranch.values()].map((items) => items.reduce((a, b) => (b.purchaseDate >= a.purchaseDate ? b : a)));
    const lowest = latest.reduce((a, b) => (d(b.unitPrice).lt(a.unitPrice) ? b : a));
    const highest = latest.reduce((a, b) => (d(b.unitPrice).gt(a.unitPrice) ? b : a));
    let total = d(0);
    const branches = latest.map((o) => {
      const bought = byBranch.get(o.branchId.trim().toLowerCase())!
        .filter((x) => x.purchaseDate >= windowStart && x.purchaseDate <= windowEnd)
        .reduce((sum, x) => sum.add(x.quantity), d(0));
      const saving = d(money(Decimal.max(d(o.unitPrice).minus(lowest.unitPrice), 0).mul(bought)));
      total = total.add(saving);
      return { branchId: o.branchId, supplierId: o.supplierId, latestPrice: money(o.unitPrice), purchaseDate: o.purchaseDate,
        windowQuantity: qty(bought), estimatedSaving: money(saving) };
    }).sort((a, b) => d(a.latestPrice).cmp(b.latestPrice) || a.branchId.localeCompare(b.branchId));
    result.push({
      productKey: list[0].productKey, unit: list[0].unit.toUpperCase(), lowestPrice: money(lowest.unitPrice), lowestBranchId: lowest.branchId,
      spreadPct: d(lowest.unitPrice).isZero() ? '0.0' : d(highest.unitPrice).minus(lowest.unitPrice).div(lowest.unitPrice).mul(100).toDecimalPlaces(1).toFixed(1),
      windowStart, windowEnd, branches, estimatedSaving: money(total),
    });
  }
  return result.sort((a, b) => d(b.estimatedSaving).cmp(a.estimatedSaving) || a.productKey.localeCompare(b.productKey));
}
