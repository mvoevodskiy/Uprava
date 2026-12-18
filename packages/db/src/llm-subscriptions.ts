import { one, type Queryable } from './client';
import { DomainError } from './errors';
import type { ProviderRow } from './providers';

export type SubscriptionAuthMode = 'none' | 'oauth_device' | 'oauth_pkce' | 'auth_json' | 'api_key';
export type SubscriptionAuthStatus = 'disconnected' | 'pending' | 'connected' | 'expired' | 'error';

/** model_providers row extended by migration 013. credentials_sealed is never exposed outside the API core. */
export interface SubscriptionProviderRow extends ProviderRow {
  credentials_sealed: string | null;
  subscription_auth_mode: SubscriptionAuthMode;
  auth_status: SubscriptionAuthStatus;
  account_label: string | null;
  expires_at: Date | null;
  last_tested_at: Date | null;
  last_error: string | null;
  is_uprava_default: boolean;
  bound_agents?: number | string;
}

export interface AuthFlowRow {
  id: string; provider_id: string; flow_type: 'device' | 'pkce'; state: string | null; payload_sealed: string;
  expires_at: Date; created_at: Date;
}

const SELECT = `SELECT p.*, (SELECT count(*) FROM agent_provider_bindings b WHERE b.provider_id = p.id)::int AS bound_agents FROM model_providers p`;

export const listSubscriptionProviders = (q: Queryable) =>
  q.query<SubscriptionProviderRow>(`${SELECT} ORDER BY p.is_uprava_default DESC, p.enabled DESC, p.priority, p.provider_type, p.slug`);

export async function getSubscriptionProvider(q: Queryable, id: string): Promise<SubscriptionProviderRow> {
  const r = await one<SubscriptionProviderRow>(q, `${SELECT} WHERE p.id::text = $1`, [id]).catch(() => undefined);
  if (!r) throw new DomainError('provider.not_found', 404, { id });
  return r;
}

export const findProviderBySlug = (q: Queryable, slug: string) =>
  one<SubscriptionProviderRow>(q, `${SELECT} WHERE p.slug = $1`, [slug]);

export const findProviderByType = (q: Queryable, type: string) =>
  one<SubscriptionProviderRow>(q, `${SELECT} WHERE p.provider_type = $1 ORDER BY p.enabled DESC, p.priority, p.created_at LIMIT 1`, [type]);

export interface SubscriptionPatch {
  credentialsSealed?: string | null;
  subscriptionAuthMode?: SubscriptionAuthMode;
  authStatus?: SubscriptionAuthStatus;
  accountLabel?: string | null;
  expiresAt?: Date | null;
  lastTestedAt?: Date | null;
  lastError?: string | null;
}

export async function updateSubscription(q: Queryable, id: string, p: SubscriptionPatch): Promise<SubscriptionProviderRow> {
  const sets: string[] = [];
  const vals: unknown[] = [id];
  const add = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if (p.credentialsSealed !== undefined) add('credentials_sealed', p.credentialsSealed);
  if (p.subscriptionAuthMode !== undefined) add('subscription_auth_mode', p.subscriptionAuthMode);
  if (p.authStatus !== undefined) add('auth_status', p.authStatus);
  if (p.accountLabel !== undefined) add('account_label', p.accountLabel);
  if (p.expiresAt !== undefined) add('expires_at', p.expiresAt);
  if (p.lastTestedAt !== undefined) add('last_tested_at', p.lastTestedAt);
  if (p.lastError !== undefined) add('last_error', p.lastError);
  if (sets.length) await q.query(`UPDATE model_providers SET ${sets.join(', ')} WHERE id = $1`, vals);
  return getSubscriptionProvider(q, id);
}

/** Makes one provider the default for Uprava itself (clears the previous default in the same transaction). */
export async function setUpravaDefaultProvider(q: Queryable, id: string | null): Promise<void> {
  await q.query('UPDATE model_providers SET is_uprava_default = false WHERE is_uprava_default AND ($1::text IS NULL OR id::text <> $1)', [id]);
  if (id) await q.query('UPDATE model_providers SET is_uprava_default = true WHERE id::text = $1', [id]);
}

export const getUpravaDefaultProvider = (q: Queryable) =>
  one<SubscriptionProviderRow>(q, `${SELECT} WHERE p.is_uprava_default`);

/** Enabled providers bound to an agent (by Uprava agent id or execution-layer agent id), primary first. */
export const listAgentBoundProviders = (q: Queryable, agentRef: string) =>
  q.query<SubscriptionProviderRow>(`SELECT p.*, b.priority AS binding_priority FROM agent_provider_bindings b
    JOIN model_providers p ON p.id = b.provider_id JOIN agents a ON a.id = b.agent_id
    WHERE (a.id::text = $1 OR a.exec_agent_id = $1) AND p.enabled
    ORDER BY b.priority, p.priority`, [agentRef]);

// ── auth flows ──
export async function createAuthFlow(q: Queryable, f: { providerId: string; flowType: 'device' | 'pkce'; state?: string | null; payloadSealed: string; expiresAt: Date }): Promise<AuthFlowRow> {
  await q.query('DELETE FROM llm_auth_flows WHERE provider_id = $1 AND flow_type = $2', [f.providerId, f.flowType]);
  return (await one<AuthFlowRow>(q, `INSERT INTO llm_auth_flows(provider_id, flow_type, state, payload_sealed, expires_at) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [f.providerId, f.flowType, f.state ?? null, f.payloadSealed, f.expiresAt]))!;
}

export const latestAuthFlow = (q: Queryable, providerId: string, flowType: 'device' | 'pkce', flowId?: string | null) =>
  one<AuthFlowRow>(q, `SELECT * FROM llm_auth_flows WHERE provider_id = $1 AND flow_type = $2 AND ($3::text IS NULL OR id::text = $3)
    ORDER BY created_at DESC LIMIT 1`, [providerId, flowType, flowId ?? null]);

export const deleteAuthFlow = (q: Queryable, id: string) => q.query('DELETE FROM llm_auth_flows WHERE id = $1', [id]);
export const deleteProviderFlows = (q: Queryable, providerId: string) => q.query('DELETE FROM llm_auth_flows WHERE provider_id = $1', [providerId]);

/** Safe metadata for API responses: no sealed data, no secrets. */
export function publicSubscription(r: SubscriptionProviderRow) {
  return {
    id: r.id, slug: r.slug, name: r.name, providerType: r.provider_type, providerAuthMode: r.auth_mode,
    modelName: r.model_name, baseUrl: r.base_url, enabled: r.enabled, companyId: r.company_id,
    authMode: r.subscription_auth_mode, authStatus: r.auth_status, accountLabel: r.account_label,
    expiresAt: r.expires_at, lastTestedAt: r.last_tested_at, lastError: r.last_error,
    hasCredentials: !!r.credentials_sealed, isUpravaDefault: r.is_uprava_default,
    boundAgents: Number(r.bound_agents ?? 0), createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
