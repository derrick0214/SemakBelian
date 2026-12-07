import { ilmuConfig, readImage } from './ilmu.service.js';
import { localOcr } from './ocr.service.js';

/**
 * Image reader for scanned PDF pages and photos. With an ILMU key it asks the ILMU vision
 * model (ilmu-vision-v1.3) for a verbatim transcription first, and falls back to local
 * Tesseract OCR when ILMU fails or returns nothing. The model only transcribes: line items
 * are still parsed by the deterministic parser, and an AI transcription is marked for review
 * against the original.
 */
export type ImageEngine = 'ai_vision' | 'local';
export type ImageReader = (image: Uint8Array, mime: string) => Promise<{ text: string; engine: ImageEngine }>;

export const TRANSCRIBE_PROMPT = [
  'Transcribe this purchasing document (purchase order, delivery order or supplier invoice) as plain text.',
  'Copy every number, code and word exactly as printed. Never correct, calculate, convert or guess a value.',
  'Keep the header lines as printed, such as the company name, document title, document number, PO reference and date.',
  'Write each item row on its own line in this order, separated by single spaces: line number, product description, quantity, unit, then the unit price and the line amount, each with RM in front if printed.',
  'Leave out any value that is not printed. Output only the transcription: no commentary, no table borders, no markdown.',
].join('\n');

/** Removes markdown fences, table pipes and emphasis a model may add despite the prompt. */
export function cleanTranscription(text: string) {
  return text
    .replace(/^```[a-z]*\s*$/gim, '')
    .replace(/\*\*|__/g, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').replace(/\s*\|\s*/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((line) => line && !/^[-:| ]+$/.test(line))
    .join('\n');
}

export function imageReader(): ImageReader | undefined {
  const local = localOcr();
  const config = ilmuConfig();
  const vision = config?.visionModel ? config : null;
  if (!vision && !local) return undefined;
  return async (image, mime) => {
    if (vision) {
      try {
        const { text } = await readImage(vision, image, mime, TRANSCRIBE_PROMPT);
        const cleaned = cleanTranscription(text);
        if (cleaned) return { text: cleaned, engine: 'ai_vision' };
      } catch (error) {
        console.warn('[ilmu] vision transcription failed, using local OCR:', (error as Error).message);
      }
    }
    if (!local) throw new Error('No image reader is available');
    return { text: await local(image), engine: 'local' };
  };
}
