import { PGlite } from '@electric-sql/pglite';
import { Pool, type PoolClient } from 'pg';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * One SQL interface over a PostgreSQL server (pg), a local PGlite directory, or an in-memory
 * PGlite for demo mode, so the app has a single storage path. Schema migrations in
 * database/migrations run at start-up, each once, recorded in schema_migrations.
 */

export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[]; rowCount: number }>;
}

export interface Database extends Sql {
  /** Runs fn in one transaction; rolls back if it throws. */
  transaction<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  kind: 'postgres' | 'pglite' | 'memory';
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

function fromPool(pool: Pool): Database {
  const run = async (client: Pool | PoolClient, text: string, params?: unknown[]) => {
    const result = await client.query(text, params);
    return { rows: result.rows, rowCount: result.rowCount ?? 0 };
  };
  return {
    kind: 'postgres',
    query: (text, params) => run(pool, text, params) as never,
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const result = await fn({ query: (text, params) => run(client, text, params) as never });
        await client.query('commit');
        return result;
      } catch (error) {
        await client.query('rollback').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

function fromPglite(db: PGlite, kind: 'pglite' | 'memory'): Database {
  const run = async (target: Pick<PGlite, 'query'>, text: string, params?: unknown[]) => {
    const result = await target.query(text, params);
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
  };
  return {
    kind,
    query: (text, params) => run(db, text, params) as never,
    transaction: (fn) => db.transaction((tx) => fn({ query: (text, params) => run(tx, text, params) as never })),
    close: () => db.close(),
  };
}

/** DATABASE_URL wins, then PGLITE_DIR; with neither, an in-memory database for demo mode. */
export async function openDatabase(url: string | undefined, directory: string | undefined): Promise<Database> {
  if (url) {
    const pool = new Pool({ connectionString: strictSsl(url) });
    // An idle connection dropped by the server (restart, failover, idle timeout) must not stop the process.
    // The pool discards that client and the next query opens a new connection.
    pool.on('error', (error) => console.error('PostgreSQL idle connection error:', error.message));
    return fromPool(pool);
  }
  if (directory) {
    const path = resolve(directory);
    await mkdir(path, { recursive: true });
    return fromPglite(await PGlite.create(path), 'pglite');
  }
  return fromPglite(await PGlite.create(), 'memory');
}

function migrationsDirectory() {
  // Compiled: dist/backend/src/services → backend/database; tsx: src/services → backend/database.
  for (const relative of ['../../../../database/migrations/', '../../database/migrations/']) {
    const path = fileURLToPath(new URL(relative, import.meta.url));
    if (existsSync(path)) return path;
  }
  throw new Error('database/migrations was not found next to the server');
}

/** Applies each .sql file in database/migrations once, in name order, each in its own transaction. */
export async function migrate(db: Database) {
  await db.query('create table if not exists schema_migrations (version text primary key, applied_at timestamptz not null default now())');
  const directory = migrationsDirectory();
  const files = (await readdir(directory)).filter((name) => /^\d+_.+\.sql$/.test(name)).sort();
  const applied: string[] = [];
  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    const done = await db.query('select 1 from schema_migrations where version = $1', [version]);
    if (done.rows.length) continue;
    const sql = await readFile(resolve(directory, file), 'utf8');
    await db.transaction(async (tx) => {
      // Two servers starting together must not both apply a file.
      if (db.kind === 'postgres') await tx.query('select pg_advisory_xact_lock(4206)');
      const again = await tx.query('select 1 from schema_migrations where version = $1', [version]);
      if (again.rows.length) return;
      for (const statement of splitStatements(sql)) await tx.query(statement);
      await tx.query('insert into schema_migrations (version) values ($1)', [version]);
      applied.push(version);
    });
  }
  return applied;
}

/** Splits a migration file into statements (no dollar-quoted bodies are used in these files). */
export function splitStatements(sql: string) {
  return sql
    .split('\n')
    .filter((line) => !/^\s*--/.test(line))
    .join('\n')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);
}
