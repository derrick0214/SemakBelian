// API client + shared types mirrored from shared/types/reconciliation.ts
// (frontend can't import across the monorepo root without extra config in V1).

export type DocumentRole = 'po' | 'do' | 'invoice' | 'do2' | 'do3' | 'return' | 'credit';
/** Optional documents: a second and third delivery order, a return note and a credit note. */
export const EXTRA_ROLES = ['do2', 'do3', 'return', 'credit'] as const;
export type ExtraRole = (typeof EXTRA_ROLES)[number];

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
  creditedAmount?: string;
  remainingAmount?: string;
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
  creditTotal?: string;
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
  ruleVersion: string;
  extraction: Record<string, { documentNumber: string | null; missingFields: string[]; needsManualReview: boolean; lineCount: number; source?: string }>;
  snapshot: Snapshot | null;
}

export interface ReconcileResponse {
  caseId?: string;
  ruleVersion: string;
  snapshot: Snapshot;
}

const BASE = '/api/v1';

/** Error returned by the API, with the contract error code (docs/openapi.json) and request ID. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly requestId?: string) {
    super(message);
  }
}

async function handle<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(body?.error?.message ?? `HTTP ${res.status}`, res.status, body?.error?.code, body?.error?.requestId);
  return body as T;
}

/** A new key per user action; a network retry of the same action must reuse it. */
export function newIdempotencyKey(): string {
  // randomUUID exists only in secure contexts (HTTPS or localhost); a LAN http:// address still needs a key.
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function fetchDemoCases(): Promise<DemoCase[]> {
  const data = await handle<{ cases: DemoCase[] }>(await fetch(`${BASE}/demo-cases`));
  return data.cases;
}

export async function runDemoCase(id: string): Promise<ReconcileResponse> {
  return handle(await fetch(`${BASE}/demo-cases/${id}/reconcile`, { method: 'POST' }));
}

export async function uploadDocuments(files: Partial<Record<DocumentRole, File>>, procurement?: { branchId: string; supplierId: string }, idempotencyKey = newIdempotencyKey()): Promise<UploadResponse> {
  const form = new FormData();
  if (files.po) form.append('po', files.po);
  if (files.do) form.append('do', files.do);
  if (files.invoice) form.append('invoice', files.invoice);
  for (const role of EXTRA_ROLES) if (files[role]) form.append(role, files[role]!);
  if (procurement) {
    form.append('branchId', procurement.branchId);
    form.append('supplierId', procurement.supplierId);
  }
  return handle(await fetch(`${BASE}/reconciliations`, { method: 'POST', body: form, headers: { 'Idempotency-Key': idempotencyKey } }));
}

export interface InvestigatedFinding {
  type: string;
  productKey: string;
  quantityDelta?: string | null;
  poUnitPrice?: string | null;
  invoiceUnitPrice?: string | null;
  evidence?: Array<{ role: DocumentRole; lineNumber: number; sourcePage?: number | null; sourceText?: string | null }>;
  amount: string;
  description: string;
  recommendation: string;
  status: string;
  investigation: Array<{ tool: string; result: string; inconclusive?: boolean }>;
  creditedAmount?: string;
  remainingAmount?: string;
}

export interface AuditResponse {
  reconciliationId: string;
  status: string;
  revision: number;
  auditRunId: string;
  ruleVersion: string;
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
  body: { auditRunId: string; expectedRevision: number; decision: 'approve' | 'hold'; reviewedBy?: string; receiptConfirmed: boolean; note?: string; findingDecisions: Array<{ productKey: string; type: string; status: string; note?: string }> },
  idempotencyKey = newIdempotencyKey(),
): Promise<ReviewResponse> {
  return handle(await fetch(`${BASE}/reconciliations/${reconciliationId}/reviews`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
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

export interface DuplicateWarning {
  reconciliationId: string;
  reason: 'same_number' | 'similar_number' | 'same_total_and_date';
  status: string;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  invoiceTotal: string | null;
  branchId: string;
  createdAt: string;
}

export interface BranchComparison {
  productKey: string;
  unit: string;
  lowestPrice: string;
  lowestBranchId: string;
  spreadPct: string;
  windowStart: string;
  windowEnd: string;
  branches: Array<{ branchId: string; supplierId: string; latestPrice: string; purchaseDate: string; windowQuantity: string; estimatedSaving: string }>;
  estimatedSaving: string;
}

export interface BranchPricesResponse {
  windowDays: number;
  comparisons: BranchComparison[];
  results: { creditNotes: { total: string; invoices: number }; onHold: { total: string; invoices: number } };
}

export async function fetchBranchPrices(): Promise<BranchPricesResponse> {
  return handle(await fetch(`${BASE}/intelligence/branch-prices`));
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
  input: ({ poLines: DocumentLine[]; doLines: DocumentLine[]; invoiceLines: DocumentLine[] } & Partial<Record<`${ExtraRole}Lines`, DocumentLine[]>>) | null;
  snapshot: Snapshot | null;
  lineEvidence?: Record<string, LineEvidence[]>;
  inputChanges?: Array<{ at: string; changedBy: string; role: string; lineNumber: number; field: string; oldValue: string | null; newValue: string; reason?: string }>;
  conversions?: Record<string, { fromUnit: string; toUnit: string; numerator: string; denominator: string; confirmedBy: string }>;
  auditRunId?: string;
  extraction: UploadResponse['extraction'];
  branchId: string;
  supplierId: string;
  createdAt: string;
  findings?: InvestigatedFinding[];
  blockers?: string[];
  duplicateWarnings?: DuplicateWarning[];
  review?: { decision: 'approve' | 'hold'; reviewedBy: string; reviewedByUserId?: string; decidedAt: string; note?: string; findingDecisions: Array<{ type: string; productKey: string; status: string; note?: string }> } | null;
}

export interface SavedReconciliation {
  id: string;
  createdAt: string;
  status: string;
  branchId: string;
  supplierId: string;
  invoiceNumber: string | null;
  invoiceTotal: string | null;
  netDifference: string | null;
  documents: DocumentRole[];
  findingTypes: string[];
}

export async function retryExtraction(id: string, expectedRevision: number): Promise<UploadResponse> {
  return handle(await fetch(`${BASE}/reconciliations/${id}/retry`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': newIdempotencyKey() }, body: JSON.stringify({ expectedRevision }),
  }));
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
  role: DocumentRole;
  lineNumber: number;
  field: 'quantity' | 'unitPrice' | 'netAmount' | 'unit' | 'rawName' | 'productId';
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

export interface PairingSuggestion {
  role: 'do' | 'invoice';
  lineNumber: number;
  rawName: string;
  poLineNumber: number;
  poRawName: string;
  productKey: string;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
  unitDiffers: boolean;
}

/** Document Agent asks ILMU which PO line each unmatched line is. Changes nothing until applied. */
export async function suggestPairings(id: string): Promise<{ revision: number; model: string; unmatchedLines: number; suggestions: PairingSuggestion[] }> {
  return handle(await fetch(`${BASE}/reconciliations/${id}/pairing-suggestions`, { method: 'POST' }));
}

export type AiLanguage = 'en' | 'ms' | 'zh';
export interface AiFeatures { aiPairing: boolean; aiNarrative: boolean; aiInsights: boolean; aiVision: boolean }

export interface AuditNarrativeResponse {
  reconciliationId: string;
  auditRunId: string;
  language: AiLanguage;
  model: string | null;
  narrative: { summary: string; findings: Array<{ type: string; productKey: string; explanation: string }>; supplierMessage: { subject: string; body: string } } | null;
  reason?: string;
}

export async function draftAuditNarrative(id: string, language: AiLanguage): Promise<AuditNarrativeResponse> {
  return handle(await fetch(`${BASE}/reconciliations/${id}/audit-narrative`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language }),
  }));
}

export interface PriceFact {
  supplierId: string;
  productKey: string;
  unit: string;
  observations: number;
  branches: string[];
  firstDate: string;
  latestDate: string;
  latestPrice: string;
  lowestPrice: string;
  highestPrice: string;
  comparison: PriceComparison;
}

export interface InsightsResponse {
  language: AiLanguage;
  model: string | null;
  facts: PriceFact[];
  insights: { summary: string; items: Array<{ supplierId: string; productKey: string; insight: string; suggestion: string }> } | null;
  reason?: string;
}

export async function writePriceInsights(language: AiLanguage): Promise<InsightsResponse> {
  return handle(await fetch(`${BASE}/intelligence/insights`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language }),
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

// ── Accounts ────────────────────────────────────────────────────────────────

export interface Person {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'finance' | 'branch_manager';
  branches: string[];
  disabled: boolean;
  createdAt: string;
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export async function signIn(body: { email: string; password: string } | { token: string }) {
  return handle<import('../session').Session>(await fetch(`${BASE}/session`, json('POST', body)));
}

export async function fetchPeople(): Promise<Person[]> {
  return (await handle<{ people: Person[] }>(await fetch(`${BASE}/people`))).people;
}

export async function addPerson(body: { email: string; name: string; role: Person['role']; branches: string[]; password: string }): Promise<Person[]> {
  return (await handle<{ people: Person[] }>(await fetch(`${BASE}/people`, json('POST', body)))).people;
}

export async function updatePerson(id: string, body: Partial<Pick<Person, 'name' | 'role' | 'branches' | 'disabled'>> & { password?: string }): Promise<Person[]> {
  return (await handle<{ people: Person[] }>(await fetch(`${BASE}/people/${id}`, json('PATCH', body)))).people;
}

export async function changeOwnPassword(currentPassword: string, newPassword: string) {
  const res = await fetch(`${BASE}/me/password`, json('POST', { currentPassword, newPassword }));
  if (!res.ok) await handle(res);
}

// ── Dashboard ───────────────────────────────────────────────────────────────

export type DashboardAlert =
  | { kind: 'overcharge'; reconciliationId: string; at: string; supplierId: string; branchId: string; invoiceNumber: string | null; amount: string }
  | { kind: 'duplicate'; reconciliationId: string; at: string; supplierId: string; branchId: string; invoiceNumber: string | null; amount: string; matches: string }
  | { kind: 'price_rise'; at: string; supplierId: string; branchId: string; productKey: string; unit: string; from: string; to: string; changePct: string }
  | { kind: 'branch_gap'; productKey: string; unit: string; lowBranchId: string; lowPrice: string; highBranchId: string; highPrice: string; gap: string };

export interface DashboardData {
  month: string;
  months: string[];
  branch: string | null;
  branches: string[];
  kpis: { invoiced: string; detected: string; prevented: string; potentialSavings: string; invoicesChecked: number; waiting: number };
  trend: Array<{ month: string; invoiced: string; checks: number }>;
  breakdown: Array<{ kind: 'quantity' | 'price' | 'not_ordered' | 'duplicate'; amount: string }>;
  alerts: DashboardAlert[];
}

export async function fetchDashboard(query: { month?: string; branch?: string } = {}): Promise<DashboardData> {
  const params = new URLSearchParams(Object.entries(query).filter(([, v]) => v) as Array<[string, string]>);
  return handle(await fetch(`${BASE}/dashboard${params.size ? '?' + params : ''}`));
}

export interface ReportTotals { checks: number; approved: number; onHold: number; invoiced: string; toQuery: string; credited: string; heldBack: string }
export interface MonthlyReport {
  month: string;
  months: string[];
  branch: string | null;
  branches: string[];
  totals: ReportTotals;
  byBranch: Array<ReportTotals & { name: string }>;
  bySupplier: Array<ReportTotals & { name: string }>;
  rows: Array<{ reconciliationId: string; checkedAt: string; branchId: string; supplierId: string; invoiceNumber: string | null; status: string; invoiced: string; toQuery: string; credited: string }>;
}

export async function fetchMonthlyReport(query: { month?: string; branch?: string } = {}): Promise<MonthlyReport> {
  const params = new URLSearchParams(Object.entries(query).filter(([, v]) => v) as Array<[string, string]>);
  return handle(await fetch(`${BASE}/reports/monthly${params.size ? '?' + params : ''}`));
}
