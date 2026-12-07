import type { DocumentLine, ReconciliationInput } from '../../../shared/types/reconciliation.js';

/**
 * Fixed demo dataset (implementation-contract.md §6 acceptance samples).
 * Used by tests, seed and the demo reconciliation endpoint until the
 * Document Agent pipeline is wired to real uploads.
 */

function line(
  lineNumber: number,
  rawName: string,
  quantity: string | null,
  unit: string | null,
  unitPrice: string | null,
  netAmount: string | null = null,
): DocumentLine {
  return { lineNumber, rawName, supplierSku: null, productId: null, quantity, unit, unitPrice, netAmount };
}

export interface DemoCase {
  id: string;
  name: string;
  expectation: string;
  input: ReconciliationInput;
}

export const DEMO_CASES: DemoCase[] = [
  {
    id: 'normal',
    name: 'Normal trade — all amounts agree',
    expectation: 'Approved → comparable lines enter price history',
    input: {
      poLines: [line(1, 'Cooking Oil 5L', '20', 'CTN', '40.00', '800.00')],
      doLines: [line(1, 'Cooking Oil 5L', '20', 'CTN', null)],
      invoiceLines: [line(1, 'Cooking Oil 5L', '20', 'CTN', '40.00', '800.00')],
    },
  },
  {
    id: 'gold-sample',
    name: 'Gold sample — quantity AND price overcharge',
    expectation: 'Payable RM720, qty diff RM90 + price diff RM90 = net RM180',
    input: {
      poLines: [
        line(1, 'Cooking Oil 5L', '20', 'CTN', '40.00', '800.00'),
        line(2, 'Rice 10kg', '10', 'BAG', '25.00', '250.00'),
        line(3, 'Sugar 1kg', '5', 'PKT', '2.00', '10.00'),
      ],
      doLines: [
        line(1, 'Cooking Oil 5L', '18', 'CTN', null),
        line(2, 'Rice 10kg', '10', 'BAG', null),
        line(3, 'Sugar 1kg', '5', 'PKT', null),
      ],
      invoiceLines: [
        line(1, 'Cooking Oil 5L', '20', 'CTN', '45.00', '900.00'),
        line(2, 'Rice 10kg', '10', 'BAG', '25.00', '250.00'),
        line(3, 'Sugar 1kg', '5', 'PKT', '2.00', '10.00'),
      ],
    },
  },
  {
    id: 'lower-price-qty-overbill',
    name: 'Lower invoice price but overbilled quantity',
    expectation: 'Quantity finding still stands; price saving shown separately',
    input: {
      poLines: [line(1, 'Sugar 1kg', '20', 'PKT', '2.00', '40.00')],
      doLines: [line(1, 'Sugar 1kg', '18', 'PKT', null)],
      invoiceLines: [line(1, 'Sugar 1kg', '20', 'PKT', '1.50', '30.00')],
    },
  },
  {
    id: 'unauthorized-item',
    name: 'Unauthorized delivery fee on invoice',
    expectation: 'UNAUTHORIZED_ITEM RM80',
    input: {
      poLines: [line(1, 'Cooking Oil 5L', '20', 'CTN', '40.00')],
      doLines: [line(1, 'Cooking Oil 5L', '20', 'CTN', null)],
      invoiceLines: [
        line(1, 'Cooking Oil 5L', '20', 'CTN', '40.00', '800.00'),
        line(2, 'Delivery Fee', '1', 'TRIP', '80.00', '80.00'),
      ],
    },
  },
  {
    id: 'missing-do',
    name: 'Missing delivery evidence',
    expectation: 'MISSING_DELIVERY_EVIDENCE; no price analysis',
    input: {
      poLines: [line(1, 'Cooking Oil 5L', '20', 'CTN', '40.00')],
      doLines: [],
      invoiceLines: [line(1, 'Cooking Oil 5L', '20', 'CTN', '45.00', '900.00')],
    },
  },
  {
    id: 'partial-delivery',
    name: 'Partial delivery billed in full',
    expectation: 'Billable min(10,6,10)=6 → payable RM240, qty diff RM160',
    input: {
      poLines: [line(1, 'Cooking Oil 5L', '10', 'CTN', '40.00')],
      doLines: [line(1, 'Cooking Oil 5L', '6', 'CTN', null)],
      invoiceLines: [line(1, 'Cooking Oil 5L', '10', 'CTN', '40.00', '400.00')],
    },
  },
  {
    id: 'unit-conversion-missing',
    name: 'Packaging conversion missing (3 CTN ordered, 36 BTL delivered)',
    expectation: 'Flagged for finance to confirm 1 CTN = 12 BTL before matching',
    input: {
      poLines: [line(1, 'Cooking Oil 5L', '3', 'CTN', '480.00', '1440.00')],
      doLines: [line(1, 'Cooking Oil 5L', '36', 'BTL', null)],
      invoiceLines: [line(1, 'Cooking Oil 5L', '36', 'BTL', '40.00', '1440.00')],
    },
  },
];
