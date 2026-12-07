import { Decimal } from 'decimal.js';

/**
 * Guard for AI-written text (audit explanations, supplier messages, price insights).
 * Amounts in that text must come from the rule engine. Any money amount, decimal or
 * percentage in the text that is not one of the allowed values rejects the text, so a
 * model can never introduce a figure finance did not see calculated.
 * Whole numbers without RM or % (line numbers, quantities, years) are not checked.
 */
const FIGURE = /(RM\s?)?(-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+\.\d+|-?\d+)(\s?%)?/gi;

function normalise(value: string) {
  try {
    return new Decimal(value.replace(/,/g, '')).abs();
  } catch {
    return null;
  }
}

/** Collects the allowed numbers from any nested object of engine results. */
export function allowedNumbers(...sources: unknown[]): Decimal[] {
  const values: Decimal[] = [];
  const visit = (value: unknown) => {
    if (typeof value === 'string' || typeof value === 'number') {
      const text = String(value);
      if (/^-?\d+(\.\d+)?$/.test(text)) { const n = normalise(text); if (n) values.push(n); }
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  sources.forEach(visit);
  return values;
}

/** Returns the figures in text that match no allowed value (allowing rounding to 0-2 decimals). */
export function unsupportedFigures(text: string, allowed: Decimal[]): string[] {
  const bad: string[] = [];
  for (const match of text.matchAll(FIGURE)) {
    const [whole, currency, number, percent] = match;
    const checked = currency || percent || number.includes('.') || number.includes(',');
    if (!checked) continue;
    const value = normalise(number);
    if (!value) continue;
    const ok = allowed.some((a) => a.eq(value) || [0, 1, 2].some((dp) => a.toDecimalPlaces(dp).eq(value)));
    if (!ok) bad.push(whole.trim());
  }
  return bad;
}

/**
 * Numbers that appear in source text the model was given (product names such as "Tepung 1.5kg",
 * evidence lines, document numbers), so repeating them is not treated as an invented figure.
 */
export function figuresIn(...texts: Array<string | string[]>): Decimal[] {
  const values: Decimal[] = [];
  for (const text of texts.flat()) {
    for (const match of text.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g)) {
      const value = normalise(match[0]);
      if (value) values.push(value);
    }
  }
  return values;
}
