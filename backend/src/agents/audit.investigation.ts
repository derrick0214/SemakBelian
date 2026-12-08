import type { Finding, ReconciliationInput, ReconciliationSnapshot } from '../../../shared/types/reconciliation.js';

/**
 * Audit Agent investigation step. Given reconciliation findings, this module
 * runs the bounded investigation tools described in blueprint §6.4:
 *   - quantity findings  → search related delivery records
 *   - price findings     → check the purchase agreement (PO price)
 * Each investigation records what was checked and what is still missing.
 * The Agent NEVER asserts facts the data does not show (e.g. it cannot
 * conclude "supplier did not deliver" — only "no other DO found in system").
 */

export interface InvestigationStep {
  tool: string;
  result: string;
  /** true when the investigation could not find the data it needed */
  inconclusive?: boolean;
}

export interface InvestigatedFinding extends Finding {
  investigation: InvestigationStep[];
  /** Suggested next action for finance; never an auto-decision. */
  recommendation: string;
}

export interface InvestigationReport {
  findings: InvestigatedFinding[];
  /** Findings that need information finance must supply before approval. */
  blockers: string[];
}

interface DeliveryRecord {
  documentNumber: string;
  productKey: string;
  quantity: string;
  date: string;
}

/**
 * V1 data source: extra delivery records beyond the ones in the current
 * reconciliation input. In production this queries the documents table.
 */
export function searchDeliveryRecords(
  productKey: string,
  otherDeliveries: DeliveryRecord[],
  deliveryOrders = 1,
): InvestigationStep {
  const related = otherDeliveries.filter((d) => d.productKey === productKey);
  if (related.length === 0) {
    return {
      tool: 'search_delivery_records()',
      result: `No additional delivery records found for "${productKey}" in the system. ${deliveryOrders > 1 ? `The ${deliveryOrders} signed DOs in this reconciliation are the only receipt evidence available.` : 'The signed DO in this reconciliation is the only receipt evidence available.'}`,
      inconclusive: true,
    };
  }
  const listed = related.map((d) => `${d.documentNumber}: ${d.quantity} (${d.date})`).join('; ');
  return { tool: 'search_delivery_records()', result: `Related delivery record(s) found: ${listed}` };
}

export function checkPurchaseAgreement(productKey: string, poUnitPrice: string | null): InvestigationStep {
  if (!poUnitPrice) {
    return {
      tool: 'check_purchase_agreement()',
      result: `No PO unit price on record for "${productKey}"; the agreed price cannot be verified from the PO.`,
      inconclusive: true,
    };
  }
  return {
    tool: 'check_purchase_agreement()',
    result: `PO records an agreed unit price of RM${poUnitPrice} for "${productKey}". Confirm whether any approved price adjustment applies.`,
  };
}

export function collectEvidenceSteps(finding: Finding): InvestigationStep[] {
  return [
    {
      tool: 'retrieve_document_evidence()',
      result: `Evidence bound: ${finding.evidence.map((e) => `${e.role.toUpperCase()} #${e.lineNumber}`).join(', ') || 'none'}.`,
    },
  ];
}

export function investigate(
  snapshot: ReconciliationSnapshot,
  input: ReconciliationInput,
  otherDeliveries: DeliveryRecord[] = [],
): InvestigationReport {
  const blockers: string[] = [];
  const findings: InvestigatedFinding[] = snapshot.findings.map((f) => {
    const steps: InvestigationStep[] = [...collectEvidenceSteps(f)];
    let recommendation: string;

    if (f.type === 'QUANTITY_OVERBILLING') {
      const search = searchDeliveryRecords(f.productKey, otherDeliveries, 1 + (input.do2Lines?.length ? 1 : 0) + (input.do3Lines?.length ? 1 : 0));
      steps.push(search);
      recommendation = search.inconclusive
        ? 'Verify with the supplier whether the remaining units were delivered; request a delivery note or a revised invoice.'
        : 'Review the additional delivery records above and re-run matching before approving.';
    } else if (f.type === 'PRICE_MISMATCH') {
      const agreement = checkPurchaseAgreement(f.productKey, f.poUnitPrice ?? null);
      steps.push(agreement);
      recommendation = agreement.inconclusive
        ? 'Obtain the agreed price in writing before deciding on the price difference.'
        : 'Confirm whether a price adjustment was approved; otherwise request a credit note for the price difference.';
    } else if (f.type === 'UNIT_MISMATCH') {
      blockers.push(`Unit conversion for "${f.productKey}" unconfirmed — finance must confirm the packaging conversion before matching.`);
      recommendation = 'Confirm the packaging conversion (e.g. 1 CTN = 12 BTL) with finance, then re-run matching.';
    } else if (f.type === 'UNAUTHORIZED_ITEM') {
      recommendation = 'Confirm with the supplier whether this charge was agreed; remove it or add it to the PO if legitimate.';
    } else if (f.type === 'MISSING_DELIVERY_EVIDENCE') {
      blockers.push(`Missing delivery evidence for "${f.productKey}" — supply the signed DO or confirm partial/non-delivery.`);
      recommendation = 'Supply the signed delivery order or confirm the goods were not received.';
    } else {
      recommendation = 'Review the discrepancy with finance before approval.';
    }

    if (f.type !== 'MISSING_DELIVERY_EVIDENCE' && f.status === 'open') {
      blockers.push(`"${f.productKey}": ${f.type} of RM${f.amount} awaiting finance decision (confirm / needs_information / explained).`);
    }

    return { ...f, investigation: steps, recommendation };
  });

  return { findings, blockers };
}
