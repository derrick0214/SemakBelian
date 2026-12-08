/**
 * Document reading pipeline. V1 deterministic layer: PDF text extraction via
 * pdf-parse, then line-item parsing for common Malaysian supplier invoice/PO
 * layouts. Scanned pages and photos go through imageReader(): the ILMU vision
 * model when configured, local Tesseract OCR otherwise or as fallback.
 *
 * This module never computes money amounts — extraction only. All financial
 * math stays in reconciliation.engine.ts.
 */
import type { DocumentLine, DocumentRole } from '../../../shared/types/reconciliation.js';
import { QUANTITY_ONLY_ROLES } from '../engines/roles.js';
import { PDFParse } from 'pdf-parse';
import { imageReader, type ImageReader } from './vision-ocr.service.js';

export interface ExtractionResult {
  role: DocumentRole;
  documentNumber: string | null;
  documentDate: string | null;
  poReference: string | null;
  lines: DocumentLine[];
  /** Per-line provenance: the exact source text the line was parsed from. */
  lineEvidence: Array<{ lineNumber: number; sourcePage: number; sourceText: string }>;
  rawText: string;
  needsManualReview: boolean;
  missingFields: string[];
  /** ai_vision: transcribed by the ILMU vision model; always flagged for review against the original. */
  source: 'pdf_text' | 'ocr' | 'ai_vision' | 'manual_review';
}

export type DocumentReader = (buffer: Buffer, role: DocumentRole) => Promise<ExtractionResult>;

/** Strip RM, thousands separators; return decimal string or null. */
export function parseMoney(raw: string): string | null {
  const m = raw.replace(/rm/gi, '').replace(/,\s?/g, '').trim().match(/-?\d+(\.\d+)?/);
  return m ? m[0] : null;
}

export function parseQuantity(raw: string): string | null {
  const m = raw.trim().match(/^\d+(\.\d+)?$/);
  return m ? m[0] : null;
}

/**
 * Line pattern seen on many local supplier documents:
 *   "1 Minyak Masak 5L 20 CTN 45.00 900.00"
 *   "Cooking Oil 5L  20 CTN  RM45.00  RM900.00"
 * Tolerant parse: [qty] [unit] [unitPrice] [netAmount] at end of line,
 * leading line number optional.
 */
const LINE_RE =
  /^(?:\d{1,3}\s+)?(.+?)\s+(\d+(?:\.\d+)?)\s*(CTN|CTNS|BTL|BTLs|BOTTLES?|PKT|PKTS|BAG|BAGS|KG|UNIT|PCS|TRIP|BOX|CARTONS?)\s*(?:(?:RM\s?)([\d,]+(?:\.\d+)?)\s+(?:RM\s?)([\d,]+(?:\.\d+)?)?)?$/i;

export function parseLineItems(text: string): { lines: DocumentLine[]; evidence: Array<{ lineNumber: number; sourcePage: number; sourceText: string }> } {
  const lines: DocumentLine[] = [];
  const evidence: Array<{ lineNumber: number; sourcePage: number; sourceText: string }> = [];
  let lineNumber = 0;
  // PDF extractors emit tabs and odd whitespace; tabs are reliable column
  // separators, so normalize them to spaces before line splitting. Form feeds
  // mark page breaks (page numbers start at 1 per contract §3).
  const normalized = text.replace(/\t+/g, ' ');
  let page = 1;
  for (const raw of normalized.split(/\r?\n/)) {
    if (raw.includes('\f')) page += raw.split('\f').length - 1;
    const m = raw.trim().match(LINE_RE);
    if (!m) continue;
    lineNumber += 1;
    const unitPrice = m[4] ? parseMoney(m[4]) : null;
    const netAmount = m[5] ? parseMoney(m[5]) : null;
    // Consistency check: qty * unitPrice ≈ netAmount is NOT enforced here
    // (that is the engine's CALCULATION_MISMATCH job); we just record both.
    lines.push({
      lineNumber,
      rawName: m[1].trim(),
      supplierSku: null,
      productId: null,
      quantity: parseQuantity(m[2]),
      unit: m[3].toUpperCase(),
      unitPrice,
      netAmount,
    });
    evidence.push({ lineNumber, sourcePage: page, sourceText: raw.trim().replace(/\s+/g, ' ') });
  }
  return { lines, evidence };
}

const DOC_NO_RE = /\b(?:invoice|inv|delivery\s?order|d\/?o|purchase\s?order|p\/?o)[\s#:no.]*([A-Z0-9][-A-Z0-9\/]*\d[A-Z0-9\/]*)/i;
/** Return notes and credit notes name themselves first; their text also cites the DO or invoice they relate to. */
const RETURN_NO_RE = /\b(?:goods\s?return(?:ed)?\s?note|return\s?note|grn|r\/?n)[\s#:no.]*([A-Z0-9][-A-Z0-9\/]*\d[A-Z0-9\/]*)/i;
const CREDIT_NO_RE = /\b(?:credit\s?note|c\/?n)[\s#:no.]*([A-Z0-9][-A-Z0-9\/]*\d[A-Z0-9\/]*)/i;

export function extractHeaderFields(text: string, role: DocumentRole = 'po') {
  const docMatch = (role === 'return' ? text.match(RETURN_NO_RE) : role === 'credit' ? text.match(CREDIT_NO_RE) : null) ?? text.match(DOC_NO_RE);
  const poRef = text.match(/\b(?:p\.?o\.?\s*(?:ref(?:erence)?|no)\.?|ref(?:erence)?\.?)\s*[:#]?\s*(PO[- /]?[A-Z0-9]*\d[A-Z0-9/-]*)/i);
  const dateMatch = text.match(
    /\b(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4})\b/i,
  );
  return {
    documentNumber: docMatch ? docMatch[1].toUpperCase() : null,
    poReference: poRef ? poRef[1].toUpperCase() : null,
    documentDate: dateMatch ? dateMatch[1] : null,
  };
}

export function missingFields(result: Omit<ExtractionResult, 'missingFields' | 'needsManualReview'>): string[] {
  const missing: string[] = [];
  if (!result.documentNumber) missing.push('documentNumber');
  if (result.lines.length === 0) missing.push('lineItems');
  for (const line of result.lines) {
    if (!line.quantity) missing.push(`line${line.lineNumber}.quantity`);
    if (!QUANTITY_ONLY_ROLES.includes(result.role) && !line.unitPrice) missing.push(`line${line.lineNumber}.unitPrice`);
    if (!line.unit) missing.push(`line${line.lineNumber}.unit`);
  }
  return missing;
}

/**
 * Reading a document can render PDF pages and start an OCR engine, which takes 100–300 MB for a
 * moment. Documents are read one at a time across all requests, so two people uploading scans at
 * once queue instead of doubling the peak (a 512 MB server stays within its limit).
 */
let reading: Promise<unknown> = Promise.resolve();
export function extractFromBuffer(
  buffer: Buffer,
  role: DocumentRole,
  mime = 'application/pdf',
  readImageText: ImageReader | undefined = imageReader(),
): Promise<ExtractionResult> {
  const turn = reading.then(() => readDocument(buffer, role, mime, readImageText));
  reading = turn.catch(() => undefined);
  return turn;
}

async function readDocument(
  buffer: Buffer,
  role: DocumentRole,
  mime: string,
  readImageText: ImageReader | undefined,
): Promise<ExtractionResult> {
  let pages: Array<{ num: number; text: string }> = [];
  let source: ExtractionResult['source'] = 'manual_review';
  let unavailablePages: number[] = [];
  let usedVision = false;
  const read = async (image: Uint8Array, imageMime: string) => {
    const { text, engine } = await readImageText!(image, imageMime);
    if (engine === 'ai_vision') usedVision = true;
    return text;
  };
  if (mime === 'application/pdf') {
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const result = await parser.getText();
      pages = result.pages;
      source = 'pdf_text';
      const inactivePages = pages.filter((page) => !page.text.trim()).map((page) => page.num);
      if (readImageText && inactivePages.length > 0 && inactivePages.length <= 10) {
        const screenshots = await parser.getScreenshot({ partial: inactivePages, scale: 2, imageDataUrl: false, imageBuffer: true });
        const images = new Map(screenshots.pages.map((page) => [page.pageNumber, page.data]));
        for (const page of pages) {
          const image = images.get(page.num);
          if (image) page.text = await read(image, 'image/png');
        }
        source = usedVision ? 'ai_vision' : 'ocr';
      }
      unavailablePages = pages.filter((page) => !page.text.trim()).map((page) => page.num);
    } finally {
      await parser.destroy();
    }
  } else if (readImageText) {
    pages = [{ num: 1, text: await read(buffer, mime) }];
    source = usedVision ? 'ai_vision' : 'ocr';
  }
  const text = pages.map((page) => page.text).join('\n');
  const header = extractHeaderFields(text, role);
  const lines: DocumentLine[] = [];
  const evidence: ExtractionResult['lineEvidence'] = [];
  for (const page of pages) {
    const parsed = parseLineItems(page.text);
    const offset = lines.length;
    lines.push(...parsed.lines.map((line) => ({ ...line, lineNumber: line.lineNumber + offset })));
    evidence.push(...parsed.evidence.map((entry) => ({
      ...entry,
      lineNumber: entry.lineNumber + offset,
      sourcePage: page.num,
    })));
  }
  const base = { role, ...header, lines, rawText: text, lineEvidence: evidence, source };
  const missing = [...missingFields(base), ...unavailablePages.map((page) => `page${page}.readableText`)];
  if (source === 'manual_review') missing.push('imageOCR');
  // An AI transcription can misread a figure; finance checks it against the original file.
  if (source === 'ai_vision') missing.push('aiTranscriptionReview');
  const result = { ...base, needsManualReview: missing.length > 0, missingFields: missing };
  return result;
}
