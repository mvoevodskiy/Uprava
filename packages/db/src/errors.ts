/** Machine-readable domain error; `code` doubles as the i18n key suffix (errors.<code>). */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 502 | 503 = 400,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'DomainError';
  }
}

/** Maps PostgreSQL errors raised by constraints/triggers to domain errors. */
export function mapPgError(e: unknown): never {
  if (e instanceof DomainError) throw e;
  const err = e as { code?: string; message?: string; constraint?: string };
  const msg = err.message ?? String(e);
  if (/would go negative/.test(msg)) throw new DomainError('treasury.insufficient_funds', 409, { db: msg });
  if (/unbalanced/.test(msg)) throw new DomainError('treasury.unbalanced', 422, { db: msg });
  if (/append-only/.test(msg)) throw new DomainError('audit.append_only', 403, { db: msg });
  if (/immutable|is final/.test(msg)) throw new DomainError('record.immutable', 409, { db: msg });
  if (err.code === '23505') throw new DomainError('record.duplicate', 409, { db: msg });
  if (err.code === '23503') throw new DomainError('record.reference_missing', 422, { db: msg });
  if (err.code === '23514' || err.code === '23502' || err.code === '22P02') throw new DomainError('record.invalid', 422, { db: msg });
  throw e;
}

export async function guarded<T>(p: Promise<T>): Promise<T> {
  try { return await p; } catch (e) { return mapPgError(e); }
}
