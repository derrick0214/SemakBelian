import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Database } from './database.service.js';
import { insertPrice, organisation } from './workspace.service.js';

/**
 * The public demo workspace on a real database (SEMAK_DEMO=1).
 *
 * Anyone with the link can use it without signing in, so what they upload stays in the database.
 * Once a day, after 03:00 Malaysia time, the demo workspace is emptied and refilled with sample
 * checks. The time of the last reset is kept in app_state, so a restart does not reset again.
 * Other workspaces in the same database are never touched.
 */

export const DEMO_KEY = 'demo';
const RESET_KEY = 'demo.last_reset';
const SAMPLES_KEY = 'demo.samples';
/** Raise when the sample checks change, so a deploy refills an existing demo at once instead of at the next 03:00. */
export const SAMPLES_VERSION = '2';
/** 03:00 in Malaysia (UTC+8, no daylight saving) is 19:00 UTC the day before. */
const RESET_HOUR_UTC = 19;

/** The most recent 03:00 Malaysia time at or before now. */
export function lastResetMoment(now: Date) {
  const moment = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), RESET_HOUR_UTC));
  if (moment > now) moment.setUTCDate(moment.getUTCDate() - 1);
  return moment;
}

export async function demoResetDue(db: Database, now = new Date()) {
  const { rows } = await db.query<{ key: string; value: string }>('select key, value from app_state where key in ($1, $2)', [RESET_KEY, SAMPLES_KEY]);
  const value = (key: string) => rows.find((r) => r.key === key)?.value;
  const last = value(RESET_KEY);
  return !last || new Date(last) < lastResetMoment(now) || value(SAMPLES_KEY) !== SAMPLES_VERSION;
}

/** Deletes everything in the demo workspace: checks, files, prices, agent runs, people and sessions. */
export async function emptyDemo(db: Database, now = new Date()) {
  const orgId = await organisation(db, DEMO_KEY, true);
  await db.transaction(async (sql) => {
    const people = `select user_id from memberships where org_id = $1`;
    await sql.query('delete from user_sessions where org_id = $1', [orgId]);
    await sql.query('delete from agent_tasks where org_id = $1', [orgId]);
    await sql.query('delete from idempotency_records where org_id = $1', [orgId]);
    await sql.query('delete from price_observations where org_id = $1', [orgId]);
    await sql.query('delete from reconciliations where org_id = $1', [orgId]);
    await sql.query('delete from approved_invoice_keys where org_id = $1', [orgId]);
    await sql.query('delete from supplier_product_aliases where org_id = $1', [orgId]);
    await sql.query('delete from products where org_id = $1', [orgId]);
    await sql.query(`delete from users where user_id in (${people})`, [orgId]);
    await sql.query('delete from branches where org_id = $1', [orgId]);
    await sql.query('delete from suppliers where org_id = $1', [orgId]);
    for (const [key, value] of [[RESET_KEY, now.toISOString()], [SAMPLES_KEY, SAMPLES_VERSION]]) {
      await sql.query(`insert into app_state (key, value) values ($1, $2)
        on conflict (key) do update set value = excluded.value, updated_at = now()`, [key, value]);
    }
  });
}

export async function demoIsEmpty(db: Database) {
  const orgId = await organisation(db, DEMO_KEY, true);
  const { rows } = await db.query('select 1 from reconciliations where org_id = $1 limit 1', [orgId]);
  return rows.length === 0;
}

/** The approved price the demo always starts with, so the price comparison has a baseline. */
export async function seedBaselinePrice(db: Database) {
  const orgId = await organisation(db, DEMO_KEY, true);
  await db.transaction((sql) => insertPrice(sql, orgId, {
    observationId: '00000000-0000-4000-8000-00000000d001', sourceLineId: 'seed-line-1', branchId: 'branch-subang', supplierId: 'supplier-a',
    productKey: 'Cooking Oil 5L', unit: 'CTN', currency: 'MYR', pricingBasis: 'standard', quantity: '20', unitPrice: '40.00',
    purchaseDate: '2026-11-01', isDemo: true,
  }, null));
}

/**
 * Sample checks, made through the server's own API so they go through the same agents a visitor's
 * upload does: the RM180 sample waiting for a decision, a delivery split over two trips with a
 * return and a credit note (approved), and a cheaper branch (approved) for the price comparison.
 */
export async function seedSamples(base: string, db?: Database) {
  const demoData = fileURLToPath(new URL('../../../../demo-data/', import.meta.url));
  const pdf = (name: string) => readFile(demoData + name);
  const { splitDeliverySample, monthlySample } = await import(new URL('../../../../demo-data/synthetic-pdf.mjs', import.meta.url).href) as {
    splitDeliverySample: (invoice: string) => Record<string, Buffer>;
    monthlySample: (spec: { y: number; m: number; branchCode: string; oil: { po: number; invoice: number }; delivered?: number; invoiced?: number }) => Record<string, Buffer>;
  };
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(base + path, { ...init, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} answered ${res.status}`);
    return res.json() as Promise<Record<string, any>>;
  };
  const upload = async (branch: string, files: Record<string, Buffer>) => {
    const form = new FormData();
    form.set('branchId', branch);
    form.set('supplierId', 'ABC Supplies');
    for (const [role, bytes] of Object.entries(files)) form.set(role, new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), role + '.pdf');
    return (await call('/reconciliations', { method: 'POST', body: form })).reconciliationId as string;
  };
  const audit = (id: string) => call(`/reconciliations/${id}/reconcile`, { method: 'POST' });
  const hold = async (id: string, note: string) => {
    const run = await audit(id);
    await call(`/reconciliations/${id}/reviews`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      expectedRevision: run.revision, auditRunId: run.auditRunId, decision: 'hold', reviewedBy: 'Sample data', receiptConfirmed: true, note,
      findingDecisions: (run.findings as Array<{ type: string; productKey: string }>).map((f) => ({ type: f.type, productKey: f.productKey, status: 'needs_information', note })),
    }) });
  };
  const approve = async (id: string, note: string) => {
    const run = await audit(id);
    await call(`/reconciliations/${id}/reviews`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      expectedRevision: run.revision, auditRunId: run.auditRunId, decision: 'approve', reviewedBy: 'Sample data', receiptConfirmed: true, note,
      findingDecisions: (run.findings as Array<{ type: string; productKey: string; remainingAmount?: string }>)
        .filter((f) => f.remainingAmount !== '0.00').map((f) => ({ type: f.type, productKey: f.productKey, status: 'explained', note })),
    }) });
  };
  const [po, delivery, invoice] = await Promise.all(['PO-1001.pdf', 'DO-1001.pdf', 'INV-1001.pdf'].map(pdf));
  const cheaper = Buffer.from(invoice.toString('latin1').replace('20 CTN RM45.00 RM900.00', '18 CTN RM38.00 RM684.00').replace('INV-1001', 'INV-1002'), 'latin1');
  // Five months of history before this month (Malaysia time), two checks a month, so the
  // dashboard and price charts have something to show. Each is dated back to its month.
  const now = new Date(Date.now() + 8 * 3600_000);
  const history: Array<{ back: number; branch: string; code: string; oil: { po: number; invoice: number }; delivered?: number; outcome: 'approve' | 'hold' }> = [
    { back: 5, branch: 'Subang', code: '1', oil: { po: 38, invoice: 38 }, outcome: 'approve' },
    { back: 5, branch: 'Sri Petaling', code: '2', oil: { po: 37, invoice: 37 }, outcome: 'approve' },
    { back: 4, branch: 'Subang', code: '1', oil: { po: 38, invoice: 38 }, outcome: 'approve' },
    { back: 4, branch: 'Sri Petaling', code: '2', oil: { po: 37, invoice: 37 }, delivered: 18, outcome: 'hold' },
    { back: 3, branch: 'Subang', code: '1', oil: { po: 39, invoice: 39 }, outcome: 'approve' },
    { back: 3, branch: 'Sri Petaling', code: '2', oil: { po: 37, invoice: 37 }, outcome: 'approve' },
    { back: 2, branch: 'Subang', code: '1', oil: { po: 39, invoice: 41 }, outcome: 'hold' },
    { back: 2, branch: 'Sri Petaling', code: '2', oil: { po: 38, invoice: 38 }, outcome: 'approve' },
    { back: 1, branch: 'Subang', code: '1', oil: { po: 40, invoice: 40 }, outcome: 'approve' },
    { back: 1, branch: 'Sri Petaling', code: '2', oil: { po: 38, invoice: 38 }, outcome: 'approve' },
  ];
  for (const h of history) {
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - h.back, 1));
    const y = month.getUTCFullYear(), m = month.getUTCMonth() + 1;
    const id = await upload(h.branch, monthlySample({ y, m, branchCode: h.code, oil: h.oil, delivered: h.delivered }));
    if (h.outcome === 'approve') await approve(id, h.oil.po === h.oil.invoice ? 'Matches' : 'Price agreed by phone');
    else await hold(id, 'Asked ABC Supplies to correct the invoice');
    // Checked two days after the invoice date, at 10:00 Malaysia time.
    await db?.query(`update reconciliations set created_at = $2 where reconciliation_id = $1`, [id, new Date(Date.UTC(y, m - 1, 11, 2))]);
    await db?.query(`update agent_tasks set created_at = $2, completed_at = $2 where reconciliation_id = $1`, [id, new Date(Date.UTC(y, m - 1, 11, 2))]);
  }
  // This month: a cheaper branch (approved), a split delivery settled by a credit note (approved),
  // the RM180 sample waiting for a decision, and a resent copy of an approved invoice.
  await approve(await upload('Sri Petaling', { po, do: delivery, invoice: cheaper }), 'Promotion price agreed with ABC Supplies');
  await approve(await upload('Subang', splitDeliverySample('INV-3001')), 'Credit note CN-3001 covers the returned cartons');
  await audit(await upload('Subang', { po, do: delivery, invoice }));
  await upload('Sri Petaling', { po, do: delivery, invoice: cheaper });
}
