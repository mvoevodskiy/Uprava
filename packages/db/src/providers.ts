import { validateProvider, type ProviderAuthMode, type ProviderInput, type ProviderType } from '@uprava/core';
import { json, one, type Queryable } from './client';
import { DomainError, guarded } from './errors';
import { getAgent } from './agents';
import { getCompany } from './companies';

/** Model provider / subscription instance (secret_ref only, never a value). */
export interface ProviderRow {
  id: string; slug: string; name: string; provider_type: ProviderType; auth_mode: ProviderAuthMode;
  base_url: string | null; model_name: string | null; secret_ref: string | null; extra_params: Record<string, unknown>;
  enabled: boolean; priority: number; company_id: string | null; rate_limit_per_min: number | null; monthly_cost_limit_minor: number | null;
  created_at: Date; updated_at: Date;
  /** Subscription connection state (migration 013); not a secret. */
  auth_status?: 'disconnected' | 'pending' | 'connected' | 'expired' | 'error';
  credentials_sealed?: string | null;
  subscription_auth_mode?: string;
  is_uprava_default?: boolean;
}
export interface BindingRow { agent_id: string; provider_id: string; priority: number; created_at: Date }

function check(p: ProviderInput): void {
  const e = validateProvider(p);
  if (e) throw new DomainError(e.code, 422, { field: e.field });
  if (p.priority !== undefined && (!Number.isSafeInteger(p.priority) || p.priority < 0 || p.priority > 10_000)) throw new DomainError('validation', 422, { field: 'priority' });
}

export async function createProvider(q: Queryable, p: ProviderInput): Promise<ProviderRow> {
  check(p);
  if (p.companyId) await getCompany(q, p.companyId);
  const dup = await q.query('SELECT 1 FROM model_providers WHERE slug = $1', [p.slug]);
  if (dup.length) throw new DomainError('provider.duplicate_slug', 409, { slug: p.slug });
  return (await guarded(one<ProviderRow>(q, `INSERT INTO model_providers(slug, name, provider_type, auth_mode, base_url, model_name, secret_ref, extra_params, enabled, priority, company_id, rate_limit_per_min, monthly_cost_limit_minor)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13) RETURNING *`,
    [p.slug, p.name, p.providerType, p.authMode, p.baseUrl ?? null, p.modelName ?? null, p.secretRef || null, json(p.extraParams ?? {}), p.enabled ?? true, p.priority ?? 100,
      p.companyId ?? null, p.rateLimitPerMin ?? null, p.monthlyCostLimitMinor ?? null])))!;
}

export const listProviders = (q: Queryable, f: { companyIds?: string[] | null; enabledOnly?: boolean } = {}) =>
  q.query<ProviderRow>(`SELECT * FROM model_providers
    WHERE ($1::uuid[] IS NULL OR company_id IS NULL OR company_id = ANY($1)) AND ($2::boolean IS NOT TRUE OR enabled)
    ORDER BY enabled DESC, priority, provider_type, slug`, [f.companyIds ?? null, f.enabledOnly ?? null]);

export async function getProvider(q: Queryable, id: string): Promise<ProviderRow> {
  const r = await one<ProviderRow>(q, 'SELECT * FROM model_providers WHERE id = $1', [id]).catch(() => undefined);
  if (!r) throw new DomainError('provider.not_found', 404, { id });
  return r;
}

const toInput = (r: ProviderRow): ProviderInput => ({
  slug: r.slug, name: r.name, providerType: r.provider_type, authMode: r.auth_mode, baseUrl: r.base_url, modelName: r.model_name, secretRef: r.secret_ref,
  extraParams: r.extra_params, enabled: r.enabled, priority: r.priority, companyId: r.company_id, rateLimitPerMin: r.rate_limit_per_min, monthlyCostLimitMinor: r.monthly_cost_limit_minor,
});

/** Partial update; the merged record is validated as a whole. Type and slug are immutable (create a new instance instead). */
export async function updateProvider(q: Queryable, id: string, patch: Partial<Omit<ProviderInput, 'slug' | 'providerType'>>): Promise<ProviderRow> {
  const cur = await getProvider(q, id);
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  const next: ProviderInput = { ...toInput(cur), ...defined };
  check(next);
  if (next.companyId) await getCompany(q, next.companyId);
  return (await guarded(one<ProviderRow>(q, `UPDATE model_providers SET name=$2, auth_mode=$3, base_url=$4, model_name=$5, secret_ref=$6, extra_params=$7::jsonb, enabled=$8, priority=$9,
      company_id=$10, rate_limit_per_min=$11, monthly_cost_limit_minor=$12 WHERE id=$1 RETURNING *`,
    [id, next.name, next.authMode, next.baseUrl ?? null, next.modelName ?? null, next.secretRef || null, json(next.extraParams ?? {}), next.enabled ?? true, next.priority ?? 100,
      next.companyId ?? null, next.rateLimitPerMin ?? null, next.monthlyCostLimitMinor ?? null])))!;
}

/** Bind a provider to an agent (holding-wide providers or the agent's own company only). */
export async function bindAgentProvider(q: Queryable, agentId: string, providerId: string, priority = 100): Promise<BindingRow> {
  const a = await getAgent(q, agentId);
  const p = await getProvider(q, providerId);
  if (p.company_id && p.company_id !== a.company_id) throw new DomainError('provider.company_mismatch', 422, { agentId, providerId });
  return (await guarded(one<BindingRow>(q, `INSERT INTO agent_provider_bindings(agent_id, provider_id, priority) VALUES ($1,$2,$3)
    ON CONFLICT (agent_id, provider_id) DO UPDATE SET priority = EXCLUDED.priority RETURNING *`, [agentId, providerId, priority])))!;
}
export const unbindAgentProvider = (q: Queryable, agentId: string, providerId: string) =>
  q.query('DELETE FROM agent_provider_bindings WHERE agent_id = $1 AND provider_id = $2', [agentId, providerId]);
export const listAgentProviders = (q: Queryable, agentId: string) =>
  q.query<ProviderRow & { binding_priority: number }>(`SELECT p.*, b.priority AS binding_priority FROM agent_provider_bindings b JOIN model_providers p ON p.id = b.provider_id
    WHERE b.agent_id = $1 ORDER BY b.priority, p.priority`, [agentId]);


/** Stores an API key sealed by the API layer (AES-256-GCM). The plaintext never reaches this module's callers' responses. */
export async function storeProviderApiKey(q: Queryable, id: string, sealed: string, secretRef: string): Promise<ProviderRow> {
  await q.query(`UPDATE model_providers SET credentials_sealed = $2, secret_ref = $3, auth_mode = 'api_key',
    subscription_auth_mode = 'api_key', auth_status = 'connected', account_label = COALESCE(account_label, 'API key'), last_error = NULL
    WHERE id = $1`, [id, sealed, secretRef]);
  return getProvider(q, id);
}

/** Public shape for API and audit: the reference is shown only as "set / not set" plus its scheme. */
export function publicProvider(r: ProviderRow) {
  return {
    id: r.id, slug: r.slug, name: r.name, providerType: r.provider_type, authMode: r.auth_mode, baseUrl: r.base_url, modelName: r.model_name,
    secretRef: r.secret_ref, extraParams: r.extra_params, enabled: r.enabled, priority: r.priority, companyId: r.company_id,
    rateLimitPerMin: r.rate_limit_per_min, monthlyCostLimitMinor: r.monthly_cost_limit_minor == null ? null : Number(r.monthly_cost_limit_minor),
    createdAt: r.created_at, updatedAt: r.updated_at, authStatus: r.auth_status ?? null,
    hasSecret: !!r.secret_ref || !!r.credentials_sealed,
    hasCredentials: !!r.credentials_sealed,
    isUpravaDefault: !!r.is_uprava_default,
  };
}
