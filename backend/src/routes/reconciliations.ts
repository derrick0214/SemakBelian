import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { workspace } from '../services/workspace.service.js';
import type { RequestHandler, Response } from 'express';
import { reconcile, RULE_VERSION } from '../engines/reconciliation.engine.js';
import { investigate, type InvestigatedFinding } from '../agents/audit.investigation.js';
import { snapshotToCsv } from '../services/csv-export.service.js';
import type { ReconciliationInput, ReconciliationSnapshot } from '../../../shared/types/reconciliation.js';
import { DEMO_CASES } from '../config/demo-data.js';
import { extractFromBuffer, type ExtractionResult } from '../services/document-reader.service.js';
import { validateUpload, upload, MAX_FILE_SIZE } from '../services/upload.service.js';
import type { DocumentRole } from '../../../shared/types/reconciliation.js';
import { ALL_ROLES, EXTRA_ROLES } from '../engines/roles.js';
const isRole = (value: unknown): value is DocumentRole => typeof value === 'string' && (ALL_ROLES as string[]).includes(value);
import { observationFromLine, comparePrices, PRICE_RULE_VERSION, type PriceObservation } from '../agents/intelligence.price.js';
import { startTask, logTool, finishTask, listTasks } from '../services/agent-task-log.service.js';
import { idempotent } from '../services/idempotency.service.js';
import { chatJson, ilmuConfig, IlmuError } from '../services/ilmu.service.js';
import { suggestPairings } from '../agents/document.pairing.js';
import { BRANCH_WINDOW_DAYS, compareBranches } from '../agents/intelligence.branches.js';
import { buildDashboard, buildReport } from '../services/dashboard.service.js';
import { LANGUAGES, narrativePrompt, narrativeSystemPrompt, NarrativeRejected, validateNarrative, type Language } from '../agents/audit.narrative.js';
import { insightsPrompt, insightsSystemPrompt, InsightsRejected, priceFacts, validateInsights } from '../agents/intelligence.insights.js';
import type { AgentType } from '../services/agent-task-log.service.js';

/**
 * Reconciliation API (implementation-contract.md §5).
 * The published contract for these routes is docs/openapi.json.
 * Writes accept an optional Idempotency-Key (see idempotency.service.ts) and
 * record writes carry expectedRevision; a stale revision returns 409 REVISION_CONFLICT.
 */
const router = Router();
// Express 4 does not catch errors from async handlers; pass them to the error handler.
for (const method of ['get', 'post', 'patch'] as const) {
  const register = router[method].bind(router) as (path: string, ...handlers: RequestHandler[]) => Router;
  (router as unknown as Record<string, unknown>)[method] = (path: string, ...handlers: RequestHandler[]) => register(path, ...handlers.map((handler) =>
    ((req, res, next) => { Promise.resolve(handler(req, res, next)).catch(next); }) as RequestHandler));
}
type ExtractionSummary = Pick<ExtractionResult, 'documentNumber' | 'poReference' | 'documentDate' | 'missingFields' | 'needsManualReview' | 'source'> & {
  lineCount: number;
  error?: string;
};

export interface StoredReconciliation {
  id: string;
  branchId: string;
  supplierId: string;
  status: 'extracting' | 'input_review' | 'auditing' | 'finance_review' | 'approved' | 'on_hold' | 'failed';
  revision: number;
  inputVersion: number;
  input: ReconciliationInput | null;
  snapshot: ReconciliationSnapshot | null;
  ruleVersion: string;
  extraction: Partial<Record<DocumentRole, ExtractionSummary>>;
  createdAt: string;
  /** Audit Agent output for the current snapshot (audit_run equivalent). */
  auditRunId?: string;
  investigatedFindings?: InvestigatedFinding[];
  blockers?: string[];
  /** Finance review bound to the current audit run. */
  review?: { decision: 'approve' | 'hold'; reviewedBy: string; reviewedByUserId?: string; decidedAt: string; note?: string; findingDecisions: Array<{ productKey: string; type: string; status: string; note?: string }> } | null;
  /** Per-document line provenance from extraction. */
  lineEvidence?: Record<string, Array<{ lineNumber: number; sourcePage: number; sourceText: string }>>;
  /** Original uploaded files for authorized preview. */
  files?: Partial<Record<DocumentRole, { buffer: Buffer; mimetype: string; originalname: string }>>;
  /** Append-only field correction history (input_changes equivalent). */
  inputChanges?: Array<{ at: string; changedBy: string; role: string; lineNumber: number; field: string; oldValue: string | null; newValue: string; reason?: string }>;
  /** Confirmed packaging conversions (finance-approved). */
  conversions?: Record<string, { numerator: string; denominator: string; fromUnit: string; toUnit: string; confirmedBy: string }>;
}

const nextId = randomUUID;
function findReconciliation(id: string) {
  return workspace().reconciliation(id);
}

function isoPurchaseDate(value: string | null | undefined) {
  if (!value) return null;
  const dayFirst = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const iso = dayFirst ? [dayFirst[3], dayFirst[2].padStart(2, '0'), dayFirst[1].padStart(2, '0')].join('-') : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(iso + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

function error(res: Response, status: number, code: string, message: string, details?: unknown) {
  return res.status(status).json({ error: { code, message, requestId: res.locals.requestId, ...(details ? { details } : {}) } });
}

/**
 * The name a change is recorded under. A signed-in person is recorded by their account name, whatever
 * the request says; the workspace owner and demo visitors type the name (the field the request names).
 */
function signedName(value: unknown) {
  const actor = workspace().actor;
  if (actor.kind === 'user') return actor.name;
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null;
}

/** Only finance and admins approve, hold or confirm packaging conversions. */
function financeOnly(res: Response) {
  if (workspace().actor.role !== 'branch_manager') return false;
  error(res, 403, 'FORBIDDEN', 'Only finance can do this. Ask a finance colleague to review this invoice.');
  return true;
}

/** Rejects a write that was prepared against an older version of the record. */
function revisionMismatch(res: Response, rec: StoredReconciliation, expectedRevision: unknown, required: boolean, action: string) {
  if (expectedRevision === undefined && !required) return false;
  if (!Number.isInteger(expectedRevision) || (expectedRevision as number) < 1) {
    error(res, 400, 'VALIDATION_ERROR', 'expectedRevision must be the record revision you last read');
    return true;
  }
  if (expectedRevision !== rec.revision) {
    error(res, 409, 'REVISION_CONFLICT', `This record changed since you read it. Refresh before ${action}.`,
      { currentRevision: rec.revision, currentStatus: rec.status });
    return true;
  }
  return false;
}

function recalculate(rec: StoredReconciliation, input: ReconciliationInput) {
  const snapshot = reconcile(input, rec.conversions);
  for (const finding of snapshot.findings) {
    for (const field of finding.evidence) {
      const source = rec.lineEvidence?.[field.role]?.find((entry) => entry.lineNumber === field.lineNumber);
      if (source) {
        field.sourcePage = source.sourcePage;
        field.sourceText = source.sourceText;
      }
    }
  }
  return snapshot;
}

function clearAudit(rec: StoredReconciliation) {
  rec.auditRunId = undefined;
  rec.investigatedFindings = undefined;
  rec.blockers = undefined;
  rec.review = null;
  rec.status = 'input_review';
}

async function extractDocuments(rec: StoredReconciliation) {
  const input = rec.input ?? { poLines: [], doLines: [], invoiceLines: [] };
  const evidence = rec.lineEvidence ?? {};
  const task = startTask('document', rec.id, rec.inputVersion);
  let failed = false;
  for (const role of ALL_ROLES) {
    const file = rec.files?.[role];
    const previous = rec.extraction[role];
    if (!file || (previous && !previous.error)) continue;
    try {
      const result = await extractFromBuffer(file.buffer, role, file.mimetype);
      const { documentNumber, poReference, documentDate, missingFields, needsManualReview, source } = result;
      rec.extraction[role] = { documentNumber, poReference, documentDate, missingFields, needsManualReview, source, lineCount: result.lines.length };
      input[`${role}Lines`] = result.lines;
      evidence[role] = result.lineEvidence;
      logTool(task, 'read_document()', { role, source, lineCount: result.lines.length, needsManualReview });
    } catch {
      failed = true;
      const message = 'Document processing failed. Check the file and local OCR configuration.';
      rec.extraction[role] = { documentNumber: null, poReference: null, documentDate: null, missingFields: ['lineItems'], needsManualReview: true, source: 'manual_review', lineCount: 0, error: message };
      logTool(task, 'read_document()', { role, message }, 'failed');
    }
  }
  rec.input = input;
  rec.lineEvidence = evidence;
  rec.snapshot = recalculate(rec, input);
  rec.status = failed ? 'failed' : 'input_review';
  finishTask(task, failed ? 'failed' : 'completed', failed ? 'One or more files need to be retried.' : undefined);
}

// GET /demo-cases — fixed acceptance dataset for the frontend simulator.
router.get('/demo-cases', async (_req, res) => {
  res.json({ cases: DEMO_CASES.map(({ id, name, expectation }) => ({ id, name, expectation })) });
});

// POST /demo-cases/:id/reconcile — run the engine on a fixed sample.
router.post('/demo-cases/:id/reconcile', async (req, res) => {
  const demo = DEMO_CASES.find((c) => c.id === req.params.id);
  if (!demo) return error(res, 404, 'NOT_FOUND', `Unknown demo case "${req.params.id}"`);
  const snapshot = reconcile(demo.input);
  res.json({
    caseId: demo.id,
    expectation: demo.expectation,
    ruleVersion: RULE_VERSION,
    snapshot,
  });
});

// POST /reconcile — run the engine on caller-provided structured input.
router.post('/reconcile', async (req, res) => {
  const input = req.body as ReconciliationInput;
  if (!input?.poLines || !input?.doLines || !input?.invoiceLines) {
    return error(res, 400, 'VALIDATION_ERROR', 'poLines, doLines and invoiceLines are required');
  }
  res.json({ ruleVersion: RULE_VERSION, snapshot: reconcile(input) });
});

// POST /reconciliations — multipart upload of PO/DO/invoice (Document Agent entry).
router.post('/reconciliations', upload.fields([
  { name: 'po', maxCount: 1 },
  { name: 'do', maxCount: 1 },
  { name: 'invoice', maxCount: 1 },
  ...EXTRA_ROLES.map((name) => ({ name, maxCount: 1 })),
]), idempotent, async (req, res) => {
  const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
  const provided = Object.entries(files);
  if (provided.length === 0) {
    return error(res, 400, 'VALIDATION_ERROR', 'Upload at least one document under fields: po, do, invoice');
  }
  for (const [role, [file]] of provided) {
    const check = validateUpload(role, file);
    if (!check.ok) return error(res, 400, 'FILE_REJECTED', `${file.originalname}: ${check.reason}`);
  }

  const id = nextId();
  const demo = workspace().mode === 'demo';
  // Demo mode files uploads under a sample branch and supplier unless the request names them.
  const given = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);
  const branchId = demo ? given(req.body?.branchId) ?? 'branch-subang' : req.body?.branchId;
  const supplierId = demo ? given(req.body?.supplierId) ?? 'supplier-a' : req.body?.supplierId;
  if ([branchId, supplierId].some((value) => typeof value !== 'string' || !value.trim() || value.length > 80)) {
    return error(res, 400, 'VALIDATION_ERROR', 'Enter the branch and supplier codes');
  }
  if (!workspace().sees(branchId)) return error(res, 403, 'FORBIDDEN', 'You can check deliveries only for your own branches');
  const rec: StoredReconciliation = {
    id, branchId: branchId.trim(), supplierId: supplierId.trim(), status: 'extracting', revision: 1, inputVersion: 1, input: null, snapshot: null,
    ruleVersion: RULE_VERSION, extraction: {}, createdAt: new Date().toISOString(), inputChanges: [],
    files: Object.fromEntries(provided.map(([role, [file]]) => [
      role, { buffer: file.buffer, mimetype: file.mimetype, originalname: file.originalname },
    ])),
  };
  workspace().add(rec);
  await extractDocuments(rec);
  res.status(202).json({ reconciliationId: id, status: rec.status, revision: rec.revision, ruleVersion: rec.ruleVersion, extraction: rec.extraction, snapshot: rec.snapshot });
});

router.get('/reconciliations', async (_req, res) => {
  const records = await workspace().recent(30);
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ records });
});

// GET /reconciliations/:id
router.get('/reconciliations/:id', async (req, res) => {
  const rec = await findReconciliation(req.params.id);
  if (!rec) return error(res, 404, 'NOT_FOUND', `Reconciliation ${req.params.id} not found`);
  res.json({
    id: rec.id,
    branchId: rec.branchId,
    supplierId: rec.supplierId,
    status: rec.status,
    revision: rec.revision,
    inputVersion: rec.inputVersion,
    input: rec.input,
    snapshot: rec.snapshot,
    ruleVersion: rec.ruleVersion,
    extraction: rec.extraction,
    lineEvidence: rec.lineEvidence,
    inputChanges: rec.inputChanges,
    conversions: rec.conversions,
    review: rec.review,
    auditRunId: rec.auditRunId,
    findings: rec.investigatedFindings,
    blockers: rec.blockers,
    createdAt: rec.createdAt,
    duplicateWarnings: await workspace().duplicateWarnings(rec),
  });
});

// GET /reconciliations/:id/documents/:role/preview — authorized original file.
// Files are never served by storage path; role is validated against the record.
router.get('/reconciliations/:id/documents/:role/preview', async (req, res) => {
  const rec = await findReconciliation(req.params.id);
  if (!rec) return error(res, 404, 'NOT_FOUND', `Reconciliation ${req.params.id} not found`);
  const role = req.params.role;
  if (!isRole(role)) return error(res, 404, 'NOT_FOUND', 'Unknown document role');
  const file = (await workspace().loadFiles(rec))[role];
  if (!file) return error(res, 404, 'NOT_FOUND', `No ${req.params.role} document on this record`);
  res.setHeader('Content-Type', file.mimetype);
  res.setHeader('Content-Disposition', `inline; filename="${req.params.role}.${file.mimetype === 'application/pdf' ? 'pdf' : file.mimetype === 'image/png' ? 'png' : 'jpg'}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(file.buffer);
});

// PATCH /reconciliations/:id/inputs — correct extraction fields.
// Original values are never overwritten: every change appends to inputChanges
// and bumps inputVersion so audit runs reference the exact corrected data.
router.patch('/reconciliations/:id/inputs', idempotent, async (req, res) => {
  const rec = await findReconciliation(req.params.id);
  if (!rec) return error(res, 404, 'NOT_FOUND', `Reconciliation ${req.params.id} not found`);
  if (revisionMismatch(res, rec, req.body?.expectedRevision, true, 'editing')) return;
  if (!rec.input) return error(res, 409, 'NO_VALID_INPUT', 'No extracted input to correct');
  if (rec.status === 'approved') return error(res, 409, 'READ_ONLY', 'Approved reconciliations are read-only');
  const { changedBy, changes } = req.body as {
    changedBy?: string;
    expectedRevision?: number;
    changes?: Array<{ role: DocumentRole; lineNumber: number; field: 'quantity' | 'unitPrice' | 'netAmount' | 'unit' | 'rawName' | 'productId'; value: string | null; reason?: string }>;
  };
  const changer = signedName(changedBy);
  if (!changer) return error(res, 400, 'VALIDATION_ERROR', 'changedBy is required');
  if (!Array.isArray(changes) || changes.length === 0) {
    return error(res, 400, 'VALIDATION_ERROR', 'changes array is required');
  }
  // productId sets the product a line is matched as, e.g. after finance confirms a pairing suggestion.
  const allowedFields = new Set(['quantity', 'unitPrice', 'netAmount', 'unit', 'rawName', 'productId']);
  const nextInput = structuredClone(rec.input);
  const history: NonNullable<StoredReconciliation['inputChanges']> = [];
  const applied: string[] = [];
  for (const change of changes) {
    if (!change || !isRole(change.role) || !allowedFields.has(change.field)) {
      return error(res, 400, 'VALIDATION_ERROR', 'Invalid document role or field');
    }
    const lines = nextInput[`${change.role}Lines` as 'poLines' | 'doLines' | 'invoiceLines'];
    const line = lines?.find((l) => l.lineNumber === change.lineNumber);
    if (!line) return error(res, 404, 'NOT_FOUND', `${change.role} line ${change.lineNumber} not found`);
    if (change.value !== null && (typeof change.value !== 'string' || !change.value.trim())) {
      return error(res, 400, 'VALIDATION_ERROR', 'Use a non-empty string or null for a field correction');
    }
    if (change.field === 'rawName' && change.value === null) {
      return error(res, 400, 'VALIDATION_ERROR', 'A product name is required');
    }
    if (change.value !== null && change.value.length > 200) {
      return error(res, 400, 'VALIDATION_ERROR', 'Use at most 200 characters for a field correction');
    }
    if (change.value !== null && !['unit', 'rawName', 'productId'].includes(change.field) && !/^\d+(?:\.\d+)?$/.test(change.value)) {
      return error(res, 400, 'VALIDATION_ERROR', `${change.field} must be a non-negative decimal`);
    }
    const oldValue = (line as unknown as Record<string, string | null>)[change.field] ?? null;
    (line as unknown as Record<string, string | null>)[change.field] = change.value;
    history.push({
      at: new Date().toISOString(),
      changedBy: changer,
      role: change.role,
      lineNumber: change.lineNumber,
      field: change.field,
      oldValue,
      newValue: String(change.value ?? ''),
      reason: change.reason,
    });
    applied.push(`${change.role}#${change.lineNumber}.${change.field}`);
  }
  const snapshot = recalculate(rec, nextInput);
  rec.input = nextInput;
  rec.inputChanges = [...(rec.inputChanges ?? []), ...history];
  rec.inputVersion += 1;
  rec.revision += 1;
  rec.snapshot = snapshot;
  clearAudit(rec);
  res.json({
    reconciliationId: rec.id,
    status: rec.status,
    revision: rec.revision,
    inputVersion: rec.inputVersion,
    applied,
    changes: rec.inputChanges,
    snapshot: rec.snapshot,
  });
});

// POST /reconciliations/:id/conversions — finance confirms a packaging
// conversion (e.g. 1 CTN = 12 BTL). Confirmed conversions let the engine
// compare lines that were previously flagged UNIT_MISMATCH.
router.post('/reconciliations/:id/conversions', idempotent, async (req, res) => {
  const rec = await findReconciliation(req.params.id);
  if (!rec) return error(res, 404, 'NOT_FOUND', `Reconciliation ${req.params.id} not found`);
  if (revisionMismatch(res, rec, req.body?.expectedRevision, true, 'editing')) return;
  if (rec.status === 'approved') return error(res, 409, 'READ_ONLY', 'Approved reconciliations are read-only');
  if (financeOnly(res)) return;
  const { productKey, fromUnit, toUnit, numerator, denominator } = req.body as {
    productKey?: string; fromUnit?: string; toUnit?: string; numerator?: string; denominator?: string; confirmedBy?: string;
  };
  const confirmedBy = signedName(req.body?.confirmedBy) ?? undefined;
  if (!productKey || !fromUnit || !toUnit || !numerator || !denominator || !confirmedBy ||
      [productKey, fromUnit, toUnit, numerator, denominator, confirmedBy].some((value) => typeof value !== 'string' || !value.trim())) {
    return error(res, 400, 'VALIDATION_ERROR', 'productKey, fromUnit, toUnit, numerator, denominator, confirmedBy are required');
  }
  if (!/^[1-9]\d{0,14}$/.test(numerator) || !/^[1-9]\d{0,14}$/.test(denominator) || fromUnit.toUpperCase() === toUnit.toUpperCase()) {
    return error(res, 400, 'VALIDATION_ERROR', 'Use positive whole-number proportions and two different units');
  }
  rec.conversions = { ...rec.conversions, [productKey]: { numerator, denominator, fromUnit: fromUnit.toUpperCase(), toUnit: toUnit.toUpperCase(), confirmedBy } };
  rec.inputVersion += 1;
  rec.revision += 1;
  if (rec.input) rec.snapshot = recalculate(rec, rec.input);
  clearAudit(rec);
  res.json({ reconciliationId: rec.id, revision: rec.revision, conversions: rec.conversions, snapshot: rec.snapshot });
});

// POST /reconciliations/:id/pairing-suggestions — Document Agent asks ILMU which PO line each
// unmatched DO or invoice line is. Read-only for the record: finance applies a suggestion with
// PATCH /inputs (field productId). Only line names, quantities and units are sent, never prices.
router.post('/reconciliations/:id/pairing-suggestions', async (req, res) => {
  const rec = await findReconciliation(req.params.id);
  if (!rec) return error(res, 404, 'NOT_FOUND', `Reconciliation ${req.params.id} not found`);
  if (!rec.input || rec.status === 'extracting' || rec.status === 'failed') {
    return error(res, 409, 'NO_VALID_INPUT', 'Finish document extraction before asking for pairings');
  }
  if (rec.status === 'approved') return error(res, 409, 'READ_ONLY', 'Approved reconciliations are read-only');
  const input = rec.input;
  await withIlmu(res, 'document', rec.id, rec.inputVersion, 'suggest_product_pairings()', async (config) => {
    let model = config.model;
    const result = await suggestPairings(input, async (system, user) => {
      const reply = await chatJson(config, system, user);
      model = reply.model;
      return reply.data;
    });
    return { summary: { model, unmatchedLines: result.candidates, suggestions: result.suggestions.length },
      body: { reconciliationId: rec.id, revision: rec.revision, model, unmatchedLines: result.candidates, suggestions: result.suggestions } };
  });
});

/**
 * Asks once more when a reply is rejected (incomplete, not JSON, or a figure the engine did not
 * calculate): such replies are occasional, and a second answer is usually usable. Only the shape of
 * a rejected reply is logged, never its text.
 */
async function askValidated<T>(config: NonNullable<ReturnType<typeof ilmuConfig>>, system: string, user: string, validate: (data: unknown) => T) {
  for (let attempt = 1; ; attempt++) {
    try {
      const reply = await chatJson(config, system, user, 3000);
      try {
        return { value: validate(reply.data), model: reply.model, attempts: attempt };
      } catch (rejected) {
        const keys = reply.data && typeof reply.data === 'object' ? Object.keys(reply.data).join(',') : typeof reply.data;
        console.warn(`[ilmu] reply rejected (attempt ${attempt}, keys: ${keys}): ${(rejected as Error).message}`);
        throw rejected;
      }
    } catch (err) {
      const retry = attempt < 2 && (err instanceof NarrativeRejected || err instanceof InsightsRejected || (err instanceof IlmuError && /not JSON|empty reply/.test(err.message)));
      if (!retry) throw err;
    }
  }
}

function language(value: unknown, res: Response): Language | null {
  if (value === undefined) return 'en';
  if (typeof value === 'string' && Object.hasOwn(LANGUAGES, value)) return value as Language;
  error(res, 400, 'VALIDATION_ERROR', 'language must be one of: ' + Object.keys(LANGUAGES).join(', '));
  return null;
}

/**
 * Runs one ILMU-backed agent step with the task log. A missing key answers 503 AI_NOT_CONFIGURED,
 * an ILMU failure or a rejected reply answers 503 AI_UNAVAILABLE; the rest of the workflow is unaffected.
 * Error responses are not saved, so a failed task stays out of the stored log; the server log keeps it.
 */
async function withIlmu(res: Response, agent: AgentType, reconciliationId: string | null, inputVersion: number | null, tool: string,
  work: (config: NonNullable<ReturnType<typeof ilmuConfig>>) => Promise<{ summary: Record<string, unknown>; body: unknown }>) {
  const config = ilmuConfig();
  if (!config) return error(res, 503, 'AI_NOT_CONFIGURED', 'AI is not set up on this server (ILMU_API_KEY)');
  const task = startTask(agent, reconciliationId, inputVersion);
  try {
    const { summary, body } = await work(config);
    logTool(task, tool, summary);
    finishTask(task, 'completed');
    return res.json(body);
  } catch (err) {
    const known = err instanceof IlmuError || err instanceof NarrativeRejected || err instanceof InsightsRejected;
    const message = known ? (err as Error).message : 'The AI step failed';
    if (!known) console.error(err);
    logTool(task, tool, { model: config.model, message }, 'failed');
    finishTask(task, 'failed', message);
    console.warn(`[ilmu] ${tool} failed${reconciliationId ? ' for ' + reconciliationId : ''}: ${message}`);
    return error(res, 503, 'AI_UNAVAILABLE', message);
  }
}

// POST /reconciliations/:id/audit-narrative — Audit Agent drafts an explanation of each finding and
// a message to the supplier from the current audit run. Draft only: nothing is saved or decided.
router.post('/reconciliations/:id/audit-narrative', async (req, res) => {
  const rec = await findReconciliation(req.params.id);
  if (!rec) return error(res, 404, 'NOT_FOUND', `Reconciliation ${req.params.id} not found`);
  const lang = language(req.body?.language, res);
  if (!lang) return;
  if (!rec.auditRunId || !rec.snapshot || !rec.investigatedFindings) return error(res, 409, 'NO_SNAPSHOT', 'Run the audit before asking for a write-up');
  const base = { reconciliationId: rec.id, auditRunId: rec.auditRunId, language: lang };
  if (rec.investigatedFindings.length === 0) return res.json({ ...base, model: null, narrative: null, reason: 'The audit found no differences to explain.' });
  const context = {
    supplierId: rec.supplierId,
    documents: { po: rec.extraction.po?.documentNumber ?? null, do: rec.extraction.do?.documentNumber ?? null, invoice: rec.extraction.invoice?.documentNumber ?? null,
      ...Object.fromEntries(EXTRA_ROLES.filter((role) => rec.extraction[role]).map((role) => [role, rec.extraction[role]?.documentNumber ?? null])) },
    snapshot: rec.snapshot, findings: rec.investigatedFindings,
  };
  await withIlmu(res, 'audit', rec.id, rec.inputVersion, 'draft_audit_narrative()', async (config) => {
    const reply = await askValidated(config, narrativeSystemPrompt(lang), narrativePrompt(context, lang), (data) => validateNarrative(data, context));
    return { summary: { model: reply.model, language: lang, findings: reply.value.findings.length, attempts: reply.attempts },
      body: { ...base, model: reply.model, narrative: reply.value } };
  });
});

// POST /reconciliations/:id/reconcile — run audit on current stored input.
router.post('/reconciliations/:id/reconcile', idempotent, async (req, res) => {
  const rec = await findReconciliation(req.params.id);
  if (!rec) return error(res, 404, 'NOT_FOUND', `Reconciliation ${req.params.id} not found`);
  if (revisionMismatch(res, rec, req.body?.expectedRevision, false, 'running the audit')) return;
  if (!rec.input || rec.status === 'extracting' || rec.status === 'failed') {
    return error(res, 409, 'NO_VALID_INPUT', 'Finish document extraction before running the audit');
  }
  if (rec.status === 'approved') return error(res, 409, 'READ_ONLY', 'Approved reconciliations are read-only; create a new record for corrected invoices');
  const snapshot = recalculate(rec, rec.input);
  rec.snapshot = snapshot;
  rec.ruleVersion = RULE_VERSION;
  rec.auditRunId = randomUUID();
  const report = investigate(snapshot, rec.input);
  rec.investigatedFindings = report.findings;
  rec.blockers = report.blockers;
  const task = startTask('audit', rec.id, rec.inputVersion);
  logTool(task, 'run_three_way_matching()', { findings: report.findings.length });
  for (const finding of report.findings) {
    for (const step of finding.investigation) {
      logTool(task, step.tool, { productKey: finding.productKey, inconclusive: step.inconclusive ?? false });
    }
  }
  finishTask(task, 'completed');
  rec.review = null; // new snapshot invalidates any prior review
  rec.status = 'finance_review';
  rec.revision += 1;
  res.json({
    reconciliationId: rec.id,
    status: rec.status,
    revision: rec.revision,
    auditRunId: rec.auditRunId,
    ruleVersion: rec.ruleVersion,
    blockers: rec.blockers,
    snapshot,
    findings: rec.investigatedFindings,
  });
});

// POST /reconciliations/:id/reviews — finance decision bound to the current audit run.
router.post('/reconciliations/:id/reviews', idempotent, async (req, res) => {
  const rec = await findReconciliation(req.params.id);
  if (!rec) return error(res, 404, 'NOT_FOUND', `Reconciliation ${req.params.id} not found`);
  if (revisionMismatch(res, rec, req.body?.expectedRevision, true, 'reviewing')) return;
  if (rec.status !== 'finance_review') return error(res, 409, 'INVALID_STATE', `Cannot review a reconciliation in status "${rec.status}"`);
  const { auditRunId, decision, reviewedBy, note, findingDecisions, receiptConfirmed } = req.body as {
    auditRunId?: string;
    decision?: 'approve' | 'hold';
    reviewedBy?: string;
    note?: string;
    receiptConfirmed?: boolean;
    findingDecisions?: Array<{ productKey: string; type: string; status: string; note?: string }>;
  };
  if (!decision || !['approve', 'hold'].includes(decision)) {
    return error(res, 400, 'VALIDATION_ERROR', 'decision must be "approve" or "hold"');
  }
  if (financeOnly(res)) return;
  const reviewer = signedName(reviewedBy);
  if (!reviewer) return error(res, 400, 'VALIDATION_ERROR', 'reviewedBy is required');
  if (note !== undefined && typeof note !== 'string') return error(res, 400, 'VALIDATION_ERROR', 'note must be text');
  // Optimistic concurrency: review must target the current snapshot.
  if (auditRunId !== rec.auditRunId) {
    return error(res, 409, 'STALE_AUDIT_RUN', 'Review references an outdated audit run; refresh and resubmit against the current snapshot');
  }
  const findings = rec.investigatedFindings ?? [];
  const decisions = findingDecisions ?? [];
  if (!Array.isArray(decisions) || decisions.some((fd) =>
    !fd || !['confirmed', 'needs_information', 'explained', 'hold'].includes(fd.status) ||
    !findings.some((f) => f.productKey === fd.productKey && f.type === fd.type)
  ) || new Set(decisions.map((fd) => JSON.stringify([fd.productKey, fd.type]))).size !== decisions.length) {
    return error(res, 400, 'VALIDATION_ERROR', 'Each decision must identify a unique finding and valid status');
  }

  if (decision === 'approve') {
    const hardBlockers = ['UNIT_MISMATCH', 'MISSING_DELIVERY_EVIDENCE', 'CALCULATION_MISMATCH'];
    // A difference a credit note settles in full needs no explanation.
    const credited = (f: InvestigatedFinding) => f.remainingAmount === '0.00';
    const unresolved = findings.filter((f) => hardBlockers.includes(f.type) || !credited(f) && !decisions.some((entry) =>
      entry.productKey === f.productKey && entry.type === f.type && entry.status === 'explained' &&
      typeof entry.note === 'string' && entry.note.trim().length > 0,
    ));
    if (!rec.input || !rec.snapshot?.comparableLineCount || rec.snapshot.unmatchedLines.length > 0 || unresolved.length > 0) {
      return error(res, 409, 'UNRESOLVED_FINDINGS', 'Complete missing evidence and explain every finding before approval', {
        unresolved: unresolved.map((f) => `${f.type}:${f.productKey}`),
      });
    }
    const { po, do: delivery, invoice } = rec.extraction;
    const extras = EXTRA_ROLES.filter((role) => rec.extraction[role]).map((role) => rec.extraction[role]);
    if ([po, delivery, invoice, ...extras].some((doc) => !doc?.documentNumber || doc.error ||
        doc.missingFields.some((field) => /^page\d+\.readableText$/.test(field)))) {
      return error(res, 409, 'DOCUMENT_EVIDENCE_MISSING', 'Verify the identifiers and readable pages on all the documents');
    }
    if ([delivery?.poReference, invoice?.poReference, ...extras.map((doc) => doc?.poReference)].some((reference) => reference && reference !== po?.documentNumber)) {
      return error(res, 409, 'PO_REFERENCE_MISMATCH', 'A document references a different purchase order');
    }
    if (receiptConfirmed !== true) return error(res, 409, 'RECEIPT_UNCONFIRMED', 'Confirm the signed delivery order before approval');
    const alreadyApproved = await workspace().invoiceApproved(rec.supplierId, invoice?.documentNumber, rec.id);
    if (alreadyApproved) return error(res, 409, 'DUPLICATE_INVOICE', 'This supplier invoice has already been approved');
  }

  rec.review = { decision, reviewedBy: reviewer, ...(workspace().actor.userId ? { reviewedByUserId: workspace().actor.userId! } : {}), decidedAt: new Date().toISOString(), note, findingDecisions: decisions };
  rec.status = decision === 'approve' ? 'approved' : 'on_hold';
  rec.revision += 1;

  // Intelligence Agent trigger: on approval, comparable invoice lines become
  // price observations and the agent checks them against approved history
  // (blueprint §7.7). Disputed/decided-as-explained lines are excluded from
  // formal history unless finance explicitly explained them.
  let intelligenceResult: unknown = null;
  const purchaseDate = isoPurchaseDate(rec.extraction.invoice?.documentDate);
  if (decision === 'approve' && rec.input && purchaseDate) {
    const priceHistory = await workspace().priceHistory();
    const task = startTask('intelligence', rec.id, rec.inputVersion);
    try {
      logTool(task, 'get_verified_price_history()', { approvedObservations: priceHistory.length });
      const comparisons: Array<{ productKey: string; comparison: unknown; accepted: boolean }> = [];
      for (const line of rec.input.invoiceLines) {
        const deciding = (findingDecisions ?? []).find((fd) => fd.productKey === (line.productId ?? line.rawName));
        // Lines still marked confirmed (disputed) never enter price history.
        if (deciding?.status === 'confirmed') continue;
        const obs = observationFromLine(line, {
          observationId: randomUUID(),
          sourceLineId: `${rec.id}-L${line.lineNumber}`,
          branchId: rec.branchId,
          supplierId: rec.supplierId,
          purchaseDate,
          isDemo: workspace().mode === 'demo',
        });
        if (!obs) continue;
        // Dedupe: same approved invoice line recorded once (contract §3).
        if (priceHistory.some((o) => o.sourceLineId === obs.sourceLineId)) continue;
        priceHistory.push(obs);
        logTool(task, 'compare_prices()', { productKey: obs.productKey, latest: obs.unitPrice });
        const comparison = comparePrices(obs, priceHistory.filter((o) => o.observationId !== obs.observationId));
        comparisons.push({ productKey: obs.productKey, comparison, accepted: true });
      }
      finishTask(task, 'completed');
      intelligenceResult = { priceRuleVersion: PRICE_RULE_VERSION, comparisons };
    } catch (err) {
      finishTask(task, 'failed', String((err as Error).message ?? err));
      intelligenceResult = { priceRuleVersion: PRICE_RULE_VERSION, failed: true, error: String((err as Error).message ?? err) };
    }
  }
  if (decision === 'approve' && !purchaseDate) {
    intelligenceResult = { priceRuleVersion: PRICE_RULE_VERSION, comparisons: [], reason: 'Invoice date could not be verified' };
  }

  res.json({
    reconciliationId: rec.id,
    status: rec.status,
    revision: rec.revision,
    review: rec.review,
    intelligence: intelligenceResult,
  });
});

// GET /agents/runs — Agent Activity Centre execution log (blueprint §9.3).
router.get('/agents/runs', async (req, res) => {
  res.json({ runs: await listTasks(req.query.reconciliationId as string | undefined) });
});

// GET /intelligence/price-history — approved price observations + comparisons.
router.get('/intelligence/price-history', async (_req, res) => {
  const priceHistory = await workspace().priceHistory();
  const latest = priceHistory.reduce<PriceObservation | null>((acc, o) => {
    if (!acc || o.purchaseDate > acc.purchaseDate) return o;
    return acc;
  }, null);
  const comparison = latest ? comparePrices(latest, priceHistory.filter((o) => o.observationId !== latest.observationId)) : null;
  res.json({ priceRuleVersion: PRICE_RULE_VERSION, observations: priceHistory, latestComparison: comparison });
});

// GET /dashboard — month and branch figures, a six-month trend, what the differences were, and alerts.
router.get('/dashboard', async (req, res) => {
  const ws = workspace();
  const month = typeof req.query.month === 'string' ? req.query.month : undefined;
  const branch = typeof req.query.branch === 'string' ? req.query.branch : undefined;
  res.setHeader('Cache-Control', 'private, no-store');
  res.json(buildDashboard(await ws.dashboardChecks(), await ws.priceHistory(), { month, branch }));
});

// GET /reports/monthly — one month's checks with totals, by branch and by supplier.
router.get('/reports/monthly', async (req, res) => {
  const month = typeof req.query.month === 'string' ? req.query.month : undefined;
  const branch = typeof req.query.branch === 'string' ? req.query.branch : undefined;
  res.setHeader('Cache-Control', 'private, no-store');
  res.json(buildReport(await workspace().dashboardChecks(), { month, branch }));
});

// GET /intelligence/branch-prices — the same product's latest approved price per branch, with an
// estimated saving at the lowest branch price, beside what the checks actually recovered.
router.get('/intelligence/branch-prices', async (_req, res) => {
  const ws = workspace();
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({
    priceRuleVersion: PRICE_RULE_VERSION,
    windowDays: BRANCH_WINDOW_DAYS,
    comparisons: compareBranches(await ws.priceHistory()),
    results: await ws.results(),
  });
});

// POST /intelligence/insights — Intelligence Agent writes purchasing analysis and negotiation points
// from price facts computed over approved observations. The facts are returned with the text.
router.post('/intelligence/insights', async (req, res) => {
  const lang = language(req.body?.language, res);
  if (!lang) return;
  const facts = priceFacts(await workspace().priceHistory());
  if (facts.length === 0) return res.json({ language: lang, model: null, facts, insights: null, reason: 'No approved prices yet. Approve an invoice first.' });
  await withIlmu(res, 'intelligence', null, null, 'write_price_insights()', async (config) => {
    const reply = await askValidated(config, insightsSystemPrompt(lang), insightsPrompt(facts), (data) => validateInsights(data, facts));
    return { summary: { model: reply.model, language: lang, facts: facts.length, items: reply.value.items.length, attempts: reply.attempts },
      body: { language: lang, model: reply.model, facts, insights: reply.value } };
  });
});

// GET /reconciliations/:id/export — CSV of the audited snapshot + decisions.
// Export implies a completed audit run; a raw upload is not an audit result.
router.get('/reconciliations/:id/export', async (req, res) => {
  const rec = await findReconciliation(req.params.id);
  if (!rec) return error(res, 404, 'NOT_FOUND', `Reconciliation ${req.params.id} not found`);
  if (!rec.auditRunId) return error(res, 409, 'NO_SNAPSHOT', 'Nothing to export yet — run the audit first');
  if (!rec.snapshot) return error(res, 409, 'NO_SNAPSHOT', 'Nothing to export yet — run the audit first');
  const csv = snapshotToCsv(rec.id, rec.snapshot, rec.investigatedFindings ?? [], rec.review ?? null);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${rec.id}-audit.csv"`);
  res.send(csv);
});

// POST /reconciliations/:id/retry — recover a failed record, keeping valid inputs.
router.post('/reconciliations/:id/retry', idempotent, async (req, res) => {
  const rec = await findReconciliation(req.params.id);
  if (!rec) return error(res, 404, 'NOT_FOUND', `Reconciliation ${req.params.id} not found`);
  if (revisionMismatch(res, rec, req.body?.expectedRevision, true, 'retrying')) return;
  if (rec.status !== 'failed') return error(res, 409, 'INVALID_STATE', 'Only failed reconciliations can be retried');
  await workspace().loadFiles(rec);
  rec.status = 'extracting';
  rec.revision += 1;
  await extractDocuments(rec);
  res.json({ reconciliationId: rec.id, status: rec.status, revision: rec.revision, ruleVersion: rec.ruleVersion, extraction: rec.extraction, snapshot: rec.snapshot });
});
export default router;
