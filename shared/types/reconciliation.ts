/**
 * Shared reconciliation types — the contract between engines, agents and API.
 * Money and quantities travel as decimal strings; math happens in the engines.
 */

/**
 * po, do and invoice are the three documents every check has. A check can add a second and third
 * delivery order (do2, do3) for a delivery split over several trips, a return note (goods sent back
 * after delivery) and a supplier credit note.
 */
export type DocumentRole = 'po' | 'do' | 'invoice' | 'do2' | 'do3' | 'return' | 'credit';
/** This file holds types only (it compiles to an empty module); role lists live in backend/src/engines/roles.ts. */

export interface DocumentLine {
  lineNumber: number;
  rawName: string;
  supplierSku?: string | null;
  productId?: string | null;
  /** Decimal string, e.g. "20". null when missing/unreadable. */
  quantity: string | null;
  unit: string | null;
  /** Unit price as decimal string. null when missing. */
  unitPrice: string | null;
  /** Line net amount as decimal string. null when missing. */
  netAmount: string | null;
}

export interface MatchedLinePair {
  /** Product identity used for matching (productId or normalized name). */
  productKey: string;
  po?: DocumentLine | null;
  do?: DocumentLine | null;
  invoice?: DocumentLine | null;
  duplicateLines?: Array<{ role: DocumentRole; line: DocumentLine }>;
  /** Lines of the second and third delivery orders, returns and credit notes for this product. */
  extraDeliveries?: Array<{ role: DocumentRole; line: DocumentLine }>;
  returns?: DocumentLine[];
  credits?: DocumentLine[];
  /** Confirmed conversion: 1 poUnit = factor doUnit, etc. Kept simple for V1: all comparable lines share one unit. */
  unit?: string;
}

export type FindingType =
  | 'QUANTITY_OVERBILLING'
  | 'PRICE_MISMATCH'
  | 'UNAUTHORIZED_ITEM'
  | 'MISSING_DELIVERY_EVIDENCE'
  | 'CALCULATION_MISMATCH'
  | 'UNIT_MISMATCH';

export type FindingStatus = 'open' | 'confirmed' | 'needs_information' | 'explained' | 'hold';

export interface Finding {
  type: FindingType;
  productKey: string;
  /** Decimal strings from the engine, never from the LLM. */
  quantityDelta?: string | null;
  poUnitPrice?: string | null;
  invoiceUnitPrice?: string | null;
  /** Amount in MYR as decimal string. */
  amount: string;
  description: string;
  evidence: Array<{
    role: DocumentRole;
    lineNumber: number;
    sourcePage?: number | null;
    sourceText?: string | null;
  }>;
  status: FindingStatus;
  /** Present when a credit note covers this product: the part of amount it covers, and what is left. */
  creditedAmount?: string;
  remainingAmount?: string;
}

export interface ReconciliationInput {
  poLines: DocumentLine[];
  doLines: DocumentLine[];
  invoiceLines: DocumentLine[];
  do2Lines?: DocumentLine[];
  do3Lines?: DocumentLine[];
  returnLines?: DocumentLine[];
  creditLines?: DocumentLine[];
  /** Confirmed unit conversions, e.g. { 'CTN': { factor: '12', unit: 'BTL' } }. V1: optional. */
  conversions?: Record<string, { factor: string; unit: string }>;
}

export interface ReconciliationSnapshot {
  /** Sum of min(poQty, doQty, invoiceQty) * invoiceUnitPrice per comparable line. */
  payableAmount: string;
  invoiceTotal: string;
  /** Sum of the credit note lines; present only when the check has a credit note. */
  creditTotal?: string;
  /** invoiceTotal - creditTotal - payableAmount. */
  netDifference: string;
  quantityDifferenceTotal: string;
  priceDifferenceTotal: string;
  findings: Finding[];
  comparableLineCount: number;
  /** Lines that could not be matched or computed — surfaced for human review. */
  unmatchedLines: Array<{ role: DocumentRole; lineNumber: number; reason: string }>;
}
