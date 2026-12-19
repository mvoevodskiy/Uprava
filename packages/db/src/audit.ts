import type { ActorKind, DecisionChannel } from '@uprava/core';
import { json, one, type Queryable } from './client';

export interface AuditInput {
  actorKind: ActorKind;
  actorId: string;
  action: string;
  objectType: string;
  objectId?: string | null;
  companyId?: string | null;
  decision?: 'allow' | 'deny' | 'card' | 'executed' | 'failed' | null;
  opaDecisionId?: string | null;
  channel?: DecisionChannel | null;
  /** Never put secrets here. */
  payload?: Record<string, unknown>;
}

export interface AuditRow {
  id: number; occurred_at: Date; actor_kind: ActorKind; actor_id: string; action: string; object_type: string;
  object_id: string | null; company_id: string | null; decision: string | null; channel: string | null;
  payload: Record<string, unknown>; prev_hash: string; hash: string;
}

const SECRET_KEYS = /pass(word)?|secret|token|totp|cookie|api[_-]?key|initdata/i;
const TOKEN_COUNT_KEYS = /^(input|output|prompt|completion|cached|reasoning|total)_?tokens$/i;

/** Drops secret-looking keys recursively before anything is written to audit [v0.4, 05], keeping numeric LLM token counters visible. */
export function scrub(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, (!TOKEN_COUNT_KEYS.test(k) && SECRET_KEYS.test(k)) ? '[redacted]' : scrub(x)]));
  }
  return v;
}

/** Append-only writer. The DB trigger computes prev_hash/hash under an advisory lock (chain order = id). */
export async function appendAudit(q: Queryable, a: AuditInput): Promise<AuditRow> {
  const row = await one<AuditRow>(q, `
    INSERT INTO audit_log(actor_kind, actor_id, action, object_type, object_id, company_id, decision, opa_decision_id, channel, payload)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) RETURNING *`,
  [a.actorKind, a.actorId, a.action, a.objectType, a.objectId ?? null, a.companyId ?? null, a.decision ?? null,
    a.opaDecisionId ?? null, a.channel ?? null, json(scrub(a.payload ?? {}))]);
  return row!;
}

export async function listAudit(q: Queryable, f: { limit?: number; objectType?: string; objectId?: string; afterId?: number } = {}): Promise<AuditRow[]> {
  return q.query<AuditRow>(`
    SELECT * FROM audit_log
     WHERE ($1::text IS NULL OR object_type = $1) AND ($2::text IS NULL OR object_id = $2) AND id > $3
     ORDER BY id DESC LIMIT $4`, [f.objectType ?? null, f.objectId ?? null, f.afterId ?? 0, Math.min(f.limit ?? 100, 1000)]);
}

export interface ChainReport { ok: boolean; count: number; brokenAt?: number; reason?: 'hash_mismatch' | 'link_mismatch'; lastHash?: string }

/** Recomputes every row's hash and checks every prev_hash link. */
export async function verifyAuditChain(q: Queryable): Promise<ChainReport> {
  const rows = await q.query<{ id: number; prev_hash: string; hash: string; recomputed: string }>(`
    SELECT id, prev_hash, hash,
           audit_row_hash(prev_hash, occurred_at, actor_kind, actor_id, action, object_type, object_id, company_id, decision, payload) AS recomputed
      FROM audit_log ORDER BY id`);
  let prev = '0'.repeat(64);
  for (const r of rows) {
    if (r.prev_hash !== prev) return { ok: false, count: rows.length, brokenAt: r.id, reason: 'link_mismatch' };
    if (r.recomputed !== r.hash) return { ok: false, count: rows.length, brokenAt: r.id, reason: 'hash_mismatch' };
    prev = r.hash;
  }
  return { ok: true, count: rows.length, lastHash: rows.length ? prev : undefined };
}
