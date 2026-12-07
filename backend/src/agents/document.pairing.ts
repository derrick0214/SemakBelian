import type { DocumentLine, DocumentRole, ReconciliationInput } from '../../../shared/types/reconciliation.js';

/**
 * Document Agent product pairing (implementation-contract.md §4, step 2).
 * Supplier documents often name the same product differently from the PO
 * ("Minyak Masak 5L" for "Cooking Oil 5L"). The rule engine matches by exact key,
 * so such lines stay unmatched. This step asks a language model to suggest which
 * PO line each unmatched DO or invoice line is. Suggestions change nothing:
 * finance confirms them, which sets productId on the line so the engine matches it.
 * The model never sees or produces amounts used in the calculation.
 */

export interface PairingSuggestion {
  role: Exclude<DocumentRole, 'po'>;
  lineNumber: number;
  rawName: string;
  poLineNumber: number;
  poRawName: string;
  /** The value to set as productId on the line: the PO line's matching key. */
  productKey: string;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
  unitDiffers: boolean;
}

export type AskJson = (system: string, user: string) => Promise<unknown>;

const keyOf = (line: DocumentLine) => line.productId ?? line.supplierSku ?? line.rawName.trim();
const describe = (line: DocumentLine) =>
  `${line.lineNumber}. ${line.rawName.replace(/\s+/g, ' ').slice(0, 120)} | ${line.quantity ?? '?'} ${line.unit ?? ''}`.trim();

/**
 * Lines the engine cannot match: DO or invoice lines whose key is on no PO line, and PO lines
 * missing from the DO or from the invoice. openFor records, per document, which PO lines are
 * still free, so an invoice line is never paired to a PO line the invoice already matches.
 */
export function pairingCandidates(input: ReconciliationInput) {
  const poKeys = new Set(input.poLines.map(keyOf));
  const doKeys = new Set(input.doLines.map(keyOf));
  const invoiceKeys = new Set(input.invoiceLines.map(keyOf));
  const openFor = {
    do: new Set(input.poLines.filter((l) => !doKeys.has(keyOf(l))).map((l) => l.lineNumber)),
    invoice: new Set(input.poLines.filter((l) => !invoiceKeys.has(keyOf(l))).map((l) => l.lineNumber)),
  };
  return {
    po: input.poLines.filter((l) => openFor.do.has(l.lineNumber) || openFor.invoice.has(l.lineNumber)),
    do: input.doLines.filter((l) => !poKeys.has(keyOf(l))),
    invoice: input.invoiceLines.filter((l) => !poKeys.has(keyOf(l))),
    openFor,
  };
}

export const PAIRING_SYSTEM_PROMPT = [
  'You match product lines on a delivery order (DO) and a supplier invoice to lines on a purchase order (PO) for a Malaysian food and beverage business.',
  'Names may be in English, Bahasa Malaysia, Chinese, brand names or abbreviations.',
  'Two lines are the same product only when they are the same item with the same pack size or weight. A different size, grade or variant is not a match. A fee, delivery charge or discount line is not a product.',
  'Only use line numbers that appear in the lists. Each PO line can be the match for at most one DO line and one invoice line.',
  'Return raw JSON only, no markdown, in this shape:',
  '{"pairs":[{"document":"do"|"invoice","line":number,"poLine":number|null,"confidence":"high"|"medium"|"low","reason":"short English explanation"}]}',
  'Include every DO and invoice line you were given. Use "poLine": null when no PO line is the same product.',
].join('\n');

export function pairingPrompt(candidates: ReturnType<typeof pairingCandidates>) {
  const section = (title: string, lines: DocumentLine[]) => `${title}:\n${lines.length ? lines.map(describe).join('\n') : '(none)'}`;
  return [section('PO lines', candidates.po), section('DO lines', candidates.do), section('Invoice lines', candidates.invoice)].join('\n\n');
}

/** Keeps only well-formed suggestions that point at real candidate lines. */
export function validatePairs(raw: unknown, candidates: ReturnType<typeof pairingCandidates>): PairingSuggestion[] {
  const pairs = (raw as { pairs?: unknown })?.pairs;
  if (!Array.isArray(pairs)) return [];
  const used = new Set<string>();
  const result: PairingSuggestion[] = [];
  for (const entry of pairs) {
    if (!entry || typeof entry !== 'object') continue;
    const { document, line, poLine, confidence, reason } = entry as Record<string, unknown>;
    if (document !== 'do' && document !== 'invoice') continue;
    if (poLine === null || poLine === undefined) continue;
    if (!['high', 'medium', 'low'].includes(confidence as string)) continue;
    const source = candidates[document].find((l) => l.lineNumber === line);
    const target = candidates.po.find((l) => l.lineNumber === poLine);
    if (!source || !target || !candidates.openFor[document].has(target.lineNumber)) continue;
    const slot = document + ':' + target.lineNumber;
    const sourceSlot = document + '#' + source.lineNumber;
    if (used.has(slot) || used.has(sourceSlot)) continue;
    used.add(slot);
    used.add(sourceSlot);
    result.push({
      role: document,
      lineNumber: source.lineNumber,
      rawName: source.rawName,
      poLineNumber: target.lineNumber,
      poRawName: target.rawName,
      productKey: keyOf(target),
      confidence: confidence as PairingSuggestion['confidence'],
      reason: typeof reason === 'string' ? reason.slice(0, 300) : '',
      unitDiffers: Boolean(source.unit && target.unit && source.unit.toUpperCase() !== target.unit.toUpperCase()),
    });
  }
  return result.sort((a, b) => a.role.localeCompare(b.role) || a.lineNumber - b.lineNumber);
}

export async function suggestPairings(input: ReconciliationInput, ask: AskJson) {
  const candidates = pairingCandidates(input);
  const open = (role: 'do' | 'invoice') => candidates[role].length > 0 && candidates.openFor[role].size > 0;
  if (!open('do') && !open('invoice')) {
    return { candidates: 0, suggestions: [] as PairingSuggestion[] };
  }
  const raw = await ask(PAIRING_SYSTEM_PROMPT, pairingPrompt(candidates));
  return { candidates: candidates.do.length + candidates.invoice.length, suggestions: validatePairs(raw, candidates) };
}
