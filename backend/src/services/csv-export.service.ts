import type { InvestigatedFinding } from '../agents/audit.investigation.js';
import type { ReconciliationSnapshot } from '../../../shared/types/reconciliation.js';

/**
 * CSV export of the current audit snapshot + finance decisions.
 * Contract §5: fields escaped, user text columns quoted as text.
 */

function csvCell(value: string | number | null | undefined): string {
  const s = value == null ? '' : String(value);
  // Guard against CSV injection (=, +, -, @ leading) by prefixing a quote
  // so spreadsheet apps treat it as text (blueprint §16).
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export function snapshotToCsv(
  reconciliationId: string,
  snapshot: ReconciliationSnapshot,
  findings: InvestigatedFinding[],
  review?: { decision: string; reviewedBy: string; decidedAt: string; note?: string } | null,
): string {
  const rows: string[][] = [];
  rows.push(['Reconciliation', reconciliationId]);
  rows.push(['Rule', 'three-way-matching']);
  rows.push(['Payable (MYR)', snapshot.payableAmount]);
  rows.push(['Invoice Total (MYR)', snapshot.invoiceTotal]);
  if (snapshot.creditTotal !== undefined) rows.push(['Credit Notes (MYR)', snapshot.creditTotal]);
  rows.push(['Net Difference (MYR)', snapshot.netDifference]);
  rows.push(['Quantity Difference (MYR)', snapshot.quantityDifferenceTotal]);
  rows.push(['Price Difference (MYR)', snapshot.priceDifferenceTotal]);
  rows.push(['Comparable Lines', String(snapshot.comparableLineCount)]);
  rows.push([]);

  const credited = findings.some((f) => f.creditedAmount !== undefined);
  rows.push([
    'Finding Type', 'Product', 'Quantity Delta', 'PO Unit Price', 'Invoice Unit Price',
    'Amount (MYR)', 'Status', 'Description', 'Recommendation', 'Investigation',
    ...(credited ? ['Credited (MYR)', 'Left to Query (MYR)'] : []),
  ]);
  for (const f of findings) {
    rows.push([
      f.type,
      f.productKey,
      f.quantityDelta ?? '',
      f.poUnitPrice ?? '',
      f.invoiceUnitPrice ?? '',
      f.amount,
      f.status,
      f.description,
      f.recommendation,
      f.investigation.map((s) => `${s.tool}: ${s.result}`).join(' | '),
      ...(credited ? [f.creditedAmount ?? '0.00', f.remainingAmount ?? f.amount] : []),
    ]);
  }
  rows.push([]);

  if (review) {
    rows.push(['Finance Decision', review.decision]);
    rows.push(['Reviewed By', review.reviewedBy]);
    rows.push(['Decided At', review.decidedAt]);
    if (review.note) rows.push(['Note', review.note]);
  }

  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
