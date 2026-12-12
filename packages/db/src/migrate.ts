import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Db } from './client';

export const MIGRATIONS_DIR = fileURLToPath(new URL('../../../db/migrations/', import.meta.url));
export const ROLES_SQL = fileURLToPath(new URL('../../../db/roles.sql', import.meta.url));

/** Applies db/migrations/*.sql in order, once each (tracked in public.uprava_migrations). */
export async function migrate(db: Db, opts: { withRoles?: boolean; dir?: string } = {}): Promise<string[]> {
  if (opts.withRoles) await db.exec(readFileSync(ROLES_SQL, 'utf8'));
  await db.exec('CREATE TABLE IF NOT EXISTS public.uprava_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM public.uprava_migrations')).map((r) => r.name));
  const dir = opts.dir ?? MIGRATIONS_DIR;
  const applied: string[] = [];
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    await db.exec(readFileSync(`${dir}/${f}`, 'utf8'));
    await db.query('INSERT INTO public.uprava_migrations(name) VALUES ($1)', [f]);
    applied.push(f);
  }
  await db.exec('SET search_path TO uprava, public');
  return applied;
}
