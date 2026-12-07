import { d } from '../engines/decimal.js';
import { comparePrices, type PriceComparison, type PriceObservation } from './intelligence.price.js';
import { allowedNumbers, figuresIn, foreignCurrency, unsupportedFigures } from '../services/ai-guard.service.js';
import { LANGUAGES, type Language } from './audit.narrative.js';

/**
 * Intelligence Agent purchasing insights (blueprint §7). The price facts are computed here
 * from finance-approved observations only; a language model then writes a short analysis and
 * negotiation points from those facts. The facts are returned alongside, so every figure the
 * reader sees can be traced to approved invoices. Figures not in the facts reject the text.
 */

export interface PriceFact {
  supplierId: string;
  productKey: string;
  unit: string;
  observations: number;
  branches: string[];
  firstDate: string;
  latestDate: string;
  latestPrice: string;
  lowestPrice: string;
  highestPrice: string;
  comparison: PriceComparison;
}

const MAX_FACTS = 30;

export function priceFacts(history: PriceObservation[]): PriceFact[] {
  const groups = new Map<string, PriceObservation[]>();
  for (const o of history) {
    const key = JSON.stringify([o.supplierId, o.productKey, o.unit, o.currency, o.pricingBasis]);
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  const facts: PriceFact[] = [];
  for (const items of groups.values()) {
    const sorted = [...items].sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate) || a.observationId.localeCompare(b.observationId));
    const latest = sorted.at(-1)!;
    const prices = sorted.map((o) => d(o.unitPrice));
    facts.push({
      supplierId: latest.supplierId, productKey: latest.productKey, unit: latest.unit, observations: sorted.length,
      branches: [...new Set(sorted.map((o) => o.branchId))].sort(),
      firstDate: sorted[0].purchaseDate, latestDate: latest.purchaseDate, latestPrice: latest.unitPrice,
      lowestPrice: prices.reduce((a, b) => (b.lt(a) ? b : a)).toFixed(2),
      highestPrice: prices.reduce((a, b) => (b.gt(a) ? b : a)).toFixed(2),
      comparison: comparePrices(latest, history),
    });
  }
  // Largest price rises first, then the most observed products.
  return facts.sort((a, b) =>
    d(b.comparison.priceChangePct ?? '-1000').cmp(d(a.comparison.priceChangePct ?? '-1000')) || b.observations - a.observations,
  ).slice(0, MAX_FACTS);
}

export interface Insights {
  summary: string;
  items: Array<{ supplierId: string; productKey: string; insight: string; suggestion: string }>;
}

export function insightsSystemPrompt(language: Language) {
  return [
    'You are the Intelligence Agent of a procurement tool for Malaysian food and beverage businesses.',
    'You receive price facts computed from finance-approved supplier invoices. The figures are correct.',
    `Write in ${LANGUAGES[language]}. Be practical and brief, for a restaurant owner or purchasing manager.`,
    'Use only the figures given, written exactly as given. Never calculate, total, forecast or invent a figure, percentage, date, supplier or market price.',
    'Write every amount with the RM prefix exactly as given (for example RM180.00), in every language. Never use another currency symbol or word such as 元, yuan, $ or ringgit. Keep units as given (CTN, BAG, PKT, KG); do not translate them.',
    'When a product has no earlier price to compare with, say so instead of judging the price.',
    'A suggestion is a negotiation or purchasing point the business could raise with the supplier, such as asking about a price rise or confirming an agreed price. Do not claim savings.',
    'Return raw JSON only, no markdown, in this shape:',
    '{"summary":"2-3 sentences","items":[{"supplierId":"<as given>","productKey":"<as given>","insight":"1 sentence","suggestion":"1 sentence"}]}',
    'Include at most one item per product given; leave out products with nothing useful to say.',
    `Every text value (summary, insight, suggestion) must be written in ${LANGUAGES[language]}, even though the data is in English. Keep product and supplier names as given.`,
  ].join('\n');
}

export function insightsPrompt(facts: PriceFact[]) {
  return JSON.stringify(facts.map((f) => ({
    supplierId: f.supplierId, productKey: f.productKey, unit: f.unit, approvedInvoices: f.observations, branches: f.branches,
    firstDate: f.firstDate, latestDate: f.latestDate, latestPrice: 'RM' + f.latestPrice,
    lowestPrice: 'RM' + f.lowestPrice, highestPrice: 'RM' + f.highestPrice,
    previousPrice: f.comparison.baselinePrice ? 'RM' + f.comparison.baselinePrice : null,
    previousDate: f.comparison.baselineDate,
    changeSincePrevious: f.comparison.priceChangePct !== null ? f.comparison.priceChangePct + '%' : 'no earlier price',
  })), null, 2);
}

export class InsightsRejected extends Error {}

export function validateInsights(raw: unknown, facts: PriceFact[]): Insights {
  const value = raw as Partial<Insights> | null;
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const summary = text(value?.summary, 1500);
  if (!summary || !Array.isArray(value?.items)) throw new InsightsRejected('The AI reply was incomplete');
  const known = new Map(facts.map((f) => [f.supplierId + '|' + f.productKey, f]));
  const items: Insights['items'] = [];
  for (const entry of value.items) {
    const e = entry as Record<string, unknown>;
    const fact = known.get(e?.supplierId + '|' + e?.productKey);
    const insight = text(e?.insight, 600);
    const suggestion = text(e?.suggestion, 600);
    if (!fact || !insight || !suggestion || items.some((i) => i.supplierId === fact.supplierId && i.productKey === fact.productKey)) continue;
    items.push({ supplierId: fact.supplierId, productKey: fact.productKey, insight, suggestion });
  }
  const money = allowedNumbers(facts.map((f) => [f.latestPrice, f.lowestPrice, f.highestPrice, f.observations, f.comparison.baselinePrice, f.comparison.priceChangePct]));
  const other = figuresIn(facts.flatMap((f) => [f.productKey, f.supplierId, f.firstDate, f.latestDate, f.comparison.baselineDate ?? '', ...f.branches]));
  const written = [summary, ...items.flatMap((i) => [i.insight, i.suggestion])].join('\n');
  const currency = foreignCurrency(written);
  if (currency) throw new InsightsRejected(`The AI analysis wrote an amount in another currency ("${currency}"); it was not shown`);
  const bad = unsupportedFigures(written, money, other);
  if (bad.length) throw new InsightsRejected(`The AI analysis used figures not in the approved price facts (${bad.slice(0, 3).join(', ')}); it was not shown`);
  return { summary, items };
}
