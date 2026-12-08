import { Decimal } from 'decimal.js';
import { d, money, qty } from './decimal.js';
import type {
  DocumentLine,
  DocumentRole,
  Finding,
  MatchedLinePair,
  ReconciliationInput,
  ReconciliationSnapshot,
} from '../../../shared/types/reconciliation.js';

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

/**
 * Deterministic three-way matching engine (implementation-contract.md Â§4.3).
 * Pure functions, no AI involvement. Same input + same rule version must
 * always produce the same snapshot.
 *
 * Per comparable line (contract Â§4.3 gold sample: PO 20Ã—RM40, DO 18, INV 20Ã—RM45):
 *   billableQty   = min(poQty, doQty, invoiceQty)
 *   payableAmount = billableQty * poUnitPrice            â†’ RM720 reference
 *   quantityOvercharge = (invoiceQty - billableQty) * invoiceUnitPrice   â†’ RM90
 *   priceOvercharge    = billableQty * (invoiceUnitPrice - poUnitPrice)  â†’ RM90 (signed)
 * Quantity and price findings are kept separate; a low unit price never
 * cancels an unauthorized quantity charge (contract sample: "å•ä»·åè€Œé™ä½Žï¼Œ
 * æ•°é‡å¼‚å¸¸ä»æ˜¾ç¤º"). priceDifferenceTotal is signed â€” a discount shows as a
 * negative/saving, but the quantity finding still stands.
 */

export const RULE_VERSION = '1.0.0';

function parsePositive(value: string | null | undefined): Decimal | null {
  if (value == null || value === '') return null;
  try {
    const n = d(value);
    if (!n.isFinite() || n.isNegative()) return null;
    return n;
  } catch {
    return null;
  }
}

/**
 * Match lines across the documents by productKey. V1 matching is exact key equality;
 * semantic/AI matching happens upstream before the engine runs. Lines of the second and third
 * delivery orders, return notes and credit notes are gathered per product.
 */
export function matchLines(input: ReconciliationInput): MatchedLinePair[] {
  const map = new Map<string, MatchedLinePair>();
  const roles: Array<[DocumentRole, DocumentLine[]]> = [
    ['po', input.poLines],
    ['do', input.doLines],
    ['invoice', input.invoiceLines],
    ['do2', input.do2Lines ?? []],
    ['do3', input.do3Lines ?? []],
    ['return', input.returnLines ?? []],
    ['credit', input.creditLines ?? []],
  ];
  for (const [role, lines] of roles) {
    const seen = new Set<string>();
    for (const line of lines) {
      const key = line.productId ?? line.supplierSku ?? line.rawName.trim();
      const pair = map.get(key) ?? { productKey: key };
      map.set(key, pair);
      if (role === 'po' || role === 'do' || role === 'invoice') {
        if (pair[role]) (pair.duplicateLines ??= []).push({ role, line });
        else pair[role] = line;
        continue;
      }
      // Credit lines for one product add up; a repeated product on one DO or return note needs a person.
      if (role !== 'credit' && seen.has(key)) {
        (pair.duplicateLines ??= []).push({ role, line });
        continue;
      }
      seen.add(key);
      if (role === 'credit') (pair.credits ??= []).push(line);
      else if (role === 'return') (pair.returns ??= []).push(line);
      else (pair.extraDeliveries ??= []).push({ role, line });
    }
  }
  return [...map.values()];
}

export interface ConfirmedConversion {
  fromUnit: string;
  toUnit: string;
  /** 1 fromUnit = numerator / denominator toUnit (denominator > 0). */
  numerator: string;
  denominator: string;
}

/** Findings a credit note can settle. Unit, receipt and arithmetic problems need a person whatever is credited. */
const CREDITABLE = new Set(['QUANTITY_OVERBILLING', 'PRICE_MISMATCH', 'UNAUTHORIZED_ITEM']);

export function reconcile(input: ReconciliationInput, conversions?: Record<string, ConfirmedConversion>): ReconciliationSnapshot {
  const pairs = matchLines(input);

  let payable = d(0);
  let invoiceTotal = d(0);
  let creditTotal = d(0);
  let quantityDiffTotal = d(0);
  let priceDiffTotal = d(0);
  const findings: Finding[] = [];
  const unmatched: ReconciliationSnapshot['unmatchedLines'] = [];
  let comparableCount = 0;
  const evidenceOf = (r: DocumentRole, line: DocumentLine) =>
    ({ role: r, lineNumber: line.lineNumber, sourcePage: (line as any).sourcePage ?? null, sourceText: (line as any).sourceText ?? null });

  for (const pair of pairs) {
    const deliveries: Array<{ role: DocumentRole; line: DocumentLine }> = [...(pair.do ? [{ role: 'do' as const, line: pair.do }] : []), ...(pair.extraDeliveries ?? [])];
    const returns = pair.returns ?? [];
    const credits = pair.credits ?? [];

    // Credit note lines: each needs an amount, and an invoiced product to apply to.
    let creditAmount = d(0);
    for (const line of credits) {
      const q = parsePositive(line.quantity);
      const p = parsePositive(line.unitPrice);
      const amount = parsePositive(line.netAmount) ?? (q && p ? q.mul(p) : null);
      if (!amount) {
        unmatched.push({ role: 'credit', lineNumber: line.lineNumber, reason: 'Credit note line needs an amount' });
        continue;
      }
      creditAmount = creditAmount.add(money(amount));
    }
    creditTotal = creditTotal.add(creditAmount);
    if (credits.length && !pair.invoice) {
      for (const line of credits) unmatched.push({ role: 'credit', lineNumber: line.lineNumber, reason: 'Credit note line does not match an invoiced product' });
    }

    const first = findings.length;
    evaluate(pair, deliveries, returns);

    // Apply the credit to this product's overcharges, quantity first, then price.
    if (credits.length && pair.invoice) {
      let left = creditAmount;
      for (const finding of findings.slice(first)) {
        const amount = d(finding.amount);
        if (!CREDITABLE.has(finding.type) || amount.lte(0)) continue;
        const used = Decimal.min(left, amount);
        left = left.minus(used);
        finding.creditedAmount = money(used);
        finding.remainingAmount = money(amount.minus(used));
        finding.evidence.push(...credits.map((line) => evidenceOf('credit', line)));
      }
    }
  }

  function evaluate(pair: MatchedLinePair, deliveries: Array<{ role: DocumentRole; line: DocumentLine }>, returns: DocumentLine[]) {
    const poQty = parsePositive(pair.po?.quantity ?? null);
    let invQty = parsePositive(pair.invoice?.quantity ?? null);
    const poPrice = parsePositive(pair.po?.unitPrice ?? null);
    let invPrice = parsePositive(pair.invoice?.unitPrice ?? null);
    const invNet = parsePositive(pair.invoice?.netAmount ?? null);
    const role = (r: 'po' | 'invoice') => (pair[r] ? [evidenceOf(r, pair[r]!)] : []);
    // Every delivery and return line for this product, as evidence of what was received.
    const received = () => [...deliveries.map((x) => evidenceOf(x.role, x.line)), ...returns.map((line) => evidenceOf('return', line))];
    const push = (f: Omit<Finding, 'status'>) => findings.push({ ...f, status: 'open' });
    const invoiceAmount = invNet ?? (invQty && invPrice ? invQty.mul(invPrice) : d(0));
    if (pair.invoice) invoiceTotal = invoiceTotal.add(money(invoiceAmount));

    if (pair.duplicateLines?.length) {
      for (const duplicate of pair.duplicateLines) {
        if (duplicate.role === 'invoice') {
          const line = duplicate.line;
          const amount = parsePositive(line.netAmount) ??
            (parsePositive(line.quantity) ?? d(0)).mul(parsePositive(line.unitPrice) ?? d(0));
          invoiceTotal = invoiceTotal.add(money(amount));
        }
        unmatched.push({ role: duplicate.role, lineNumber: duplicate.line.lineNumber, reason: 'Repeated product on the same document requires manual matching' });
      }
      return;
    }

    if (returns.length && !deliveries.length) {
      for (const line of returns) unmatched.push({ role: 'return', lineNumber: line.lineNumber, reason: 'Return note line has no delivery to subtract from' });
    }

    // Invoice line not present on PO => unauthorized item.
    if (pair.invoice && !pair.po && !deliveries.length) {
      unmatched.push({ role: 'invoice', lineNumber: pair.invoice.lineNumber, reason: 'No matching PO or DO line' });
      push({
        type: 'UNAUTHORIZED_ITEM',
        productKey: pair.productKey,
        amount: money(invoiceAmount),
        description: `Invoice line "${pair.invoice.rawName}" has no matching PO or DO line`,
        evidence: role('invoice'),
      });
      return;
    }

    // Missing delivery evidence: invoice line without any DO line.
    if (pair.invoice && !deliveries.length) {
      push({
        type: 'MISSING_DELIVERY_EVIDENCE',
        productKey: pair.productKey,
        amount: '0.00',
        description: `Invoiced item "${pair.productKey}" has no delivery record; cannot verify receipt`,
        evidence: [...role('po'), ...role('invoice')],
      });
      return;
    }

    // Comparable line requires invoice qty + price; PO for price comparison.
    if (!(pair.invoice && invQty && invPrice)) {
      const line = pair.invoice ?? pair.po ?? deliveries[0]?.line;
      if (line) unmatched.push({ role: pair.invoice ? 'invoice' : pair.po ? 'po' : deliveries[0].role, lineNumber: line.lineNumber, reason: 'Missing invoice quantity or price' });
      return;
    }

    const deliveredQtys = deliveries.map((x) => parsePositive(x.line.quantity));
    const returnedQtys = returns.map((line) => parsePositive(line.quantity));
    const allReceived = !deliveredQtys.some((q) => q === null);

    // All quantities present => fully comparable line.
    if (poQty && allReceived) {
      const receiptLines = [...deliveries.map((x) => x.line), ...returns];
      if (!poPrice || !pair.po?.unit || !pair.invoice.unit || receiptLines.some((line) => !line.unit) || returnedQtys.some((q) => q === null)) {
        unmatched.push({ role: 'invoice', lineNumber: pair.invoice.lineNumber, reason: 'Missing agreed PO price or unit of measure' });
        return;
      }
      const calculatedInvoice = d(money(invQty.mul(invPrice)));
      if ((pair.invoice.netAmount !== null && invNet === null) || (invNet && !calculatedInvoice.eq(money(invNet)))) {
        push({
          type: 'CALCULATION_MISMATCH',
          productKey: pair.productKey,
          amount: invNet ? money(invNet.minus(calculatedInvoice)) : '0.00',
          description: 'Invoice line amount differs from quantity times price. Verify tax, discount, and charge basis.',
          evidence: role('invoice'),
        });
        return;
      }
      // Unit guard (contract §4.2): only convert via confirmed conversions.
      const units = new Set([pair.po.unit, pair.invoice.unit, ...receiptLines.map((line) => line.unit!)].map((u) => u.toUpperCase()));
      let factor: Decimal | null = null;
      let toUnit: string | null = null;
      if (units.size > 1) {
        const conversion = conversions?.[pair.productKey];
        const fromUnit = pair.po.unit.toUpperCase();
        const other = [...units].find((u) => u !== fromUnit);
        const usable = units.size === 2 && conversion && fromUnit === conversion.fromUnit && other === conversion.toUnit;
        if (!usable) {
          push({
            type: 'UNIT_MISMATCH',
            productKey: pair.productKey,
            amount: '0.00',
            description: `Units differ across documents (${[...units].join(' vs ')}) for "${pair.productKey}". Confirm the packaging conversion (e.g. 1 CTN = 12 BTL) before matching.`,
            evidence: [...role('po'), ...received(), ...role('invoice')],
          });
          unmatched.push({ role: 'invoice', lineNumber: pair.invoice!.lineNumber, reason: 'Unit mismatch across documents needs confirmed conversion' });
          return;
        }
        // Confirmed conversion: normalize DO/return/invoice quantities and prices into the PO unit
        // (contract §4.2 — same ratio for quantity and price, so line totals are preserved).
        // 1 PO-unit = factor target-units: target qty ÷factor, target unit price ×factor.
        factor = d(conversion.numerator).div(d(conversion.denominator));
        toUnit = conversion.toUnit;
        if (pair.invoice.unit.toUpperCase() === toUnit) {
          invQty = invQty.div(factor);
          invPrice = invPrice.mul(factor);
        }
      }
      const inPoUnit = (q: Decimal, unit: string) => (factor && unit.toUpperCase() === toUnit ? q.div(factor) : q);
      const delivered = deliveries.reduce((sum, x, i) => sum.add(inPoUnit(deliveredQtys[i]!, x.line.unit!)), d(0));
      const returned = returns.reduce((sum, line, i) => sum.add(inPoUnit(returnedQtys[i]!, line.unit!)), d(0));
      if (returned.gt(delivered)) {
        for (const line of returns) unmatched.push({ role: 'return', lineNumber: line.lineNumber, reason: 'More returned than delivered' });
        return;
      }
      const doQty = delivered.minus(returned);
      const receivedText = deliveries.length === 1 && !returns.length
        ? `DO ${qty(doQty)}`
        : `DO ${deliveries.map((_, i) => qty(inPoUnit(deliveredQtys[i]!, deliveries[i].line.unit!))).join(' + ')}${returns.length ? `, ${qty(returned)} returned` : ''}, so ${qty(doQty)} received`;

      comparableCount += 1;
      const billableQty = Decimal.min(poQty, doQty, invQty);
      const linePayable = d(money(billableQty.mul(poPrice)));
      payable = payable.add(linePayable);

      const quantityExcess = invQty.minus(billableQty);
      const quantityAmount = d(money(quantityExcess.mul(invPrice)));
      if (quantityExcess.gt(0)) {
        quantityDiffTotal = quantityDiffTotal.add(quantityAmount);
        push({
          type: 'QUANTITY_OVERBILLING',
          productKey: pair.productKey,
          quantityDelta: qty(quantityExcess),
          invoiceUnitPrice: money(invPrice),
          amount: money(quantityAmount),
          description: `Invoiced ${qty(invQty)} exceeds verified billable quantity ${qty(billableQty)} (PO ${qty(poQty)}, ${receivedText}) by ${qty(quantityExcess)}`,
          evidence: [...role('po'), ...received(), ...role('invoice')],
        });
      }

      const priceDelta = invPrice.minus(poPrice);
      if (!priceDelta.eq(0)) {
        const amount = calculatedInvoice.minus(linePayable).minus(quantityAmount);
        priceDiffTotal = priceDiffTotal.add(amount);
        push({
          type: 'PRICE_MISMATCH',
          productKey: pair.productKey,
          poUnitPrice: money(poPrice),
          invoiceUnitPrice: money(invPrice),
          amount: money(amount),
          description: `Invoiced unit price ${money(invPrice)} differs from PO price ${money(poPrice)} on ${qty(billableQty)} billable units`,
          evidence: [...role('po'), ...role('invoice')],
        });
      }
      return;
    }

    // PO present, DO missing or unsigned for this item: cannot verify receipt.
    if (poQty && !allReceived) {
      push({
        type: 'MISSING_DELIVERY_EVIDENCE',
        productKey: pair.productKey,
        amount: '0.00',
        description: `PO authorizes ${qty(poQty)} but no signed delivery record exists for "${pair.productKey}"`,
        evidence: [...role('po'), ...role('invoice')],
      });
      return;
    }

    // DO present but PO missing: no authorized price to compare.
    if (deliveries.length) {
      unmatched.push({ role: 'po', lineNumber: pair.po?.lineNumber ?? 0, reason: 'No PO line to authorize this invoice item' });
    }
  }

  const netDiff = invoiceTotal.minus(creditTotal).minus(payable);
  const hasCredit = (input.creditLines?.length ?? 0) > 0;
  return {
    payableAmount: money(payable),
    invoiceTotal: money(invoiceTotal),
    ...(hasCredit ? { creditTotal: money(creditTotal) } : {}),
    netDifference: money(netDiff),
    quantityDifferenceTotal: money(quantityDiffTotal),
    priceDifferenceTotal: money(priceDiffTotal),
    findings,
    comparableLineCount: comparableCount,
    unmatchedLines: unmatched,
  };
}
