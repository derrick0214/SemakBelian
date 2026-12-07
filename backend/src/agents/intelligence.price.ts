import { d } from '../engines/decimal.js';
import type { DocumentLine } from '../../../shared/types/reconciliation.js';

/**
 * Intelligence Agent price analysis (blueprint §7, contract §4.5).
 * Deterministic calculations; only finance-APPROVED, comparable observations
 * enter the price history. Baseline = most recent earlier approved price with
 * the same comparability key (org, branch, supplier, product spec, unit,
 * currency, pricing basis). No comparable baseline → explicit status.
 */

export const PRICE_RULE_VERSION = '1.0.0';

export interface PriceObservation {
  observationId: string;
  branchId: string;
  supplierId: string;
  productKey: string;
  unit: string;
  currency: string;
  pricingBasis: string;
  quantity: string;
  unitPrice: string;
  purchaseDate: string;
  sourceLineId: string;
  /** Demo data is kept separate from customer data (contract §4.5). */
  isDemo: boolean;
}

export interface PriceComparison {
  status: 'ok' | 'no_baseline';
  productKey: string;
  supplierId: string;
  baselinePrice: string | null;
  baselineDate: string | null;
  latestPrice: string | null;
  priceChangePct: string | null;
  /** Estimated cost impact if monthly volume stays constant (contract §7.3). */
  monthlyCostImpact?: string;
  annualCostImpact?: string;
  reason?: string;
}

/** Comparability key: everything that must match for a fair price comparison. */
function comparabilityKey(o: PriceObservation): string {
  return JSON.stringify([o.isDemo, o.branchId, o.supplierId, o.productKey, o.unit, o.currency, o.pricingBasis]);
}

/**
 * Find baseline: most recent EARLIER approved observation with same key and
 * price > 0. Later-dated observations of the same transaction are excluded.
 */
export function findBaseline(
  latest: PriceObservation,
  history: PriceObservation[],
): PriceObservation | null {
  const key = comparabilityKey(latest);
  const candidates = history
    .filter((o) => comparabilityKey(o) === key && o.purchaseDate < latest.purchaseDate)
    .filter((o) => d(o.unitPrice).gt(0))
    .sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate) || b.observationId.localeCompare(a.observationId));
  return candidates[0] ?? null;
}

export function comparePrices(
  latest: PriceObservation,
  history: PriceObservation[],
  monthlyVolume?: string,
): PriceComparison {
  const baseline = findBaseline(latest, history);
  if (!baseline) {
    return {
      status: 'no_baseline',
      productKey: latest.productKey,
      supplierId: latest.supplierId,
      baselinePrice: null,
      baselineDate: null,
      latestPrice: latest.unitPrice,
      priceChangePct: null,
      reason: 'No earlier approved price with the same comparability key (branch, supplier, product, unit, currency, pricing basis).',
    };
  }
  const change = d(latest.unitPrice).minus(baseline.unitPrice).div(baseline.unitPrice).mul(100).toDecimalPlaces(2);
  const cmp: PriceComparison = {
    status: 'ok',
    productKey: latest.productKey,
    supplierId: latest.supplierId,
    baselinePrice: baseline.unitPrice,
    baselineDate: baseline.purchaseDate,
    latestPrice: latest.unitPrice,
    priceChangePct: change.toFixed(2),
  };
  if (monthlyVolume && d(monthlyVolume).gt(0)) {
    const impact = d(latest.unitPrice).minus(baseline.unitPrice).mul(d(monthlyVolume));
    cmp.monthlyCostImpact = impact.toDecimalPlaces(2).toFixed(2);
    cmp.annualCostImpact = impact.mul(12).toDecimalPlaces(2).toFixed(2);
  }
  return cmp;
}

/**
 * Extract a price observation from an approved invoice line. The line must be
 * comparable: known unit, positive unit price. Lines with disputed prices or
 * unknown units are rejected upstream (finance decisions gate this).
 */
export function observationFromLine(
  line: DocumentLine,
  meta: {
    observationId: string;
    sourceLineId: string;
    branchId: string;
    supplierId: string;
    purchaseDate: string;
    isDemo?: boolean;
  },
): PriceObservation | null {
  if (!line.unit || !line.unitPrice || !line.quantity) return null;
  const price = d(line.unitPrice);
  if (!price.isFinite() || price.lte(0)) return null;
  return {
    observationId: meta.observationId,
    sourceLineId: meta.sourceLineId,
    branchId: meta.branchId,
    supplierId: meta.supplierId,
    productKey: line.productId ?? line.rawName,
    unit: line.unit.toUpperCase(),
    currency: 'MYR',
    pricingBasis: 'standard',
    quantity: line.quantity,
    unitPrice: price.toFixed(2),
    purchaseDate: meta.purchaseDate,
    isDemo: meta.isDemo ?? true,
  };
}
