import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestHandler } from 'express';
import type { AgentTask } from './agent-task-log.service.js';
import type { PriceObservation } from '../agents/intelligence.price.js';
import type { StoredReconciliation } from '../routes/reconciliations.js';
import type { IdempotencyRecord } from './idempotency.service.js';

export interface TenantState {
  mode: 'demo' | 'workspace';
  reconciliations: Record<string, StoredReconciliation>;
  priceHistory: PriceObservation[];
  tasks: AgentTask[];
  /** Stored responses for Idempotency-Key retries, keyed by method, path and key. */
  idempotency?: Record<string, IdempotencyRecord>;
}

interface StateRepository {
  load(tenant: string): Promise<{ revision: number; state: TenantState }>;
  save(tenant: string, revision: number, state: TenantState): Promise<boolean>;
}

const context = new AsyncLocalStorage<TenantState>();

export function tenantState(): TenantState {
  const state = context.getStore();
  if (!state) throw new Error('No tenant state is available for this request');
  return state;
}

export function deserialize(value: string): TenantState {
  return JSON.parse(value, (_key, item) =>
    item?.type === 'Buffer' && Array.isArray(item.data) ? Buffer.from(item.data) : item,
  ) as TenantState;
}

export function emptyState(demo = false): TenantState {
  return {
    mode: demo ? 'demo' : 'workspace', reconciliations: {}, tasks: [],
    priceHistory: demo ? [{
      observationId: 'OBS-SEED-1', sourceLineId: 'seed-line-1', branchId: 'branch-subang',
      supplierId: 'supplier-a', productKey: 'Cooking Oil 5L', unit: 'CTN', currency: 'MYR',
      pricingBasis: 'standard', quantity: '20', unitPrice: '40.00', purchaseDate: '2026-11-01', isDemo: true,
    }] : [],
  };
}

export function demoRepository(): StateRepository {
  let revision = 0;
  let serialized = JSON.stringify(emptyState(true));
  return {
    async load() {
      return { revision, state: deserialize(serialized) };
    },
    async save(_tenant, expectedRevision, state) {
      if (revision !== expectedRevision) return false;
      serialized = JSON.stringify(state);
      revision++;
      return true;
    },
  };
}

export function bindTenant(repository: StateRepository, identify: (authorization: string | undefined, cookie: string | undefined) => string | null): RequestHandler {
  return async (req, res, next) => {
    const tenant = identify(req.get('Authorization'), req.get('Cookie'));
    if (!tenant) {
      res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to the workspace', requestId: res.locals.requestId } });
      return;
    }
    try {
      const { revision, state } = await repository.load(tenant);
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !req.path.startsWith('/demo-cases/') && req.path !== '/reconcile') {
        const send = res.json.bind(res);
        res.json = (value) => {
          if (res.statusCode >= 400) return send(value);
          void repository.save(tenant, revision, state).then((saved) => {
            if (saved) send(value);
            else {
              res.status(409);
              send({ error: { code: 'STATE_CONFLICT', message: 'Workspace changed. Refresh and retry.', requestId: res.locals.requestId } });
            }
          }).catch(next);
          return res;
        };
      }
      context.run(state, next);
    } catch (error) {
      next(error);
    }
  };
}
