import { Decimal } from 'decimal.js';

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

/**
 * MYR money helpers. All financial math goes through Decimal — the LLM never
 * computes amounts (implementation-contract.md §10.3).
 * Amounts round to 2 dp at line level per contract §4.3.
 */
export function d(value: string | number | Decimal): Decimal {
  return new Decimal(value);
}

/** Format as MYR amount string, 2 decimal places. */
export function money(value: Decimal | string | number): string {
  return d(value).toDecimalPlaces(2).toFixed(2);
}

/** Format as quantity string, trailing zeros stripped except one decimal if fractional. */
export function qty(value: Decimal | string | number): string {
  const fixed = d(value).toDecimalPlaces(3).toFixed(3);
  return fixed.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}
