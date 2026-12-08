import type { AgentTask } from './agent-task-log.service.js';
import type { Database } from './database.service.js';
import type { IdempotencyRecord } from './idempotency.service.js';
import type { PriceObservation } from '../agents/intelligence.price.js';
import type { StoredReconciliation } from '../routes/reconciliations.js';
import { insertAggregate, insertIdempotency, insertPrice, insertTask, organisation } from './workspace.service.js';

/**
 * Moves data written by the first persistent version, one JSONB snapshot per workspace in
 * semak_workspace_state, into the business tables. Runs at start-up after the schema migrations.
 * Each workspace moves in one transaction; afterwards the old table is renamed to
 * semak_workspace_state_v1 and kept as a backup, so the move happens once.
 */

interface LegacyState {
  mode: 'demo' | 'workspace';
  reconciliations: Record<string, StoredReconciliation>;
  priceHistory: PriceObservation[];
  tasks: AgentTask[];
  idempotency?: Record<string, IdempotencyRecord>;
}

/** Snapshots stored file bytes as {type: 'Buffer', data: [...]}; turn them back into Buffers. */
export function deserializeLegacy(value: string): LegacyState {
  return JSON.parse(value, (_key, item) =>
    item?.type === 'Buffer' && Array.isArray(item.data) ? Buffer.from(item.data) : item,
  ) as LegacyState;
}

export async function migrateLegacyState(db: Database) {
  const exists = await db.query<{ name: string | null }>("select to_regclass('semak_workspace_state')::text as name");
  if (!exists.rows[0]?.name) return [];
  const { rows } = await db.query<{ tenant_id: string; state: string }>('select tenant_id, state::text as state from semak_workspace_state order by tenant_id');
  const moved: string[] = [];
  for (const row of rows) {
    const state = deserializeLegacy(row.state);
    const orgId = await organisation(db, row.tenant_id, state.mode === 'demo');
    await db.transaction(async (sql) => {
      const recs = Object.values(state.reconciliations).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      for (const rec of recs) await insertAggregate(sql, orgId, rec);
      for (const o of state.priceHistory) await insertPrice(sql, orgId, o, null);
      for (const task of state.tasks) await insertTask(sql, orgId, task, true);
      const entries = Object.entries(state.idempotency ?? {}).sort(([, a], [, b]) => a.at.localeCompare(b.at));
      for (const [scope, record] of entries) await insertIdempotency(sql, orgId, scope, record);
    });
    moved.push(`${row.tenant_id}: ${Object.keys(state.reconciliations).length} reconciliations, ${state.priceHistory.length} prices, ${state.tasks.length} agent runs`);
  }
  await db.query('alter table semak_workspace_state rename to semak_workspace_state_v1');
  return moved;
}
