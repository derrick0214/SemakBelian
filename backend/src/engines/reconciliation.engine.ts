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
 * Match lines across the three documents by productKey. V1 matching is exact
 * key equality; semantic/AI matching happens upstream before the engine runs.
 */
export function matchLines(input: ReconciliationInput): MatchedLinePair[] {
  const map = new Map<string, MatchedLinePair>();
  const roles: Array<[DocumentRole, DocumentLine[]]> = [
    ['po', input.poLines],
    ['do', input.doLines],
    ['invoice', input.invoiceLines],
  ];
  for (const [role, lines] of roles) {
    for (const line of lines) {
      const key = line.productId ?? line.supplierSku ?? line.rawName.trim();
      const pair = map.get(key) ?? { productKey: key };
      if (pair[role]) {
        (pair.duplicateLines ??= []).push({ role, line });
      } else {
        pair[role] = line;
      }
      map.set(key, pair);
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

export function reconcile(input: ReconciliationInput, conversions?: Record<string, ConfirmedConversion>): ReconciliationSnapshot {
  const pairs = matchLines(input);

  let payable = d(0);
  let invoiceTotal = d(0);
  let quantityDiffTotal = d(0);
  let priceDiffTotal = d(0);
  const findings: Finding[] = [];
  const unmatched: ReconciliationSnapshot['unmatchedLines'] = [];
  let comparableCount = 0;

  for (const pair of pairs) {
    let poQty = parsePositive(pair.po?.quantity ?? null);
    let doQty = parsePositive(pair.do?.quantity ?? null);
    let invQty = parsePositive(pair.invoice?.quantity ?? null);
    const poPrice = parsePositive(pair.po?.unitPrice ?? null);
    let invPrice = parsePositive(pair.invoice?.unitPrice ?? null);
    const invNet = parsePositive(pair.invoice?.netAmount ?? null);
    const role = (r: DocumentRole) => {
      const line = pair[r];
      return line
        ? [{ role: r, lineNumber: line.lineNumber, sourcePage: (line as any).sourcePage ?? null, sourceText: (line as any).sourceText ?? null }]
        : [];
    };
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
      continue;
    }

    // Invoice line not present on PO => unauthorized item.
    if (pair.invoice && !pair.po && !pair.do) {
      unmatched.push({ role: 'invoice', lineNumber: pair.invoice.lineNumber, reason: 'No matching PO or DO line' });
      push({
        type: 'UNAUTHORIZED_ITEM',
        productKey: pair.productKey,
        amount: money(invoiceAmount),
        description: `Invoice line "${pair.invoice.rawName}" has no matching PO or DO line`,
        evidence: role('invoice'),
      });
      continue;
    }

    // Missing delivery evidence: invoice line without any DO line.
    if (pair.invoice && !pair.do) {
      push({
        type: 'MISSING_DELIVERY_EVIDENCE',
        productKey: pair.productKey,
        amount: '0.00',
        description: `Invoiced item "${pair.productKey}" has no delivery record; cannot verify receipt`,
        evidence: [...role('po'), ...role('invoice')],
      });
      continue;
    }

    // Comparable line requires invoice qty + price; PO for price comparison.
    if (!(pair.invoice && invQty && invPrice)) {
      const line = pair.invoice ?? pair.po ?? pair.do;
      if (line) unmatched.push({ role: pair.invoice ? 'invoice' : pair.po ? 'po' : 'do', lineNumber: line.lineNumber, reason: 'Missing invoice quantity or price' });
      continue;
    }

    // All three quantities present => fully comparable line.
    if (poQty && doQty) {
      if (!poPrice || !pair.po?.unit || !pair.do?.unit || !pair.invoice.unit) {
        unmatched.push({ role: 'invoice', lineNumber: pair.invoice.lineNumber, reason: 'Missing agreed PO price or unit of measure' });
        continue;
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
        continue;
      }
      // Unit guard (contract Â§4.2): only convert via confirmed conversions.
      const units = new Set(
        [pair.po?.unit, pair.do?.unit, pair.invoice?.unit]
          .filter((u): u is string => !!u)
          .map((u) => u.toUpperCase()),
      );
      if (units.size > 1) {
        const conversion = conversions?.[pair.productKey];
        const fromUnit = pair.po?.unit?.toUpperCase();
        const toUnit = [...units].find((u) => u !== fromUnit);
        const usable = units.size === 2 && conversion && fromUnit === conversion.fromUnit && toUnit === conversion.toUnit;
        if (!usable) {
          push({
            type: 'UNIT_MISMATCH',
            productKey: pair.productKey,
            amount: '0.00',
            description: `Units differ across documents (${[...units].join(' vs ')}) for "${pair.productKey}". Confirm the packaging conversion (e.g. 1 CTN = 12 BTL) before matching.`,
            evidence: [...role('po'), ...role('do'), ...role('invoice')],
          });
          unmatched.push({ role: 'invoice', lineNumber: pair.invoice!.lineNumber, reason: 'Unit mismatch across documents needs confirmed conversion' });
          continue;
        }
        // Confirmed conversion: normalize DO/invoice quantities and prices into
        // the PO unit (contract §4.2 — same ratio for quantity and price, so
        // line totals are preserved). 1 PO-unit = factor target-units:
        // target qty ÷factor, target unit price ×factor.
        const factor = d(conversion.numerator).div(d(conversion.denominator));
        if (pair.do?.unit?.toUpperCase() === conversion.toUnit) {
          doQty = doQty.div(factor);
        }
        if (pair.invoice?.unit?.toUpperCase() === conversion.toUnit) {
          if (invQty) invQty = invQty.div(factor);
          if (invPrice) invPrice = invPrice.mul(factor);
        }
      }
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
          description: `Invoiced ${qty(invQty)} exceeds verified billable quantity ${qty(billableQty)} (PO ${qty(poQty)}, DO ${qty(doQty)}) by ${qty(quantityExcess)}`,
          evidence: [...role('po'), ...role('do'), ...role('invoice')],
        });
      }

      if (poPrice) {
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
      }
      continue;
    }

    // PO present, DO missing or unsigned for this item: cannot verify receipt.
    if (poQty && !doQty) {
      push({
        type: 'MISSING_DELIVERY_EVIDENCE',
        productKey: pair.productKey,
        amount: '0.00',
        description: `PO authorizes ${qty(poQty)} but no signed delivery record exists for "${pair.productKey}"`,
        evidence: [...role('po'), ...role('invoice')],
      });
      continue;
    }

    // DO present but PO missing: no authorized price to compare.
    if (doQty) {
      unmatched.push({ role: 'po', lineNumber: pair.po?.lineNumber ?? 0, reason: 'No PO line to authorize this invoice item' });
    }
  }

  const netDiff = invoiceTotal.minus(payable);
  return {
    payableAmount: money(payable),
    invoiceTotal: money(invoiceTotal),
    netDifference: money(netDiff),
    quantityDifferenceTotal: money(quantityDiffTotal),
    priceDifferenceTotal: money(priceDiffTotal),
    findings,
    comparableLineCount: comparableCount,
    unmatchedLines: unmatched,
  };
}

