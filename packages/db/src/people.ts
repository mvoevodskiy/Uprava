/** Holding bootstrap, people, sessions (opaque tokens, only SHA-256 stored). */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DecisionChannel } from '@uprava/core';
import { one, type Queryable } from './client';
import { DomainError } from './errors';
import { sha256 } from './cards';
import { ensureHoldingAccounts } from './treasury';
import { upsertLanguage } from './i18n';

export type PersonRole = 'owner' | 'director' | 'accountant' | 'auditor';
export interface PersonRow { id: string; holding_id: string; display_name: string; is_owner: boolean; telegram_user_id: number | null; locale: string | null; totp_secret_ref: string | null; email?: string | null; role?: PersonRole; status?: 'active' | 'suspended'; company_scope?: string[] | null; totp_secret_sealed?: string | null; totp_pending_sealed?: string | null; password_hash?: string | null }

export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(pw, salt, 32).toString('hex')}`;
}
export function checkPassword(pw: string, stored: string | null): boolean {
  if (!stored) return false;
  const [alg, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const calc = scryptSync(pw, Buffer.from(salt, 'hex'), 32);
  return timingSafeEqual(calc, Buffer.from(hash, 'hex'));
}

export interface Bootstrap { holdingName: string; ownerName: string; ownerTelegramId?: number; ownerPassword?: string; ownerTotpSecretRef?: string }

/** Idempotent: one holding, its owner, treasury accounts, ru (default) + en dictionaries (Δ10 defaults). */
export async function bootstrapHolding(q: Queryable, b: Bootstrap): Promise<{ holdingId: string; ownerId: string }> {
  let h = await one<{ id: string }>(q, 'SELECT id FROM holdings ORDER BY created_at LIMIT 1');
  if (!h) h = await one<{ id: string }>(q, 'INSERT INTO holdings(name) VALUES ($1) RETURNING id', [b.holdingName]);
  let o = await one<{ id: string }>(q, 'SELECT id FROM people WHERE holding_id = $1 AND is_owner', [h!.id]);
  if (!o) {
    o = await one<{ id: string }>(q, `INSERT INTO people(holding_id, display_name, is_owner, telegram_user_id, password_hash, totp_secret_ref)
      VALUES ($1,$2,true,$3,$4,$5) RETURNING id`, [h!.id, b.ownerName, b.ownerTelegramId ?? null, b.ownerPassword ? hashPassword(b.ownerPassword) : null, b.ownerTotpSecretRef ?? null]);
  }
  await ensureHoldingAccounts(q, h!.id);
  await upsertLanguage(q, { locale: 'ru', name: 'Русский', enabled: true, isDefault: true });
  await upsertLanguage(q, { locale: 'en', name: 'English', enabled: true });
  return { holdingId: h!.id, ownerId: o!.id };
}

export async function createObserver(q: Queryable, holdingId: string, p: { displayName: string; telegramUserId?: number; password?: string; companyIds: string[]; expiresAt?: Date }): Promise<PersonRow> {
  const person = (await one<PersonRow>(q, `INSERT INTO people(holding_id, display_name, telegram_user_id, password_hash) VALUES ($1,$2,$3,$4) RETURNING *`,
    [holdingId, p.displayName, p.telegramUserId ?? null, p.password ? hashPassword(p.password) : null]))!;
  for (const c of p.companyIds) {
    await q.query(`INSERT INTO grants(person_id, action, object_type, object_id, expires_at) VALUES ($1,'read','company',$2,$3)`, [person.id, c, p.expiresAt ?? null]);
  }
  return person;
}

export async function getPerson(q: Queryable, id: string): Promise<PersonRow> {
  const r = await one<PersonRow>(q, 'SELECT * FROM people WHERE id = $1', [id]);
  if (!r) throw new DomainError('person.not_found', 404);
  return r;
}

export const personByTelegram = (q: Queryable, tgId: number) => one<PersonRow>(q, 'SELECT * FROM people WHERE telegram_user_id = $1', [tgId]);

export async function loginWithPassword(q: Queryable, personId: string, password: string): Promise<PersonRow> {
  const r = await one<PersonRow & { password_hash: string | null }>(q, 'SELECT * FROM people WHERE id = $1', [personId]).catch(() => undefined);
  if (!r || !checkPassword(password, r.password_hash)) throw new DomainError('auth.invalid_credentials', 401);
  if (r.status === 'suspended') throw new DomainError('auth.suspended', 403);
  return r;
}

export const personByEmail = (q: Queryable, email: string) => one<PersonRow>(q, 'SELECT * FROM people WHERE lower(email) = lower($1)', [email.trim()]);

/** Sign-in by email (preferred) — same generic error for unknown email and wrong password. */
export async function loginWithEmail(q: Queryable, email: string, password: string): Promise<PersonRow> {
  const r = await personByEmail(q, email);
  if (!r || !checkPassword(password, r.password_hash ?? null)) throw new DomainError('auth.invalid_credentials', 401);
  if (r.status === 'suspended') throw new DomainError('auth.suspended', 403);
  return r;
}

export const effectiveRole = (p: PersonRow): PersonRole => (p.is_owner ? 'owner' : (p.role ?? 'auditor'));

export async function readableCompanyIds(q: Queryable, personId: string): Promise<string[]> {
  return (await q.query<{ object_id: string }>(`SELECT object_id FROM grants WHERE person_id = $1 AND action = 'read' AND object_type = 'company'
    AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`, [personId])).map((r) => r.object_id);
}

export interface SessionRow { token_hash: string; subject_kind: 'person' | 'agent'; person_id: string | null; agent_id: string | null; channel: DecisionChannel; created_at: Date; expires_at: Date; revoked_at: Date | null }

export async function createSession(q: Queryable, s: { personId?: string; agentId?: string; channel: DecisionChannel; ttlSeconds: number; now?: Date }): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const now = s.now ?? new Date();
  const expiresAt = new Date(now.getTime() + s.ttlSeconds * 1000);
  await q.query(`INSERT INTO sessions(token_hash, subject_kind, person_id, agent_id, channel, created_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [sha256(token), s.personId ? 'person' : 'agent', s.personId ?? null, s.agentId ?? null, s.channel, now, expiresAt]);
  return { token, expiresAt };
}

export async function findSession(q: Queryable, token: string, now = new Date()): Promise<SessionRow | undefined> {
  const s = await one<SessionRow>(q, 'SELECT * FROM sessions WHERE token_hash = $1', [sha256(token)]);
  if (!s || s.revoked_at || new Date(s.expires_at) <= now) return undefined;
  return s;
}

export async function revokeSession(q: Queryable, token: string): Promise<void> {
  await q.query('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1', [sha256(token)]);
}

export async function revokeAgentSessions(q: Queryable, agentId: string): Promise<number> {
  const rows = await q.query<{ token_hash: string }>(
    'UPDATE sessions SET revoked_at = now() WHERE agent_id = $1 AND revoked_at IS NULL RETURNING token_hash',
    [agentId],
  );
  return rows.length;
}
