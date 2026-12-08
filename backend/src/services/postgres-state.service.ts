import { PGlite } from '@electric-sql/pglite';
import { Pool } from 'pg';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { deserialize, emptyState, type TenantState } from './tenant-state.service.js';

interface Sql {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

/**
 * pg treats sslmode=prefer, require and verify-ca as verify-full today, warns on every connection,
 * and will weaken them to libpq semantics in pg 9. Writing verify-full keeps today's checks
 * (certificate and host name verified) and silences the warning. Managed hosts such as Neon
 * have publicly trusted certificates, so verify-full works there.
 */
export function strictSsl(url: string) {
  return url.replace(/([?&]sslmode=)(prefer|require|verify-ca)(?=&|$)/i, '$1verify-full');
}

export async function postgresRepository(url: string | undefined, directory: string | undefined) {
  let database: Sql;
  let close: () => Promise<void>;
  if (url) {
    const pool = new Pool({ connectionString: strictSsl(url) });
    // An idle connection dropped by the server (restart, failover, idle timeout) must not stop the process.
    // The pool discards that client and the next query opens a new connection.
    pool.on('error', (error) => console.error('PostgreSQL idle connection error:', error.message));
    database = pool;
    close = () => pool.end();
  } else if (directory) {
    const path = resolve(directory);
    await mkdir(path, { recursive: true });
    const local = await PGlite.create(path);
    database = local;
    close = () => local.close();
  } else {
    throw new Error('A database URL or directory is required');
  }
  try {
    await database.query(`CREATE TABLE IF NOT EXISTS semak_workspace_state (
      tenant_id text PRIMARY KEY, revision integer NOT NULL CHECK (revision >= 1), state jsonb NOT NULL
    )`);
  } catch (error) {
    await close();
    throw error;
  }
  return {
    close,
    async load(tenant: string) {
      const { rows } = await database.query<{ revision: number; state: string }>(
        'SELECT revision, state::text AS state FROM semak_workspace_state WHERE tenant_id = $1', [tenant],
      );
      return rows[0] ? { revision: rows[0].revision, state: deserialize(rows[0].state) } : { revision: 0, state: emptyState() };
    },
    async save(tenant: string, revision: number, state: TenantState) {
      const data = JSON.stringify(state);
      const { rows } = revision === 0
        ? await database.query('INSERT INTO semak_workspace_state (tenant_id, revision, state) VALUES ($1, 1, $2::jsonb) ON CONFLICT DO NOTHING RETURNING revision', [tenant, data])
        : await database.query('UPDATE semak_workspace_state SET revision = revision + 1, state = $2::jsonb WHERE tenant_id = $1 AND revision = $3 RETURNING revision', [tenant, data, revision]);
      return rows.length === 1;
    },
  };
}
