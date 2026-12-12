/**
 * Connection abstraction: real PostgreSQL (`pg` Pool) or PGlite (WASM, zero-dependency dev & tests).
 * Every connection uses search_path = uprava, public.
 */
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { mapPgError } from './errors';

export type Row = Record<string, unknown>;

export interface Queryable {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Queryable {
  readonly kind: 'pglite' | 'pg';
  exec(sql: string): Promise<void>;
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export async function createPgliteDb(dataDir?: string): Promise<Db> {
  const lite = dataDir ? new PGlite(dataDir) : new PGlite();
  await lite.exec('SET search_path TO uprava, public');
  // PGlite is a single connection: serialise transactions so they never interleave.
  let chain: Promise<unknown> = Promise.resolve();
  const db: Db = {
    kind: 'pglite',
    async query<T>(sql: string, params: unknown[] = []) {
      return (await lite.query(sql, params)).rows as T[];
    },
    async exec(sql: string) { await lite.exec(sql); },
    tx<T>(fn: (q: Queryable) => Promise<T>) {
      const run = chain.then(() => lite.transaction(async (t) => fn({
        query: async <R>(sql: string, params: unknown[] = []) => (await t.query(sql, params)).rows as R[],
      }))).catch(mapPgError); // deferred-trigger failures at COMMIT → domain errors
      chain = run.catch(() => undefined);
      return run as Promise<T>;
    },
    async close() { await lite.close(); },
  };
  return db;
}

// int8 → number (amounts are kopecks, far below 2^53); numeric stays string (exact rates).
pg.types.setTypeParser(20, (v) => Number(v));

export function createPgDb(connectionString: string, max = 10): Db {
  const pool = new pg.Pool({ connectionString, max, options: '-c search_path=uprava,public' });
  return {
    kind: 'pg',
    async query<T>(sql: string, params: unknown[] = []) {
      return (await pool.query(sql, params)).rows as T[];
    },
    async exec(sql: string) { await pool.query(sql); },
    async tx<T>(fn: (q: Queryable) => Promise<T>) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const r = await fn({ query: async <R>(sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows as R[] });
        await c.query('COMMIT');
        return r;
      } catch (e) {
        await c.query('ROLLBACK').catch(() => undefined);
        return mapPgError(e);
      } finally {
        c.release();
      }
    },
    async close() { await pool.end(); },
  };
}

/** Helper: first row or undefined. */
export async function one<T = Row>(q: Queryable, sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await q.query<T>(sql, params))[0];
}

export const json = (v: unknown) => JSON.stringify(v ?? null);
