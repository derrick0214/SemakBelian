import { describe, expect, it } from 'vitest';
import { allowedNumbers, figuresIn, unsupportedFigures } from '../src/services/ai-guard.service.js';
import { narrativePrompt, NarrativeRejected, validateNarrative, type NarrativeContext } from '../src/agents/audit.narrative.js';
import { InsightsRejected, priceFacts, validateInsights } from '../src/agents/intelligence.insights.js';
import { cleanTranscription } from '../src/services/vision-ocr.service.js';
import { parseLineItems } from '../src/services/document-reader.service.js';
import type { PriceObservation } from '../src/agents/intelligence.price.js';

describe('figure guard', () => {
  const money = allowedNumbers('180.00', '90.00', { pct: '20.00' });
  const other = figuresIn('Tepung 1.5kg', 'Cooking Oil 5L');
  it('accepts engine figures, rounded forms, product-name numbers and unchecked whole numbers', () => {
    expect(unsupportedFigures('Difference RM180.00 (RM180), 20% rise, Tepung 1.5kg, line 3, 20 CTN, 2026', money, other)).toEqual([]);
    expect(unsupportedFigures('RM1,160.00', allowedNumbers('1160.00'))).toEqual([]);
  });
  it('rejects money, decimals and percentages the engine did not produce', () => {
    expect(unsupportedFigures('You were overcharged RM200.00, about 18.5% or 0.75 per unit', money, other)).toEqual(['RM200.00', '18.5%', '0.75']);
  });
  it('does not let a number from a product name pass as money', () => {
    // Seen live: "unit price difference of RM5.00" (45 - 40, never calculated by the engine) next to "Cooking Oil 5L".
    expect(unsupportedFigures('perbezaan harga unit sebanyak RM5.00', money, other)).toEqual(['RM5.00']);
    expect(unsupportedFigures('a 5% rise', money, other)).toEqual(['5%']);
  });
});

const context: NarrativeContext = {
  supplierId: 'supplier-a',
  documents: { po: 'PO-1001', do: 'DO-1001', invoice: 'INV-1001' },
  snapshot: { payableAmount: '980.00', invoiceTotal: '1160.00', netDifference: '180.00', quantityDifferenceTotal: '90.00', priceDifferenceTotal: '90.00', findings: [], comparableLineCount: 3, unmatchedLines: [] },
  findings: [
    { type: 'QUANTITY_OVERBILLING', productKey: 'Cooking Oil 5L', quantityDelta: '2', amount: '90.00', description: 'Invoiced 20 exceeds 18', evidence: [{ role: 'invoice', lineNumber: 1, sourceText: '1 Cooking Oil 5L 20 CTN RM45.00 RM900.00' }], status: 'open', investigation: [], recommendation: '' },
    { type: 'PRICE_MISMATCH', productKey: 'Cooking Oil 5L', poUnitPrice: '40.00', invoiceUnitPrice: '45.00', amount: '90.00', description: 'Price differs', evidence: [], status: 'open', investigation: [], recommendation: '' },
  ],
};
const draft = {
  summary: 'The invoice is RM180.00 above the reference amount of RM980.00.',
  findings: [
    { type: 'QUANTITY_OVERBILLING', productKey: 'Cooking Oil 5L', explanation: '2 more cartons were billed than delivered, RM90.00.' },
    { type: 'PRICE_MISMATCH', productKey: 'Cooking Oil 5L', explanation: 'RM45.00 was charged against RM40.00 on the PO.' },
    { type: 'UNAUTHORIZED_ITEM', productKey: 'Delivery fee', explanation: 'Invented finding' },
  ],
  supplierMessage: { subject: 'INV-1001 query', body: 'Please confirm the quantity and price on INV-1001 against PO-1001 and DO-1001.' },
};

describe('Audit Agent narrative', () => {
  it('sends engine figures with RM and the evidence text', () => {
    const prompt = narrativePrompt(context);
    expect(prompt).toContain('"difference": "RM180.00"');
    expect(prompt).toContain('1 Cooking Oil 5L 20 CTN RM45.00 RM900.00');
  });
  it('keeps known findings, drops invented ones, and accepts engine and evidence figures', () => {
    const result = validateNarrative(draft, context);
    expect(result.findings.map((f) => f.type)).toEqual(['QUANTITY_OVERBILLING', 'PRICE_MISMATCH']);
    expect(result.supplierMessage.subject).toBe('INV-1001 query');
  });
  it('rejects a draft with a figure the engine did not calculate', () => {
    const bad = { ...draft, summary: 'The supplier owes a credit note of RM200.00.' };
    expect(() => validateNarrative(bad, context)).toThrow(NarrativeRejected);
    expect(() => validateNarrative(bad, context)).toThrow(/RM200\.00/);
  });
  it('rejects a derived amount even when its digits appear in a product name', () => {
    const derived = { ...draft, supplierMessage: { subject: 'INV-1001', body: 'The quantity is short by RM2.50.' } };
    expect(() => validateNarrative(derived, context)).toThrow(/RM2\.50/);
    // The unit price difference is calculated by code and given to the model, so it may be quoted.
    expect(narrativePrompt(context)).toContain('"unitPriceDifference": "RM5.00"');
    const perUnit = { ...draft, supplierMessage: { subject: 'INV-1001', body: 'The unit price differs by RM5.00.' } };
    expect(validateNarrative(perUnit, context).supplierMessage.body).toContain('RM5.00');
    const quoted = { ...draft, supplierMessage: { subject: 'INV-1001', body: 'Invoice line 1 shows RM900.00 for 20 CTN.' } };
    expect(validateNarrative(quoted, context).supplierMessage.body).toContain('RM900.00');
  });
  it('rejects a draft that writes an amount in another currency', () => {
    const yuan = { ...draft, summary: '发票比参考金额多出180.00元。' };
    expect(() => validateNarrative(yuan, context)).toThrow(/another currency/);
    expect(() => validateNarrative({ ...draft, summary: 'The difference is $180.00.' }, context)).toThrow(/another currency/);
    expect(validateNarrative({ ...draft, summary: '发票比参考金额多出RM180.00。' }, context).summary).toContain('RM180.00');
  });
  it('rejects an incomplete reply', () => {
    expect(() => validateNarrative({ summary: 'x', findings: [] }, context)).toThrow(NarrativeRejected);
  });
});

const obs = (id: string, date: string, price: string, branch = 'branch-a'): PriceObservation => ({
  observationId: id, sourceLineId: id, branchId: branch, supplierId: 'supplier-a', productKey: 'Cooking Oil 5L',
  unit: 'CTN', currency: 'MYR', pricingBasis: 'standard', quantity: '10', unitPrice: price, purchaseDate: date, isDemo: false,
});

describe('Intelligence Agent insights', () => {
  const history = [obs('o1', '2026-10-01', '40.00'), obs('o2', '2026-11-01', '42.00'), obs('o3', '2026-12-01', '48.00'),
    { ...obs('r1', '2026-12-01', '25.00'), productKey: 'Rice 10kg', unit: 'BAG' }];
  const facts = priceFacts(history);

  it('computes facts from approved prices, largest rise first', () => {
    expect(facts.map((f) => f.productKey)).toEqual(['Cooking Oil 5L', 'Rice 10kg']);
    expect(facts[0]).toMatchObject({ observations: 3, latestPrice: '48.00', lowestPrice: '40.00', highestPrice: '48.00' });
    expect(facts[0].comparison).toMatchObject({ status: 'ok', baselinePrice: '42.00', priceChangePct: '14.29' });
    expect(facts[1].comparison.status).toBe('no_baseline');
  });
  it('keeps items for known products and figures from the facts', () => {
    const result = validateInsights({ summary: 'Cooking Oil 5L rose 14.29% to RM48.00.', items: [
      { supplierId: 'supplier-a', productKey: 'Cooking Oil 5L', insight: 'Up from RM42.00 to RM48.00 (14.3%).', suggestion: 'Ask why the price rose.' },
      { supplierId: 'supplier-b', productKey: 'Cooking Oil 5L', insight: 'Unknown supplier', suggestion: 'x' },
    ] }, facts);
    expect(result.items).toHaveLength(1);
  });
  it('rejects a forecast or invented saving', () => {
    expect(() => validateInsights({ summary: 'Switching could save RM350.00 a month.', items: [] }, facts)).toThrow(InsightsRejected);
  });
});

describe('vision transcription', () => {
  it('cleans markdown and table pipes so the line parser can read the rows', () => {
    const text = cleanTranscription('```\n**SUPPLIER INVOICE**\n| 1 | Cooking Oil 5L | 20 | CTN | RM45.00 | RM900.00 |\n|---|---|\n```');
    expect(text).toBe('SUPPLIER INVOICE\n1 Cooking Oil 5L 20 CTN RM45.00 RM900.00');
    expect(parseLineItems(text).lines[0]).toMatchObject({ rawName: 'Cooking Oil 5L', quantity: '20', unit: 'CTN', unitPrice: '45.00', netAmount: '900.00' });
  });
});
