import type { Finding, ReconciliationSnapshot } from '../../../shared/types/reconciliation.js';
import { d } from '../engines/decimal.js';
import type { InvestigatedFinding } from './audit.investigation.js';
import { allowedNumbers, figuresIn, foreignCurrency, moneyIn, unsupportedFigures } from '../services/ai-guard.service.js';

/**
 * Audit Agent write-up (blueprint §6.4). From the engine's findings and the agent's
 * investigation steps, a language model drafts a plain-language explanation of each
 * finding and a message finance can send the supplier. It is a draft only: nothing is
 * saved or decided, and every amount must come from the engine (see ai-guard.service).
 */

export type Language = 'en' | 'ms' | 'zh';
export const LANGUAGES: Record<Language, string> = { en: 'English', ms: 'Bahasa Malaysia', zh: 'Simplified Chinese' };

export interface AuditNarrative {
  summary: string;
  findings: Array<{ type: string; productKey: string; explanation: string }>;
  supplierMessage: { subject: string; body: string };
}

export interface NarrativeContext {
  supplierId: string;
  documents: { po: string | null; do: string | null; invoice: string | null } & Partial<Record<'do2' | 'do3' | 'return' | 'credit', string | null>>;
  snapshot: ReconciliationSnapshot;
  findings: InvestigatedFinding[];
}

/** Per-unit price difference, calculated here so the model never has to subtract prices itself. */
export function unitPriceDifference(finding: Pick<Finding, 'poUnitPrice' | 'invoiceUnitPrice'>): string | null {
  if (!finding.poUnitPrice || !finding.invoiceUnitPrice) return null;
  try {
    return d(finding.invoiceUnitPrice).minus(finding.poUnitPrice).toFixed(2);
  } catch {
    return null;
  }
}

export function narrativeSystemPrompt(language: Language) {
  return [
    'You are the Audit Agent of a procurement reconciliation tool for Malaysian food and beverage businesses.',
    'You receive the result of a three-way match between a purchase order (PO), a signed delivery order (DO) and a supplier invoice. The amounts were calculated by a rule engine and are correct.',
    `Write in ${LANGUAGES[language]}. Be factual, polite and brief.`,
    'Use only the figures given to you, written exactly as given (for example RM90.00). Never calculate, round, total or invent a figure, date or document number. If a figure you would like is not given, describe it in words instead.',
    'Write every amount with the RM prefix exactly as given (for example RM180.00), in every language. Never use another currency symbol or word such as 元, yuan, $ or ringgit. Keep units as given (CTN, BAG, PKT, KG); do not translate them.',
    'Do not say the supplier is at fault or acted dishonestly; describe the difference and what evidence would resolve it.',
    'Do not approve, reject or promise payment.',
    'documents may also list a second or third delivery order (do2, do3), a return note and a credit note. Delivered quantities add up across delivery orders and returned goods are subtracted. When a finding has creditedByCreditNote, say the credit note covers that much, and ask the supplier about leftToQuery only.',
    'Return raw JSON only, no markdown, in this shape:',
    '{"summary":"2-3 sentences for the finance team","findings":[{"type":"<finding type as given>","productKey":"<product as given>","explanation":"1-2 sentences"}],"supplierMessage":{"subject":"one line","body":"a short message to the supplier asking them to confirm or correct the invoice, referencing the document numbers and the differences"}}',
    'Include one entry in findings for every finding you were given, and no others.',
    `Every text value (summary, each explanation, subject and body) must be written in ${LANGUAGES[language]}, even though the data is in English. Keep product names and document numbers as given.`,
  ].join('\n');
}

export function narrativePrompt(context: NarrativeContext, language: Language = 'en') {
  const { snapshot, documents } = context;
  return `Write the JSON in ${LANGUAGES[language]}.\n\n` + JSON.stringify({
    supplier: context.supplierId,
    documents,
    totals: {
      referenceAmount: 'RM' + snapshot.payableAmount,
      invoiceTotal: 'RM' + snapshot.invoiceTotal,
      difference: 'RM' + snapshot.netDifference,
      quantityDifference: 'RM' + snapshot.quantityDifferenceTotal,
      priceDifference: 'RM' + snapshot.priceDifferenceTotal,
      creditNoteTotal: snapshot.creditTotal ? 'RM' + snapshot.creditTotal : undefined,
    },
    findings: context.findings.map((f) => ({
      type: f.type,
      productKey: f.productKey,
      amount: 'RM' + f.amount,
      quantityDelta: f.quantityDelta ?? undefined,
      poUnitPrice: f.poUnitPrice ? 'RM' + f.poUnitPrice : undefined,
      invoiceUnitPrice: f.invoiceUnitPrice ? 'RM' + f.invoiceUnitPrice : undefined,
      unitPriceDifference: unitPriceDifference(f) ? 'RM' + unitPriceDifference(f) : undefined,
      creditedByCreditNote: f.creditedAmount ? 'RM' + f.creditedAmount : undefined,
      leftToQuery: f.remainingAmount ? 'RM' + f.remainingAmount : undefined,
      engineDescription: f.description,
      evidence: f.evidence.map((e) => `${e.role.toUpperCase()} line ${e.lineNumber}${e.sourceText ? ': ' + e.sourceText : ''}`),
      investigation: f.investigation.map((step) => step.result),
    })),
  }, null, 2);
}

export class NarrativeRejected extends Error {}

/** Checks shape and figures; throws NarrativeRejected when the draft cannot be shown as is. */
export function validateNarrative(raw: unknown, context: NarrativeContext): AuditNarrative {
  const value = raw as Partial<AuditNarrative> | null;
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const summary = text(value?.summary, 1500);
  const subject = text(value?.supplierMessage?.subject, 200);
  const body = text(value?.supplierMessage?.body, 4000);
  if (!summary || !subject || !body || !Array.isArray(value?.findings)) throw new NarrativeRejected('The AI reply was incomplete');
  const known = new Map(context.findings.map((f) => [f.type + '|' + f.productKey, f]));
  const findings: AuditNarrative['findings'] = [];
  for (const entry of value.findings) {
    const explanation = text((entry as { explanation?: unknown })?.explanation, 1000);
    const key = (entry as { type?: string })?.type + '|' + (entry as { productKey?: string })?.productKey;
    if (!explanation || !known.has(key) || findings.some((f) => f.type + '|' + f.productKey === key)) continue;
    findings.push({ type: known.get(key)!.type, productKey: known.get(key)!.productKey, explanation });
  }
  const sourceText = context.findings.flatMap((f) => [f.productKey, f.description, ...f.investigation.map((s) => s.result), ...f.evidence.map((e) => e.sourceText ?? '')]);
  const money = [
    ...allowedNumbers(context.snapshot.payableAmount, context.snapshot.invoiceTotal, context.snapshot.netDifference,
      context.snapshot.quantityDifferenceTotal, context.snapshot.priceDifferenceTotal, context.snapshot.creditTotal,
      context.findings.map((f) => [f.amount, f.quantityDelta, f.poUnitPrice, f.invoiceUnitPrice, unitPriceDifference(f), f.creditedAmount, f.remainingAmount])),
    ...moneyIn(sourceText),
  ];
  const other = figuresIn(sourceText, Object.values(context.documents).join(' '));
  const all = [summary, subject, body, ...findings.map((f) => f.explanation)].join('\n');
  const currency = foreignCurrency(all);
  if (currency) throw new NarrativeRejected(`The AI draft wrote an amount in another currency ("${currency}"); it was not shown`);
  const bad = unsupportedFigures(all, money, other);
  if (bad.length) throw new NarrativeRejected(`The AI draft used figures the engine did not calculate (${bad.slice(0, 3).join(', ')}); it was not shown`);
  return { summary, findings, supplierMessage: { subject, body } };
}
