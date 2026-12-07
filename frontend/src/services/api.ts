// API client + shared types mirrored from shared/types/reconciliation.ts
// (frontend can't import across the monorepo root without extra config in V1).

export type DocumentRole = 'po' | 'do' | 'invoice';

export interface DocumentLine {
  lineNumber: number;
  rawName: string;
  quantity: string | null;
  unit: string | null;
  unitPrice: string | null;
  netAmount: string | null;
}

export interface Finding {
  type: string;
  productKey: string;
  quantityDelta?: string | null;
  poUnitPrice?: string | null;
  invoiceUnitPrice?: string | null;
  amount: string;
  description: string;
  evidence: Array<{ role: DocumentRole; lineNumber: number }>;
  status: string;
}

export interface Snapshot {
  payableAmount: string;
  invoiceTotal: string;
  netDifference: string;
  quantityDifferenceTotal: string;
  priceDifferenceTotal: string;
  findings: Finding[];
  comparableLineCount: number;
  unmatchedLines: Array<{ role: string; lineNumber: number; reason: string }>;
}

export interface DemoCase {
  id: string;
  name: string;
  expectation: string;
}

export interface UploadResponse {
  reconciliationId: string;
  status: string;
  revision: number;
  extraction: Record<string, { documentNumber: string | null; missingFields: string[]; needsManualReview: boolean; lineCount: number }>;
  snapshot: Snapshot | null;
}

export interface ReconcileResponse {
  caseId?: string;
  ruleVersion: string;
  snapshot: Snapshot;
}

const BASE = '/api/v1';

async function handle<T>(res: Response): Promise<T> {
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
  return body as T;
}

export async function fetchDemoCases(): Promise<DemoCase[]> {
  const data = await handle<{ cases: DemoCase[] }>(await fetch(`${BASE}/demo-cases`));
  return data.cases;
}

export async function runDemoCase(id: string): Promise<ReconcileResponse> {
  return handle(await fetch(`${BASE}/demo-cases/${id}/reconcile`, { method: 'POST' }));
}

export async function uploadDocuments(files: { po?: File; do?: File; invoice?: File }, procurement?: { branchId: string; supplierId: string }): Promise<UploadResponse> {
  const form = new FormData();
  if (files.po) form.append('po', files.po);
  if (files.do) form.append('do', files.do);
  if (files.invoice) form.append('invoice', files.invoice);
  if (procurement) {
    form.append('branchId', procurement.branchId);
    form.append('supplierId', procurement.supplierId);
  }
  return handle(await fetch(`${BASE}/reconciliations`, { method: 'POST', body: form }));
}

export interface InvestigatedFinding {
  type: string;
  productKey: string;
  amount: string;
  description: string;
  recommendation: string;
  status: string;
  investigation: Array<{ tool: string; result: string; inconclusive?: boolean }>;
}

export interface AuditResponse {
  reconciliationId: string;
  status: string;
  revision: number;
  auditRunId: string;
  blockers: string[];
  snapshot: Snapshot;
  findings: InvestigatedFinding[];
}

export async function runAudit(reconciliationId: string): Promise<AuditResponse> {
  return handle(await fetch(`${BASE}/reconciliations/${reconciliationId}/reconcile`, { method: 'POST' }));
}

export interface ReviewResponse {
  reconciliationId: string;
  status: string;
  revision: number;
}

export async function submitReview(
  reconciliationId: string,
  body: { auditRunId: string; expectedRevision: number; decision: 'approve' | 'hold'; reviewedBy: string; receiptConfirmed: boolean; note?: string; findingDecisions: Array<{ productKey: string; type: string; status: string; note?: string }> },
): Promise<ReviewResponse> {
  return handle(await fetch(`${BASE}/reconciliations/${reconciliationId}/reviews`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
}

export function exportCsvUrl(reconciliationId: string): string {
  return `${BASE}/reconciliations/${reconciliationId}/export`;
}

export interface PriceComparison {
  status: 'ok' | 'no_baseline';
  productKey: string;
  supplierId: string;
  baselinePrice: string | null;
  baselineDate: string | null;
  latestPrice: string | null;
  priceChangePct: string | null;
  monthlyCostImpact?: string;
  annualCostImpact?: string;
  reason?: string;
}

export interface PriceHistoryResponse {
  priceRuleVersion: string;
  observations: Array<{ observationId: string; productKey: string; unitPrice: string; unit: string; purchaseDate: string; supplierId: string; branchId: string }>;
  latestComparison: PriceComparison | null;
}

export async function fetchPriceHistory(): Promise<PriceHistoryResponse> {
  return handle(await fetch(`${BASE}/intelligence/price-history`));
}

export interface AgentRun {
  taskId: string;
  taskType: string;
  reconciliationId: string | null;
  attempt: number;
  status: string;
  errorMessage?: string;
  createdAt: string;
  toolEvents: Array<{ eventId: string; tool: string; resultSummary: Record<string, unknown>; status: string; at: string }>;
}

export async function fetchAgentRuns(): Promise<AgentRun[]> {
  const data = await handle<{ runs: AgentRun[] }>(await fetch(`${BASE}/agents/runs`));
  return data.runs;
}

export interface LineEvidence {
  lineNumber: number;
  sourcePage: number;
  sourceText: string;
}

export interface ReconciliationDetail {
  id: string;
  status: string;
  revision: number;
  ruleVersion: string;
  inputVersion: number;
  input: { poLines: DocumentLine[]; doLines: DocumentLine[]; invoiceLines: DocumentLine[] } | null;
  snapshot: Snapshot | null;
  lineEvidence?: Record<string, LineEvidence[]>;
  inputChanges?: Array<{ at: string; changedBy: string; role: string; lineNumber: number; field: string; oldValue: string | null; newValue: string; reason?: string }>;
  conversions?: Record<string, { fromUnit: string; toUnit: string; numerator: string; denominator: string; confirmedBy: string }>;
  auditRunId?: string;
  extraction: UploadResponse['extraction'];
}

export interface SavedReconciliation {
  id: string;
  createdAt: string;
  status: string;
  branchId: string;
  supplierId: string;
  invoiceNumber: string | null;
}

export async function fetchSavedReconciliations(): Promise<SavedReconciliation[]> {
  const data = await handle<{ records: SavedReconciliation[] }>(await fetch(`${BASE}/reconciliations`));
  return data.records;
}

export async function fetchReconciliation(id: string): Promise<ReconciliationDetail> {
  return handle(await fetch(`${BASE}/reconciliations/${id}`));
}

export function previewUrl(id: string, role: string): string {
  return `${BASE}/reconciliations/${id}/documents/${role}/preview`;
}

export interface CorrectionChange {
  role: 'po' | 'do' | 'invoice';
  lineNumber: number;
  field: 'quantity' | 'unitPrice' | 'netAmount' | 'unit' | 'rawName';
  value: string | null;
  reason?: string;
}

export async function patchInputs(
  id: string,
  body: { expectedRevision: number; changedBy: string; changes: CorrectionChange[] },
): Promise<{ revision: number; inputVersion: number; snapshot: Snapshot | null }> {
  return handle(await fetch(`${BASE}/reconciliations/${id}/inputs`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
}

export async function confirmConversion(
  id: string,
  body: { expectedRevision: number; productKey: string; fromUnit: string; toUnit: string; numerator: string; denominator: string; confirmedBy: string },
): Promise<{ revision: number; snapshot: Snapshot | null }> {
  return handle(await fetch(`${BASE}/reconciliations/${id}/conversions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
}
