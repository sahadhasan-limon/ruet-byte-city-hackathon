import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg, { type Pool, type PoolClient, type PoolConfig } from 'pg';
import type { AppEnv } from '../config/env.js';

const { Pool: PgPool } = pg;

// Keep 64-bit integer columns (OID 20) as strings so callers can convert cleanly to BigInt without precision loss.
pg.types.setTypeParser(20, (val: string) => val);

const MIGRATION_ADVISORY_LOCK_ID = 77202601;

export interface DbHealthChecker {
  query(sql: string): Promise<unknown>;
}

function shouldUseSsl(env: AppEnv): boolean {
  if (env.PG_SSL === 'true') return true;
  if (env.PG_SSL === 'false') return false;
  return env.NODE_ENV === 'production' || env.DATABASE_URL.includes('sslmode=require');
}

export function createPool(env: AppEnv): Pool {
  const config: PoolConfig = {
    connectionString: env.DATABASE_URL,
    max: env.PG_POOL_MAX,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl: shouldUseSsl(env) ? { rejectUnauthorized: false } : false,
  };

  return new PgPool(config);
}

/**
 * Executes an async callback inside a PostgreSQL transaction, committing on success or rolling back on error.
 */
export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Applies the initial SQL migration safely using a PostgreSQL session advisory lock
 * so simultaneous instance startups do not race on DDL execution.
 */
export async function runMigrations(pool: Pool, migrationFilePath?: string): Promise<void> {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const resolvedPath =
    migrationFilePath ?? path.resolve(currentDir, '../../migrations/001_initial_schema.sql');
  const sql = await readFile(resolvedPath, 'utf8');

  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_ID]);
    await client.query(sql);
  } finally {
    await client
      .query('SELECT pg_advisory_unlock($1)', [MIGRATION_ADVISORY_LOCK_ID])
      .catch(() => undefined);
    client.release();
  }
}

export async function checkDbHealth(db: DbHealthChecker): Promise<boolean> {
  try {
    await db.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
