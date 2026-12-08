import { Decimal } from 'decimal.js';
import { d, money } from '../engines/decimal.js';
import { compareBranches } from '../agents/intelligence.branches.js';
import type { PriceObservation } from '../agents/intelligence.price.js';
import { looseInvoiceNumber, type DashboardCheck } from './workspace.service.js';

/**
 * Figures for the dashboard (docs/openapi.json, GET /dashboard), worked out from the checks the
 * person may see and the approved prices. A check belongs to the month it was checked in, in
 * Malaysia time. Money is summed in decimals; nothing here is estimated except potentialSavings,
 * which comes from the cross-branch comparison and says so.
 */

const MYT = 8 * 3600_000;
export const monthOf = (isoTime: string) => new Date(new Date(isoTime).getTime() + MYT).toISOString().slice(0, 7);
const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
const positive = (value: string | null | undefined) => (value && d(value).gt(0) ? d(value) : d(0));
const sum = (values: Decimal[]) => values.reduce((a, b) => a.add(b), d(0));
const WAITING = new Set(['input_review', 'finance_review', 'failed']);

export type Alert =
  | { kind: 'overcharge'; reconciliationId: string; at: string; supplierId: string; branchId: string; invoiceNumber: string | null; amount: string }
  | { kind: 'duplicate'; reconciliationId: string; at: string; supplierId: string; branchId: string; invoiceNumber: string | null; amount: string; matches: string }
  | { kind: 'price_rise'; at: string; supplierId: string; branchId: string; productKey: string; unit: string; from: string; to: string; changePct: string }
  | { kind: 'branch_gap'; productKey: string; unit: string; lowBranchId: string; lowPrice: string; highBranchId: string; highPrice: string; gap: string };

/** Checks that repeat an earlier check of the same supplier: a near-identical number, or another number with the same total and date. */
export function laterDuplicates(checks: DashboardCheck[]) {
  const found = new Map<string, DashboardCheck>();
  const ordered = [...checks].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  ordered.forEach((check, i) => {
    const total = check.snapshot?.invoiceTotal;
    const earlier = ordered.slice(0, i).find((other) => other.supplierId.toLowerCase() === check.supplierId.toLowerCase() && (
      (check.invoiceNumber && other.invoiceNumber && looseInvoiceNumber(check.invoiceNumber) === looseInvoiceNumber(other.invoiceNumber)) ||
      (total && Number(total) > 0 && check.invoiceDate && other.invoiceDate === check.invoiceDate && other.snapshot?.invoiceTotal === total)));
    if (earlier) found.set(check.id, earlier);
  });
  return found;
}

export function buildDashboard(all: DashboardCheck[], prices: PriceObservation[], query: { month?: string; branch?: string }, now = new Date()) {
  const branches = [...new Map(all.map((c) => [c.branchId.toLowerCase(), c.branchId])).values()].sort();
  const branchKey = query.branch?.trim().toLowerCase() || null;
  const checks = branchKey ? all.filter((c) => c.branchId.toLowerCase() === branchKey) : all;
  const months = [...new Set(all.map((c) => monthOf(c.createdAt)))].sort().reverse();
  const month = query.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(query.month) ? query.month : months[0] ?? monthOf(now.toISOString());
  const inMonth = checks.filter((c) => monthOf(c.createdAt) === month);
  const duplicates = laterDuplicates(all);

  // What is still to query: a part a credit note settled is left out, and a likely duplicate counts
  // once, as the whole invoice, not again through its lines.
  const single = inMonth.filter((c) => !duplicates.has(c.id));
  const findingSum = (type: string) =>
    sum(single.flatMap((c) => (c.snapshot?.findings ?? []).filter((f) => f.type === type).map((f) => positive(f.remainingAmount ?? f.amount))));
  const comparisons = compareBranches(prices);
  const savings = branchKey
    ? sum(comparisons.flatMap((c) => c.branches.filter((b) => b.branchId.toLowerCase() === branchKey).map((b) => d(b.estimatedSaving))))
    : sum(comparisons.map((c) => d(c.estimatedSaving)));

  const breakdown = [
    { kind: 'quantity', amount: money(findingSum('QUANTITY_OVERBILLING')) },
    { kind: 'price', amount: money(findingSum('PRICE_MISMATCH')) },
    { kind: 'not_ordered', amount: money(findingSum('UNAUTHORIZED_ITEM')) },
    { kind: 'duplicate', amount: money(sum(inMonth.filter((c) => duplicates.has(c.id)).map((c) => positive(c.snapshot?.invoiceTotal)))) },
  ];
  const kpis = {
    invoiced: money(sum(inMonth.map((c) => positive(c.snapshot?.invoiceTotal)))),
    detected: money(sum(breakdown.map((b) => d(b.amount)))),
    prevented: money(sum(inMonth.map((c) => c.status === 'approved' ? positive(c.snapshot?.creditTotal) : c.status === 'on_hold' ? positive(c.snapshot?.netDifference) : d(0)))),
    potentialSavings: money(savings),
    invoicesChecked: inMonth.length,
    waiting: inMonth.filter((c) => WAITING.has(c.status)).length,
  };

  const trend = [-5, -4, -3, -2, -1, 0].map((by) => {
    const m = shiftMonth(month, by);
    const list = checks.filter((c) => monthOf(c.createdAt) === m);
    return { month: m, invoiced: money(sum(list.map((c) => positive(c.snapshot?.invoiceTotal)))), checks: list.length };
  });

  const alerts: Alert[] = [];
  for (const c of checks) {
    const net = positive(c.snapshot?.netDifference);
    const earlier = duplicates.get(c.id);
    if (earlier && c.status !== 'approved') {
      alerts.push({ kind: 'duplicate', reconciliationId: c.id, at: c.createdAt, supplierId: c.supplierId, branchId: c.branchId, invoiceNumber: c.invoiceNumber,
        amount: money(positive(c.snapshot?.invoiceTotal)), matches: earlier.invoiceNumber ?? 'an earlier invoice' });
    } else if (net.gt(0) && WAITING.has(c.status)) {
      alerts.push({ kind: 'overcharge', reconciliationId: c.id, at: c.createdAt, supplierId: c.supplierId, branchId: c.branchId, invoiceNumber: c.invoiceNumber, amount: money(net) });
    }
  }
  // The latest approved price of each product, branch and supplier against the one before it.
  const series = new Map<string, PriceObservation[]>();
  for (const o of prices) {
    if (branchKey && o.branchId.toLowerCase() !== branchKey) continue;
    const key = JSON.stringify([o.branchId.toLowerCase(), o.supplierId.toLowerCase(), o.productKey, o.unit.toUpperCase()]);
    series.set(key, [...(series.get(key) ?? []), o]);
  }
  for (const list of series.values()) {
    const sorted = [...list].sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));
    const [prev, last] = sorted.slice(-2);
    if (!last || !prev || !d(last.unitPrice).gt(prev.unitPrice)) continue;
    alerts.push({ kind: 'price_rise', at: last.purchaseDate, supplierId: last.supplierId, branchId: last.branchId, productKey: last.productKey, unit: last.unit,
      from: money(prev.unitPrice), to: money(last.unitPrice), changePct: d(last.unitPrice).minus(prev.unitPrice).div(prev.unitPrice).mul(100).toDecimalPlaces(1).toFixed(1) });
  }
  for (const c of comparisons) {
    if (Number(c.spreadPct) <= 0) continue;
    const high = c.branches[c.branches.length - 1];
    if (branchKey && !c.branches.some((b) => b.branchId.toLowerCase() === branchKey)) continue;
    alerts.push({ kind: 'branch_gap', productKey: c.productKey, unit: c.unit, lowBranchId: c.lowestBranchId, lowPrice: c.lowestPrice,
      highBranchId: high.branchId, highPrice: high.latestPrice, gap: money(d(high.latestPrice).minus(c.lowestPrice)) });
  }
  const order = { duplicate: 0, overcharge: 1, price_rise: 2, branch_gap: 3 };
  alerts.sort((a, b) => order[a.kind] - order[b.kind] || ('at' in b && 'at' in a ? b.at.localeCompare(a.at) : 0));

  return { month, months: months.length ? months : [month], branch: query.branch?.trim() || null, branches, kpis, trend, breakdown, alerts: alerts.slice(0, 6) };
}

/** One month's checks for the report: a row each, totals, and the same totals by branch and by supplier. */
export function buildReport(all: DashboardCheck[], query: { month?: string; branch?: string }, now = new Date()) {
  const branchKey = query.branch?.trim().toLowerCase() || null;
  const months = [...new Set(all.map((c) => monthOf(c.createdAt)))].sort().reverse();
  const month = query.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(query.month) ? query.month : months[0] ?? monthOf(now.toISOString());
  const branches = [...new Map(all.map((c) => [c.branchId.toLowerCase(), c.branchId])).values()].sort();
  const checks = all.filter((c) => monthOf(c.createdAt) === month && (!branchKey || c.branchId.toLowerCase() === branchKey))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const rows = checks.map((c) => ({
    reconciliationId: c.id, checkedAt: c.createdAt, branchId: c.branchId, supplierId: c.supplierId, invoiceNumber: c.invoiceNumber,
    status: c.status, invoiced: money(positive(c.snapshot?.invoiceTotal)), toQuery: money(positive(c.snapshot?.netDifference)),
    credited: money(positive(c.snapshot?.creditTotal)),
  }));
  const totals = (list: typeof rows) => ({
    checks: list.length,
    approved: list.filter((r) => r.status === 'approved').length,
    onHold: list.filter((r) => r.status === 'on_hold').length,
    invoiced: money(sum(list.map((r) => d(r.invoiced)))),
    toQuery: money(sum(list.map((r) => d(r.toQuery)))),
    credited: money(sum(list.filter((r) => r.status === 'approved').map((r) => d(r.credited)))),
    heldBack: money(sum(list.filter((r) => r.status === 'on_hold').map((r) => d(r.toQuery)))),
  });
  const group = (key: 'branchId' | 'supplierId') => [...new Map(rows.map((r) => [r[key].toLowerCase(), r[key]])).values()].sort()
    .map((name) => ({ name, ...totals(rows.filter((r) => r[key].toLowerCase() === name.toLowerCase())) }));
  return { month, months: months.length ? months : [month], branch: query.branch?.trim() || null, branches, totals: totals(rows), byBranch: group('branchId'), bySupplier: group('supplierId'), rows };
}
