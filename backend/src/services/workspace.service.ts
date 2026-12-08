import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Actor, Identify } from './accounts.service.js';
import type { Database, Sql } from './database.service.js';
import type { AgentTask } from './agent-task-log.service.js';
import type { IdempotencyRecord } from './idempotency.service.js';
import type { PriceObservation } from '../agents/intelligence.price.js';
import type { StoredReconciliation } from '../routes/reconciliations.js';
import type { DocumentLine, DocumentRole, ReconciliationInput } from '../../../shared/types/reconciliation.js';
import { ALL_ROLES } from '../engines/roles.js';

/**
 * Per-request unit of work over the business tables (database/migrations/001_core_schema.sql).
 * Routes ask for the records they need; the workspace loads them, tracks what changed, and on a
 * successful response writes the changes in one transaction. Each changed reconciliation is
 * checked against the lock_version it was read with, so two people editing different records
 * never conflict, and a stale write to the same record answers 409 STATE_CONFLICT.
 */

const ROLES: DocumentRole[] = ALL_ROLES;
type Files = NonNullable<StoredReconciliation['files']>;

export class StateConflict extends Error {}
export class DuplicateInvoice extends Error {}

const iso = (value: unknown) => (value instanceof Date ? value : new Date(String(value))).toISOString();
const text = (value: unknown) => (value === null || value === undefined ? null : String(value));
const omitNull = <T extends Record<string, unknown>>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined)) as T;

/** What the dirty check compares: everything except file bytes, which never change after upload. */
function fingerprint(rec: StoredReconciliation) {
  const { files: _files, ...rest } = rec;
  return JSON.stringify(rest);
}

export function normaliseInvoiceNumber(value: string) {
  return value.trim().toUpperCase();
}

/** Ignores punctuation, spaces, case and leading zeros: INV-01001, inv 1001 and INV1001 are alike. */
export function looseInvoiceNumber(value: string) {
  // Letter and digit groups, digits without leading zeros; 2026-001 and 2026/1 match, 20261 does not.
  return (value.toUpperCase().match(/[A-Z]+|\d+/g) ?? []).map((part) => (/^\d/.test(part) ? part.replace(/^0+(?=\d)/, '') : part)).join('|');
}

export interface DashboardCheck {
  id: string;
  createdAt: string;
  status: StoredReconciliation['status'];
  branchId: string;
  supplierId: string;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  snapshot: StoredReconciliation['snapshot'];
}

export interface DuplicateWarning {
  reconciliationId: string;
  reason: 'same_number' | 'similar_number' | 'same_total_and_date';
  status: StoredReconciliation['status'];
  invoiceNumber: string | null;
  invoiceDate: string | null;
  invoiceTotal: string | null;
  branchId: string;
  createdAt: string;
}

interface Loaded {
  rec: StoredReconciliation;
  lockVersion: number;
  print: string;
  changeCount: number;
  auditRunId?: string;
  reviewed: boolean;
  approved: boolean;
}

export class Workspace {
  private loaded = new Map<string, Loaded>();
  private created = new Map<string, StoredReconciliation>();
  private prices?: { list: PriceObservation[]; known: Set<string> };
  private newTasks: AgentTask[] = [];
  private remembered: Array<{ scope: string; record: IdempotencyRecord }> = [];

  constructor(private db: Database, readonly orgId: string, readonly mode: 'demo' | 'workspace', readonly actor: Actor = DEMO_ACTOR) {}

  /** Whether the person asking may see records of this branch. */
  sees(branchCode: string) {
    return this.actor.branches === null || this.actor.branches.some((b) => b.toLowerCase() === branchCode.trim().toLowerCase());
  }

  /** A reconciliation in this workspace, without file bytes (see loadFiles). */
  async reconciliation(id: string): Promise<StoredReconciliation | undefined> {
    if (this.created.has(id)) return this.created.get(id);
    if (this.loaded.has(id)) return this.loaded.get(id)!.rec;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return undefined;
    const found = await loadAggregate(this.db, this.orgId, id);
    // A branch manager sees only their branches; other records read as not found.
    if (!found || !this.sees(found.rec.branchId)) return undefined;
    this.loaded.set(id, { ...found, print: fingerprint(found.rec) });
    return found.rec;
  }

  /** Loads the original files into rec.files, for preview and re-extraction. */
  async loadFiles(rec: StoredReconciliation) {
    if (rec.files) return rec.files;
    const { rows } = await this.db.query<{ role: DocumentRole; mime_type: string; original_name: string; content: Uint8Array }>(
      `select d.role, d.mime_type, d.original_name, f.content from documents d join document_files f using (document_id)
       where d.org_id = $1 and d.reconciliation_id = $2`, [this.orgId, rec.id]);
    const files: Files = {};
    for (const row of rows) files[row.role] = { buffer: Buffer.from(row.content), mimetype: row.mime_type, originalname: row.original_name };
    rec.files = files;
    return files;
  }

  add(rec: StoredReconciliation) {
    this.created.set(rec.id, rec);
  }

  async recent(limit: number) {
    const { rows } = await this.db.query<{ id: string; created_at: Date; status: StoredReconciliation['status']; branch_code: string; supplier_code: string;
      invoice_number: string | null; invoice_total: string | null; net_difference: string | null; roles: string[]; finding_types: string[] }>(
      `select r.reconciliation_id id, r.created_at, r.status, r.branch_code, r.supplier_code,
              (select d.document_number from documents d where d.reconciliation_id = r.reconciliation_id and d.role = 'invoice') invoice_number,
              r.current_snapshot->>'invoiceTotal' invoice_total, r.current_snapshot->>'netDifference' net_difference,
              array(select d.role from documents d where d.reconciliation_id = r.reconciliation_id and d.extraction_error is null
                    order by array_position(array['po','do','invoice'], d.role)) roles,
              array(select f->>'type' from jsonb_array_elements(coalesce(r.current_snapshot->'findings', '[]'::jsonb)) f) finding_types
       from reconciliations r where r.org_id = $1 and ($3::text[] is null or lower(r.branch_code) = any($3::text[]))
       order by r.created_at desc, r.reconciliation_id limit $2`, [this.orgId, limit, this.actor.branches?.map((b) => b.toLowerCase()) ?? null]);
    return rows.map((r) => ({ id: r.id, createdAt: iso(r.created_at), status: r.status, branchId: r.branch_code, supplierId: r.supplier_code,
      invoiceNumber: r.invoice_number, invoiceTotal: r.invoice_total, netDifference: r.net_difference, documents: r.roles, findingTypes: r.finding_types }));
  }

  /** Approved price observations in recording order. Push new ones onto the array; they are saved on commit. */
  async priceHistory(): Promise<PriceObservation[]> {
    if (!this.prices) {
      const { rows } = await this.db.query<Record<string, string | boolean>>(
        `select price_observation_id, source_ref, branch_code, supplier_code, product_key, unit, currency, pricing_basis,
                quantity::text quantity, unit_price::text unit_price, purchase_date::text purchase_date, is_demo
         from price_observations where org_id = $1 order by seq`, [this.orgId]);
      const list = rows.map((r) => ({
        observationId: String(r.price_observation_id), sourceLineId: String(r.source_ref), branchId: String(r.branch_code),
        supplierId: String(r.supplier_code), productKey: String(r.product_key), unit: String(r.unit), currency: String(r.currency),
        pricingBasis: String(r.pricing_basis), quantity: String(r.quantity), unitPrice: String(r.unit_price),
        purchaseDate: String(r.purchase_date), isDemo: Boolean(r.is_demo),
      }));
      this.prices = { list, known: new Set(list.map((o) => o.observationId)) };
    }
    return this.prices.list;
  }

  /** Whether another reconciliation in this workspace already approved this supplier's invoice number. */
  async invoiceApproved(supplierCode: string, invoiceNumber: string | null | undefined, exceptId: string) {
    if (!invoiceNumber) return false;
    const { rows } = await this.db.query(
      `select 1 from approved_invoice_keys k join suppliers s on s.supplier_id = k.supplier_id
       where k.org_id = $1 and lower(s.supplier_code) = lower($2) and k.normalized_invoice_number = $3 and k.reconciliation_id <> $4`,
      [this.orgId, supplierCode.trim(), normaliseInvoiceNumber(invoiceNumber), exceptId]);
    return rows.length > 0;
  }

  /**
   * Other checks in this workspace that may be the same supplier invoice: the same number, a number
   * that differs only in punctuation, spaces, case or leading zeros, or a different number with the
   * same total and date. A warning only; approving the same number twice is blocked elsewhere.
   */
  async duplicateWarnings(rec: StoredReconciliation): Promise<DuplicateWarning[]> {
    const number = rec.extraction.invoice?.documentNumber ?? null;
    const total = rec.snapshot?.invoiceTotal ?? null;
    const date = rec.extraction.invoice?.documentDate ?? null;
    if (!number && !(total && date)) return [];
    const { rows } = await this.db.query<{ id: string; status: StoredReconciliation['status']; created_at: Date; branch_code: string;
      invoice_number: string | null; invoice_date: string | null; invoice_total: string | null }>(
      `select r.reconciliation_id id, r.status, r.created_at, r.branch_code, d.document_number invoice_number, d.document_date invoice_date,
              r.current_snapshot->>'invoiceTotal' invoice_total
       from reconciliations r join documents d on d.reconciliation_id = r.reconciliation_id and d.role = 'invoice'
       where r.org_id = $1 and lower(r.supplier_code) = lower($2) and r.reconciliation_id <> $3
         and ($4::text[] is null or lower(r.branch_code) = any($4::text[]))
       order by r.created_at desc limit 500`,
      [this.orgId, rec.supplierId.trim(), rec.id, this.actor.branches?.map((b) => b.toLowerCase()) ?? null]);
    const warnings: DuplicateWarning[] = [];
    for (const r of rows) {
      let reason: DuplicateWarning['reason'] | null = null;
      if (number && r.invoice_number && normaliseInvoiceNumber(r.invoice_number) === normaliseInvoiceNumber(number)) reason = 'same_number';
      else if (number && r.invoice_number && looseInvoiceNumber(r.invoice_number) === looseInvoiceNumber(number)) reason = 'similar_number';
      else if (total && date && Number(total) > 0 && r.invoice_total === total && r.invoice_date === date) reason = 'same_total_and_date';
      if (reason) warnings.push({ reconciliationId: r.id, reason, status: r.status, invoiceNumber: r.invoice_number, invoiceDate: r.invoice_date,
        invoiceTotal: r.invoice_total, branchId: r.branch_code, createdAt: iso(r.created_at) });
      if (warnings.length === 5) break;
    }
    return warnings;
  }

  /** Money the checks recovered: credit notes on approved invoices, and overcharges on invoices still held. */
  async results() {
    const { rows } = await this.db.query<{ credit_total: string | null; credit_count: string; held_total: string | null; held_count: string }>(
      `select sum((current_snapshot->>'creditTotal')::numeric) filter (where status = 'approved' and current_snapshot ? 'creditTotal')::text credit_total,
              count(*) filter (where status = 'approved' and current_snapshot ? 'creditTotal')::text credit_count,
              sum((current_snapshot->>'netDifference')::numeric) filter (where status = 'on_hold' and (current_snapshot->>'netDifference')::numeric > 0)::text held_total,
              count(*) filter (where status = 'on_hold' and (current_snapshot->>'netDifference')::numeric > 0)::text held_count
       from reconciliations where org_id = $1 and ($2::text[] is null or lower(branch_code) = any($2::text[]))`,
      [this.orgId, this.actor.branches?.map((b) => b.toLowerCase()) ?? null]);
    const r = rows[0];
    const fixed = (v: string | null) => (v === null ? '0.00' : Number(v).toFixed(2));
    return { creditNotes: { total: fixed(r.credit_total), invoices: Number(r.credit_count) }, onHold: { total: fixed(r.held_total), invoices: Number(r.held_count) } };
  }

  /** Every check the person may see, with the figures the dashboard sums (newest first, at most 2,000). */
  async dashboardChecks(): Promise<DashboardCheck[]> {
    const { rows } = await this.db.query<{ id: string; created_at: Date; status: StoredReconciliation['status']; branch_code: string; supplier_code: string;
      invoice_number: string | null; invoice_date: string | null; snapshot: StoredReconciliation['snapshot'] }>(
      `select r.reconciliation_id id, r.created_at, r.status, r.branch_code, r.supplier_code, d.document_number invoice_number,
              d.document_date invoice_date, r.current_snapshot snapshot
       from reconciliations r left join documents d on d.reconciliation_id = r.reconciliation_id and d.role = 'invoice'
       where r.org_id = $1 and ($2::text[] is null or lower(r.branch_code) = any($2::text[]))
       order by r.created_at desc, r.reconciliation_id limit 2000`,
      [this.orgId, this.actor.branches?.map((b) => b.toLowerCase()) ?? null]);
    return rows.map((r) => ({
      id: r.id, createdAt: iso(r.created_at), status: r.status, branchId: r.branch_code, supplierId: r.supplier_code,
      invoiceNumber: r.invoice_number, invoiceDate: r.invoice_date, snapshot: typeof r.snapshot === 'string' ? JSON.parse(r.snapshot) : r.snapshot,
    }));
  }

  addTask(task: AgentTask) {
    this.newTasks.push(task);
  }

  /** Agent runs: for one reconciliation oldest first, otherwise all of them newest first. */
  async tasks(reconciliationId?: string): Promise<AgentTask[]> {
    const { rows } = await this.db.query<Record<string, unknown>>(
      `select t.task_id, t.task_type, t.reconciliation_id, t.input_version, t.attempt, t.status, t.error_message, t.created_at, t.completed_at,
              coalesce((select json_agg(json_build_object('eventId', e.event_id, 'tool', e.tool_name, 'resultSummary', e.result_summary,
                'status', e.status, 'at', e.created_at) order by e.sequence) from agent_tool_events e where e.task_id = t.task_id), '[]') events
       from agent_tasks t where t.org_id = $1 ${reconciliationId ? 'and t.reconciliation_id::text = $3' : ''}
         and ($2::text[] is null or exists (select 1 from reconciliations r where r.reconciliation_id = t.reconciliation_id and lower(r.branch_code) = any($2::text[])))
       order by t.seq ${reconciliationId ? 'asc' : 'desc'}`,
      [this.orgId, this.actor.branches?.map((b) => b.toLowerCase()) ?? null, ...(reconciliationId ? [reconciliationId] : [])]);
    return rows.map((r) => omitNull({
      taskId: String(r.task_id), taskType: r.task_type as AgentTask['taskType'], reconciliationId: text(r.reconciliation_id),
      inputVersion: r.input_version === null ? null : Number(r.input_version), attempt: Number(r.attempt),
      status: r.status as AgentTask['status'], errorMessage: text(r.error_message) ?? undefined,
      toolEvents: (typeof r.events === 'string' ? JSON.parse(r.events) : r.events as AgentTask['toolEvents']).map((e: AgentTask['toolEvents'][number]) => ({ ...e, at: iso(e.at) })),
      createdAt: iso(r.created_at), completedAt: r.completed_at ? iso(r.completed_at) : undefined,
    }) as AgentTask).map((task) => ({ ...task, reconciliationId: task.reconciliationId ?? null, inputVersion: task.inputVersion ?? null }));
  }

  async idempotencyRecord(scope: string): Promise<IdempotencyRecord | undefined> {
    const pending = this.remembered.find((r) => r.scope === scope);
    if (pending) return pending.record;
    const { rows } = await this.db.query<{ request_fingerprint: string; response_status: number; response_body: unknown; created_at: Date }>(
      'select request_fingerprint, response_status, response_body, created_at from idempotency_records where org_id = $1 and scope = $2', [this.orgId, scope]);
    const row = rows[0];
    return row && { fingerprint: row.request_fingerprint, status: Number(row.response_status), body: row.response_body, at: iso(row.created_at) };
  }

  rememberIdempotency(scope: string, record: IdempotencyRecord) {
    this.remembered.push({ scope, record });
  }

  /** Writes every change of this request in one transaction. */
  async commit() {
    const prices = this.prices ? this.prices.list.filter((o) => !this.prices!.known.has(o.observationId)) : [];
    const dirty = [...this.loaded.values()].filter((entry) => fingerprint(entry.rec) !== entry.print);
    if (!dirty.length && !this.created.size && !prices.length && !this.newTasks.length && !this.remembered.length) return;
    await this.db.transaction(async (sql) => {
      for (const rec of this.created.values()) await insertAggregate(sql, this.orgId, rec);
      for (const rec of this.created.values()) {
        await sql.query('update reconciliations set created_by = $3, created_by_user_id = $4 where org_id = $1 and reconciliation_id = $2',
          [this.orgId, rec.id, this.actor.name, this.actor.userId]);
      }
      for (const entry of dirty) await updateAggregate(sql, this.orgId, entry);
      for (const o of prices) await insertPrice(sql, this.orgId, o, null);
      for (const task of this.newTasks) await insertTask(sql, this.orgId, task, false);
      for (const { scope, record } of this.remembered) await insertIdempotency(sql, this.orgId, scope, record);
    });
  }
}

const DEMO_ACTOR: Actor = { kind: 'demo', workspace: 'demo', userId: null, name: 'Demo user', email: null, role: 'admin', branches: null };

const storage = new AsyncLocalStorage<Workspace>();

export function workspace(): Workspace {
  const current = storage.getStore();
  if (!current) throw new Error('No workspace is bound to this request');
  return current;
}

/** Runs fn with a workspace bound, as a request would; used by start-up seeding and data migration. */
export function withWorkspace<T>(ws: Workspace, fn: () => Promise<T>) {
  return storage.run(ws, fn);
}

// ── Organisations ──────────────────────────────────────────────────────────

const orgIds = new Map<string, string>();

export async function organisation(db: Database, key: string, demo: boolean): Promise<string> {
  const cached = orgIds.get(key);
  if (cached) return cached;
  await db.query('insert into organizations (org_key, org_name, is_demo) values ($1, $1, $2) on conflict (org_key) do nothing', [key, demo]);
  const { rows } = await db.query<{ org_id: string }>('select org_id from organizations where org_key = $1', [key]);
  orgIds.set(key, rows[0].org_id);
  return rows[0].org_id;
}

async function codeId(sql: Sql, table: 'branches' | 'suppliers', orgId: string, code: string): Promise<string> {
  const column = table === 'branches' ? 'branch' : 'supplier';
  const existing = await sql.query<{ id: string }>(`select ${column}_id id from ${table} where org_id = $1 and lower(${column}_code) = lower($2)`, [orgId, code]);
  if (existing.rows[0]) return existing.rows[0].id;
  await sql.query(`insert into ${table} (org_id, ${column}_code) values ($1, $2) on conflict do nothing`, [orgId, code]);
  const { rows } = await sql.query<{ id: string }>(`select ${column}_id id from ${table} where org_id = $1 and lower(${column}_code) = lower($2)`, [orgId, code]);
  return rows[0].id;
}

// ── Reading a reconciliation ───────────────────────────────────────────────

async function loadAggregate(db: Database, orgId: string, id: string): Promise<Omit<Loaded, 'print'> | undefined> {
  const head = await db.query<Record<string, unknown>>(
    `select reconciliation_id, branch_code, supplier_code, status, revision, input_version, rule_version, current_snapshot,
            current_audit_run_id, lock_version, created_at from reconciliations where org_id = $1 and reconciliation_id = $2`, [orgId, id]);
  const r = head.rows[0];
  if (!r) return undefined;
  const [docs, lines, evidence, changes, conversions, run, review, decisions, approved] = await Promise.all([
    db.query<Record<string, unknown>>(`select document_id, role, mime_type, original_name, document_number, po_reference, document_date,
      extraction_source, missing_fields, needs_manual_review, line_count, extraction_error from documents where org_id = $1 and reconciliation_id = $2`, [orgId, id]),
    db.query<Record<string, unknown>>(`select d.role, l.line_number, l.raw_name, l.supplier_sku, l.product_key, l.quantity::text quantity, l.unit,
      l.unit_price::text unit_price, l.net_amount::text net_amount from document_lines l join documents d using (document_id)
      where d.org_id = $1 and d.reconciliation_id = $2 order by d.role, l.line_number`, [orgId, id]),
    db.query<Record<string, unknown>>(`select d.role, e.line_number, e.page_number, e.source_text from field_evidence e join documents d using (document_id)
      where d.org_id = $1 and d.reconciliation_id = $2 order by d.role, e.sequence`, [orgId, id]),
    db.query<Record<string, unknown>>(`select changed_at, changed_by, role, line_number, field, old_value, new_value, reason from input_changes
      where org_id = $1 and reconciliation_id = $2 order by sequence`, [orgId, id]),
    db.query<Record<string, unknown>>(`select product_key, from_unit, to_unit, numerator::text numerator, denominator::text denominator, confirmed_by
      from unit_conversions where org_id = $1 and reconciliation_id = $2 order by product_key`, [orgId, id]),
    r.current_audit_run_id
      ? db.query<Record<string, unknown>>('select investigated_findings, blockers from audit_runs where org_id = $1 and audit_run_id = $2', [orgId, r.current_audit_run_id])
      : Promise.resolve({ rows: [] as Record<string, unknown>[], rowCount: 0 }),
    r.current_audit_run_id
      ? db.query<Record<string, unknown>>('select review_id, reviewed_by, reviewed_by_user_id, decision, decided_at, note from finance_reviews where org_id = $1 and audit_run_id = $2', [orgId, r.current_audit_run_id])
      : Promise.resolve({ rows: [] as Record<string, unknown>[], rowCount: 0 }),
    r.current_audit_run_id
      ? db.query<Record<string, unknown>>(`select f.finding_type, f.product_key, fd.status, fd.note from finding_decisions fd join findings f using (finding_id)
          join finance_reviews v using (review_id) where v.org_id = $1 and v.audit_run_id = $2 order by fd.sequence`, [orgId, r.current_audit_run_id])
      : Promise.resolve({ rows: [] as Record<string, unknown>[], rowCount: 0 }),
    db.query('select 1 from approved_invoice_keys where org_id = $1 and reconciliation_id = $2', [orgId, id]),
  ]);

  // The three main documents always have a line list; extra documents only when they have lines.
  const input: ReconciliationInput = { poLines: [], doLines: [], invoiceLines: [] };
  for (const l of lines.rows) {
    (input[`${l.role as DocumentRole}Lines`] ??= []).push({
      lineNumber: Number(l.line_number), rawName: String(l.raw_name), supplierSku: text(l.supplier_sku), productId: text(l.product_key),
      quantity: text(l.quantity), unit: text(l.unit), unitPrice: text(l.unit_price), netAmount: text(l.net_amount),
    });
  }
  const extraction: StoredReconciliation['extraction'] = {};
  const lineEvidence: NonNullable<StoredReconciliation['lineEvidence']> = {};
  for (const d of docs.rows) {
    const role = d.role as DocumentRole;
    if (!d.extraction_source) continue;
    extraction[role] = omitNull({
      documentNumber: text(d.document_number), poReference: text(d.po_reference), documentDate: text(d.document_date),
      missingFields: (d.missing_fields as string[]) ?? [], needsManualReview: Boolean(d.needs_manual_review),
      source: d.extraction_source as 'pdf_text', lineCount: Number(d.line_count), error: text(d.extraction_error) ?? undefined,
    });
    for (const key of ['documentNumber', 'poReference', 'documentDate'] as const) extraction[role]![key] ??= null;
    if (!d.extraction_error) lineEvidence[role] = [];
  }
  for (const e of evidence.rows) {
    (lineEvidence[e.role as string] ??= []).push({ lineNumber: Number(e.line_number), sourcePage: Number(e.page_number), sourceText: String(e.source_text) });
  }
  const runRow = run.rows[0];
  const reviewRow = review.rows[0];
  const rec: StoredReconciliation = {
    id: String(r.reconciliation_id), branchId: String(r.branch_code), supplierId: String(r.supplier_code),
    status: r.status as StoredReconciliation['status'], revision: Number(r.revision), inputVersion: Number(r.input_version),
    input, snapshot: (r.current_snapshot ?? null) as StoredReconciliation['snapshot'], ruleVersion: String(r.rule_version),
    extraction, createdAt: iso(r.created_at), lineEvidence,
    inputChanges: changes.rows.map((c) => omitNull({
      at: iso(c.changed_at), changedBy: String(c.changed_by), role: String(c.role), lineNumber: Number(c.line_number), field: String(c.field),
      oldValue: text(c.old_value), newValue: String(c.new_value), reason: text(c.reason) ?? undefined,
    })).map((c) => ({ ...c, oldValue: c.oldValue ?? null })),
  };
  if (conversions.rows.length) {
    rec.conversions = Object.fromEntries(conversions.rows.map((c) => [String(c.product_key), {
      numerator: String(c.numerator), denominator: String(c.denominator), fromUnit: String(c.from_unit), toUnit: String(c.to_unit), confirmedBy: String(c.confirmed_by),
    }]));
  }
  if (r.current_audit_run_id && runRow) {
    rec.auditRunId = String(r.current_audit_run_id);
    rec.investigatedFindings = runRow.investigated_findings as StoredReconciliation['investigatedFindings'];
    rec.blockers = runRow.blockers as string[];
    rec.review = reviewRow ? omitNull({
      decision: reviewRow.decision as 'approve' | 'hold', reviewedBy: String(reviewRow.reviewed_by), reviewedByUserId: text(reviewRow.reviewed_by_user_id) ?? undefined,
      decidedAt: iso(reviewRow.decided_at),
      note: text(reviewRow.note) ?? undefined,
      findingDecisions: decisions.rows.map((x) => omitNull({ type: String(x.finding_type), productKey: String(x.product_key), status: String(x.status), note: text(x.note) ?? undefined })),
    }) : null;
  }
  return {
    rec, lockVersion: Number(r.lock_version), changeCount: changes.rows.length,
    auditRunId: rec.auditRunId, reviewed: Boolean(reviewRow), approved: approved.rows.length > 0,
  };
}

// ── Writing a reconciliation ───────────────────────────────────────────────

async function writeHead(sql: Sql, orgId: string, rec: StoredReconciliation, lockVersion: number | null) {
  const branchId = await codeId(sql, 'branches', orgId, rec.branchId);
  const supplierId = await codeId(sql, 'suppliers', orgId, rec.supplierId);
  const values = [rec.id, orgId, branchId, supplierId, rec.branchId, rec.supplierId, rec.status, rec.revision, rec.inputVersion,
    rec.ruleVersion, rec.snapshot === null ? null : JSON.stringify(rec.snapshot), rec.auditRunId ?? null];
  if (lockVersion === null) {
    await sql.query(`insert into reconciliations (reconciliation_id, org_id, branch_id, supplier_id, branch_code, supplier_code, status, revision,
      input_version, rule_version, current_snapshot, current_audit_run_id, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, [...values, rec.createdAt]);
    return supplierId;
  }
  const result = await sql.query(`update reconciliations set branch_id = $3, supplier_id = $4, branch_code = $5, supplier_code = $6, status = $7,
    revision = $8, input_version = $9, rule_version = $10, current_snapshot = $11, current_audit_run_id = $12,
    lock_version = lock_version + 1, updated_at = now() where reconciliation_id = $1 and org_id = $2 and lock_version = $13`, [...values, lockVersion]);
  if (result.rowCount !== 1) throw new StateConflict('Reconciliation changed concurrently');
  return supplierId;
}

async function writeDocuments(sql: Sql, orgId: string, rec: StoredReconciliation, isNew: boolean) {
  const roles = ROLES.filter((role) => rec.extraction[role] || rec.files?.[role] || (rec.input?.[`${role}Lines`]?.length ?? 0) > 0);
  for (const role of roles) {
    const x = rec.extraction[role];
    const file = rec.files?.[role];
    const params = [orgId, rec.id, role, x?.documentNumber ?? null, x?.poReference ?? null, x?.documentDate ?? null, x?.source ?? null,
      x?.missingFields ?? [], x?.needsManualReview ?? false, x?.lineCount ?? 0, x?.error ?? null];
    const { rows } = await sql.query<{ document_id: string }>(`insert into documents (org_id, reconciliation_id, role, document_number, po_reference, document_date,
        extraction_source, missing_fields, needs_manual_review, line_count, extraction_error) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      on conflict (org_id, reconciliation_id, role) do update set document_number = excluded.document_number, po_reference = excluded.po_reference,
        document_date = excluded.document_date, extraction_source = excluded.extraction_source, missing_fields = excluded.missing_fields,
        needs_manual_review = excluded.needs_manual_review, line_count = excluded.line_count, extraction_error = excluded.extraction_error
      returning document_id`, params);
    const documentId = rows[0].document_id;
    if (file?.buffer && isNew) {
      await sql.query('update documents set storage_key = $2, sha256 = $3, mime_type = $4, original_name = $5 where document_id = $1',
        [documentId, 'db:document_files/' + documentId, createHash('sha256').update(file.buffer).digest('hex'), file.mimetype, file.originalname]);
      await sql.query('insert into document_files (document_id, content) values ($1, $2)', [documentId, file.buffer]);
    }
    await sql.query('delete from document_lines where document_id = $1', [documentId]);
    for (const line of rec.input?.[`${role}Lines`] ?? []) {
      await sql.query(`insert into document_lines (document_id, line_number, raw_name, supplier_sku, product_key, quantity, unit, unit_price, net_amount)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [documentId, line.lineNumber, line.rawName, line.supplierSku ?? null, line.productId ?? null,
        line.quantity, line.unit, line.unitPrice, line.netAmount]);
    }
    await sql.query('delete from field_evidence where document_id = $1', [documentId]);
    for (const [index, e] of (rec.lineEvidence?.[role] ?? []).entries()) {
      await sql.query('insert into field_evidence (org_id, document_id, sequence, line_number, page_number, source_text) values ($1,$2,$3,$4,$5,$6)',
        [orgId, documentId, index + 1, e.lineNumber, e.sourcePage, e.sourceText]);
    }
  }
}

async function writeAudit(sql: Sql, orgId: string, rec: StoredReconciliation) {
  if (!rec.auditRunId || !rec.snapshot) return;
  const inserted = await sql.query(`insert into audit_runs (audit_run_id, org_id, reconciliation_id, input_version, rule_version, snapshot, investigated_findings, blockers)
    values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (audit_run_id) do nothing`, [rec.auditRunId, orgId, rec.id, rec.inputVersion, rec.ruleVersion,
    JSON.stringify(rec.snapshot), JSON.stringify(rec.investigatedFindings ?? []), JSON.stringify(rec.blockers ?? [])]);
  if (inserted.rowCount === 1) {
    for (const f of rec.investigatedFindings ?? []) {
      await sql.query(`insert into findings (org_id, audit_run_id, finding_type, product_key, quantity_delta, po_unit_price, invoice_unit_price, amount, description)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict do nothing`, [orgId, rec.auditRunId, f.type, f.productKey, f.quantityDelta ?? null,
        f.poUnitPrice ?? null, f.invoiceUnitPrice ?? null, f.amount, f.description]);
    }
  }
  if (!rec.review) return;
  const review = await sql.query<{ review_id: string }>(`insert into finance_reviews (org_id, reconciliation_id, audit_run_id, reviewed_by, decision, decided_at, note, reviewed_by_user_id)
    values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (audit_run_id) do nothing returning review_id`,
    [orgId, rec.id, rec.auditRunId, rec.review.reviewedBy, rec.review.decision, rec.review.decidedAt, rec.review.note ?? null, rec.review.reviewedByUserId ?? null]);
  const reviewId = review.rows[0]?.review_id;
  if (!reviewId) return;
  for (const [index, d] of rec.review.findingDecisions.entries()) {
    await sql.query(`insert into finding_decisions (review_id, sequence, finding_id, status, note)
      select $1, $2, finding_id, $5, $6 from findings where audit_run_id = $3 and finding_type = $4 and product_key = $7`,
      [reviewId, index + 1, rec.auditRunId, d.type, d.status, d.note ?? null, d.productKey]);
  }
}

async function writeApproval(sql: Sql, orgId: string, rec: StoredReconciliation, supplierId: string) {
  const number = rec.extraction.invoice?.documentNumber;
  if (rec.status !== 'approved' || !number) return;
  try {
    await sql.query(`insert into approved_invoice_keys (org_id, supplier_id, normalized_invoice_number, reconciliation_id) values ($1,$2,$3,$4)`,
      [orgId, supplierId, normaliseInvoiceNumber(number), rec.id]);
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw new DuplicateInvoice('This supplier invoice has already been approved');
    throw error;
  }
}

async function writeConversions(sql: Sql, orgId: string, rec: StoredReconciliation) {
  await sql.query('delete from unit_conversions where org_id = $1 and reconciliation_id = $2', [orgId, rec.id]);
  for (const [productKey, c] of Object.entries(rec.conversions ?? {})) {
    await sql.query(`insert into unit_conversions (org_id, reconciliation_id, product_key, from_unit, to_unit, numerator, denominator, confirmed_by)
      values ($1,$2,$3,$4,$5,$6,$7,$8)`, [orgId, rec.id, productKey, c.fromUnit, c.toUnit, c.numerator, c.denominator, c.confirmedBy]);
  }
}

async function writeChanges(sql: Sql, orgId: string, rec: StoredReconciliation, from: number) {
  for (const [index, c] of (rec.inputChanges ?? []).entries()) {
    if (index < from) continue;
    await sql.query(`insert into input_changes (org_id, reconciliation_id, sequence, input_version, role, line_number, field, old_value, new_value, reason, changed_by, changed_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [orgId, rec.id, index + 1, rec.inputVersion, c.role, c.lineNumber, c.field, c.oldValue, c.newValue,
      c.reason ?? null, c.changedBy, c.at]);
  }
}

export async function insertAggregate(sql: Sql, orgId: string, rec: StoredReconciliation) {
  const supplierId = await writeHead(sql, orgId, rec, null);
  await writeDocuments(sql, orgId, rec, true);
  await writeChanges(sql, orgId, rec, 0);
  await writeConversions(sql, orgId, rec);
  await writeAudit(sql, orgId, rec);
  await writeApproval(sql, orgId, rec, supplierId);
}

async function updateAggregate(sql: Sql, orgId: string, entry: Loaded) {
  const { rec } = entry;
  const supplierId = await writeHead(sql, orgId, rec, entry.lockVersion);
  await writeDocuments(sql, orgId, rec, false);
  await writeChanges(sql, orgId, rec, entry.changeCount);
  await writeConversions(sql, orgId, rec);
  await writeAudit(sql, orgId, rec);
  if (!entry.approved) await writeApproval(sql, orgId, rec, supplierId);
}

// ── Prices, tasks, idempotency ─────────────────────────────────────────────

export async function insertPrice(sql: Sql, orgId: string, o: PriceObservation, reconciliationId: string | null) {
  const branchId = await codeId(sql, 'branches', orgId, o.branchId);
  const supplierId = await codeId(sql, 'suppliers', orgId, o.supplierId);
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(o.observationId) ? o.observationId : randomUUID();
  const recId = reconciliationId ?? (/^([0-9a-f-]{36})-L\d+$/i.exec(o.sourceLineId)?.[1] ?? null);
  await sql.query(`insert into price_observations (price_observation_id, org_id, branch_id, supplier_id, branch_code, supplier_code, product_key,
      reconciliation_id, source_ref, quantity, unit, unit_price, currency, pricing_basis, purchase_date, is_demo)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) on conflict (org_id, source_ref) do nothing`,
    [id, orgId, branchId, supplierId, o.branchId, o.supplierId, o.productKey, recId, o.sourceLineId, o.quantity, o.unit, o.unitPrice,
      o.currency, o.pricingBasis, o.purchaseDate, o.isDemo]);
}

/** keepAttempt: when moving existing logs, keep their attempt numbers instead of counting. */
export async function insertTask(sql: Sql, orgId: string, task: AgentTask, keepAttempt: boolean) {
  await sql.query(`insert into agent_tasks (task_id, org_id, reconciliation_id, task_type, input_version, attempt, status, error_message, created_at, completed_at)
    values ($1::uuid, $2::uuid, $3::uuid, $4::text, $5::integer, case when $11::boolean then $6::integer else (select coalesce(max(attempt), 0) + 1
      from agent_tasks where org_id = $2::uuid and reconciliation_id is not distinct from $3::uuid and task_type = $4::text) end,
      $7, $8, $9, $10)`,
    [task.taskId, orgId, task.reconciliationId, task.taskType, task.inputVersion, task.attempt, task.status, task.errorMessage ?? null,
      task.createdAt, task.completedAt ?? null, keepAttempt]);
  for (const [index, e] of task.toolEvents.entries()) {
    await sql.query('insert into agent_tool_events (event_id, task_id, sequence, tool_name, result_summary, status, created_at) values ($1,$2,$3,$4,$5,$6,$7)',
      [e.eventId, task.taskId, index + 1, e.tool, JSON.stringify(e.resultSummary), e.status, e.at]);
  }
}

const KEPT_IDEMPOTENCY_RECORDS = 500;

export async function insertIdempotency(sql: Sql, orgId: string, scope: string, record: IdempotencyRecord) {
  await sql.query(`insert into idempotency_records (org_id, scope, request_fingerprint, response_status, response_body, created_at)
    values ($1,$2,$3,$4,$5,$6) on conflict (org_id, scope) do nothing`, [orgId, scope, record.fingerprint, record.status, JSON.stringify(record.body), record.at]);
  await sql.query(`delete from idempotency_records where org_id = $1 and scope in (select scope from idempotency_records where org_id = $1
    order by created_at desc offset $2)`, [orgId, KEPT_IDEMPOTENCY_RECORDS]);
}

// ── Binding a workspace to each API request ─────────────────────────────────

export function bindWorkspace(db: Database, identify: Identify, demo: boolean): RequestHandler {
  return async (req, res, next) => {
    try {
      const actor = await identify(req.get('Authorization'), req.get('Cookie'));
      if (!actor) {
        res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to the workspace', requestId: res.locals.requestId } });
        return;
      }
      res.locals.actor = actor;
      const ws = new Workspace(db, await organisation(db, actor.workspace, demo), demo ? 'demo' : 'workspace', actor);
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        const send = res.json.bind(res);
        res.json = (value) => {
          if (res.statusCode >= 400) return send(value);
          ws.commit().then(() => send(value)).catch((error) => {
            if (error instanceof StateConflict) {
              res.status(409);
              send({ error: { code: 'STATE_CONFLICT', message: 'This record changed while you were working. Refresh and retry.', requestId: res.locals.requestId } });
            } else if (error instanceof DuplicateInvoice) {
              res.status(409);
              send({ error: { code: 'DUPLICATE_INVOICE', message: error.message, requestId: res.locals.requestId } });
            } else next(error);
          });
          return res;
        };
      }
      storage.run(ws, next);
    } catch (error) {
      next(error);
    }
  };
}
