/** Per-repository forge config, verified webhook deliveries and gated merges (decision 2026-12-17). */
import { SECRET_REF_RE, findRawSecret, parseForgeBaseUrl } from '@uprava/core';
import { json, one, type Queryable } from './client';
import { DomainError, guarded } from './errors';
import type { RepoRow } from './companies';

export interface RepoForgeRow extends RepoRow {
  forge_project_path: string | null; forge_api_url: string | null; forge_token_ref: string | null; forge_webhook_secret_ref: string | null;
  forge_webhook_signing_ref: string | null; forge_ca_ref: string | null; forge_webhook_allowlist: string[]; forge_merge_targets: string[];
}

export interface ForgePatch {
  projectPath?: string | null; apiUrl?: string | null; tokenRef?: string | null; webhookSecretRef?: string | null; webhookSigningRef?: string | null;
  caRef?: string | null; webhookAllowlist?: string[]; mergeTargets?: string[];
}

const PATH_RE = /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)+$/;
const CIDR_RE = /^([0-9]{1,3}(\.[0-9]{1,3}){3}(\/([0-9]|[12][0-9]|3[0-2]))?|[0-9a-fA-F:]+(\/([0-9]{1,2}|1[01][0-9]|12[0-8]))?)$/;
const BRANCH_RE = /^[A-Za-z0-9._\/-]{1,200}$/;

export async function getRepositoryForge(q: Queryable, id: string): Promise<RepoForgeRow> {
  const r = await one<RepoForgeRow>(q, 'SELECT * FROM repositories WHERE id::text = $1', [id]);
  if (!r) throw new DomainError('repo.not_found', 404, { id });
  return r;
}

/** Validates and applies forge fields. Raw secrets are rejected: only references (vault://…, env:…) are stored. */
export async function updateRepositoryForge(q: Queryable, id: string, p: ForgePatch): Promise<RepoForgeRow> {
  const cur = await getRepositoryForge(q, id);
  const pick = <K extends keyof ForgePatch>(k: K, col: keyof RepoForgeRow) => (p[k] === undefined ? cur[col] : p[k]);
  const projectPath = pick('projectPath', 'forge_project_path') as string | null;
  if (projectPath && (!PATH_RE.test(projectPath) || projectPath.split('/').some((s) => s === '.' || s === '..'))) throw new DomainError('repo.invalid_project_path', 422, { projectPath });
  if (projectPath && cur.hosting.startsWith('gitflic') && projectPath.split('/').length !== 2) throw new DomainError('repo.invalid_project_path', 422, { projectPath, hint: 'ownerAlias/projectAlias' });
  let apiUrl = pick('apiUrl', 'forge_api_url') as string | null;
  if (apiUrl) { const u = parseForgeBaseUrl(apiUrl); if (!u) throw new DomainError('repo.invalid_api_url', 422, { apiUrl }); apiUrl = u.url; }
  const refs: Record<string, string | null> = {
    tokenRef: pick('tokenRef', 'forge_token_ref') as string | null, webhookSecretRef: pick('webhookSecretRef', 'forge_webhook_secret_ref') as string | null,
    webhookSigningRef: pick('webhookSigningRef', 'forge_webhook_signing_ref') as string | null, caRef: pick('caRef', 'forge_ca_ref') as string | null,
  };
  for (const [field, v] of Object.entries(refs)) {
    if (!v) continue;
    if (!SECRET_REF_RE.test(v)) throw new DomainError(findRawSecret({ v }, field) ? 'repo.raw_secret' : 'repo.invalid_secret_ref', 422, { field });
  }
  if (refs.webhookSigningRef && !cur.hosting.startsWith('gitlab')) throw new DomainError('repo.signing_gitlab_only', 422, { field: 'webhookSigningRef' });
  const allow = (p.webhookAllowlist ?? cur.forge_webhook_allowlist).map((s) => s.trim()).filter(Boolean);
  const bad = allow.find((a) => !CIDR_RE.test(a));
  if (bad) throw new DomainError('repo.invalid_allowlist', 422, { entry: bad });
  const targets = (p.mergeTargets ?? cur.forge_merge_targets).map((s) => s.trim()).filter(Boolean);
  const badT = targets.find((t) => !BRANCH_RE.test(t));
  if (badT) throw new DomainError('validation', 422, { field: 'mergeTargets', entry: badT });
  return (await guarded(one<RepoForgeRow>(q, `UPDATE repositories SET forge_project_path = $2, forge_api_url = $3, forge_token_ref = $4, forge_webhook_secret_ref = $5,
    forge_webhook_signing_ref = $6, forge_ca_ref = $7, forge_webhook_allowlist = $8, forge_merge_targets = $9 WHERE id = $1 RETURNING *`,
  [cur.id, projectPath || null, apiUrl || null, refs.tokenRef || null, refs.webhookSecretRef || null, refs.webhookSigningRef || null, refs.caRef || null, allow, targets])))!;
}

export async function recordWebhookDelivery(q: Queryable, d: { repositoryId: string; deliveryId: string; authMethod: 'hmac' | 'token'; eventKind: string; event: unknown }): Promise<{ id: string | null; duplicate: boolean }> {
  const r = await one<{ id: string }>(q, `INSERT INTO forge_webhook_deliveries(repository_id, delivery_id, auth_method, event_kind, event) VALUES ($1,$2,$3,$4,$5::jsonb)
    ON CONFLICT (repository_id, delivery_id) DO NOTHING RETURNING id`, [d.repositoryId, d.deliveryId.slice(0, 200), d.authMethod, d.eventKind, json(d.event)]);
  return { id: r?.id ?? null, duplicate: !r };
}
export const listWebhookDeliveries = (q: Queryable, repositoryId: string, limit = 50) =>
  q.query<{ id: string; delivery_id: string; auth_method: string; event_kind: string; event: unknown; received_at: Date }>(
    'SELECT id, delivery_id, auth_method, event_kind, event, received_at FROM forge_webhook_deliveries WHERE repository_id = $1 ORDER BY received_at DESC LIMIT $2', [repositoryId, Math.min(200, Math.max(1, limit))]);

export interface ForgeMergeRow {
  id: string; repository_id: string; company_id: string; mr_iid: number; head_sha: string; target_branch: string;
  status: 'requested' | 'awaiting_card' | 'approved' | 'merged' | 'failed' | 'rejected'; card_id: string | null; requested_by: string;
  gate: Record<string, unknown>; merge_commit_sha: string | null; error_code: string | null; created_at: Date; updated_at: Date;
}

/** One row per (repo, MR, head SHA): repeated requests for the same head return the existing row. */
export async function upsertForgeMerge(q: Queryable, m: { repositoryId: string; companyId: string; mrIid: number; headSha: string; targetBranch: string; requestedBy: string; gate: unknown }): Promise<{ merge: ForgeMergeRow; duplicate: boolean }> {
  const ins = await one<ForgeMergeRow>(q, `INSERT INTO forge_merges(repository_id, company_id, mr_iid, head_sha, target_branch, status, requested_by, gate)
    VALUES ($1,$2,$3,lower($4),$5,'requested',$6,$7::jsonb) ON CONFLICT (repository_id, mr_iid, head_sha) DO NOTHING RETURNING *`,
  [m.repositoryId, m.companyId, m.mrIid, m.headSha, m.targetBranch, m.requestedBy, json(m.gate)]);
  if (ins) return { merge: ins, duplicate: false };
  return { merge: (await one<ForgeMergeRow>(q, 'SELECT * FROM forge_merges WHERE repository_id = $1 AND mr_iid = $2 AND head_sha = lower($3)', [m.repositoryId, m.mrIid, m.headSha]))!, duplicate: true };
}
export async function getForgeMerge(q: Queryable, id: string): Promise<ForgeMergeRow> {
  const r = await one<ForgeMergeRow>(q, 'SELECT * FROM forge_merges WHERE id::text = $1', [id]);
  if (!r) throw new DomainError('forge.merge_not_found', 404, { id });
  return r;
}
export async function setForgeMergeStatus(q: Queryable, id: string, s: { status: ForgeMergeRow['status']; cardId?: string; mergeCommitSha?: string | null; errorCode?: string | null; gate?: unknown }): Promise<ForgeMergeRow> {
  return (await one<ForgeMergeRow>(q, `UPDATE forge_merges SET status = $2, card_id = coalesce($3, card_id), merge_commit_sha = coalesce($4, merge_commit_sha), error_code = $5,
    gate = coalesce($6::jsonb, gate), updated_at = now() WHERE id = $1 RETURNING *`, [id, s.status, s.cardId ?? null, s.mergeCommitSha ?? null, s.errorCode ?? null, s.gate === undefined ? null : json(s.gate)]))!;
}
export const listForgeMerges = (q: Queryable, repositoryId: string) =>
  q.query<ForgeMergeRow>('SELECT * FROM forge_merges WHERE repository_id = $1 ORDER BY created_at DESC LIMIT 100', [repositoryId]);
