
/**
 * Codex (ChatGPT subscription / Codex CLI) and Grok (xAI subscription / Grok CLI) login protocols and inference.
 * Protocol details verified against the openai/codex and xai-org/grok-build sources.
 * Secrets (tokens, keys, device secrets, PKCE verifiers) are stored sealed and never logged or returned.
 */
import { createHash, randomBytes } from 'node:crypto';
import { resolveChatCompletionsUrl, resolveModelsUrl } from '@uprava/core';
import * as D from '@uprava/db';
import { DomainError } from '@uprava/db';
import type { Deps } from './context';
import { sealJson, unsealJson } from './secret-seal';

export type SubscriptionKind = 'codex' | 'grok_build';
export const SUBSCRIPTION_KINDS: SubscriptionKind[] = ['codex', 'grok_build'];

export interface LlmRuntime {
  fetch?: typeof fetch;
  /** Bearer accepted by /api/v1/internal/llm/complete (RUNNER_API_TOKEN, same value as PAPERCLIP_API_TOKEN in core). */
  runnerToken?: string;
  codexClientVersion?: string;
  grokClientVersion?: string;
}

export const SLOT_DEFAULTS: Record<SubscriptionKind, { slug: string; name: string; model: string }> = {
  codex: { slug: 'codex', name: 'Codex (подписка ChatGPT)', model: 'gpt-5.2-codex' },
  grok_build: { slug: 'grok-build', name: 'Grok (подписка xAI)', model: 'grok-4.6' },
};

// ── endpoints & constants ──
const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
const CODEX_ISSUER = 'https://auth.openai.com';
const CODEX_DEVICE_VERIFICATION = 'https://auth.openai.com/codex/device';
const CODEX_DEVICE_REDIRECT = 'https://auth.openai.com/deviceauth/callback';
const CODEX_PKCE_REDIRECT = 'http://localhost:1455/auth/callback';
const CODEX_SCOPE = 'openid profile email offline_access api.connectors.read api.connectors.invoke';
const CODEX_BACKEND = 'https://chatgpt.com/backend-api/codex';
const OPENAI_API = 'https://api.openai.com/v1';

const GROK_CLIENT_ID = 'b1a00492-073a-47ea-816f-4c329264a828';
const GROK_ISSUER = 'https://auth.x.ai';
const GROK_AUTHORIZE = 'https://auth.x.ai/oauth2/authorize'; // from OIDC discovery of https://auth.x.ai
const GROK_TOKEN = 'https://auth.x.ai/oauth2/token';
const GROK_DEVICE = 'https://auth.x.ai/oauth2/device/code';
const GROK_REVOKE = 'https://auth.x.ai/oauth2/revoke';
const GROK_PKCE_REDIRECT = 'http://127.0.0.1:56121/callback';
const GROK_SCOPES = 'openid profile email offline_access grok-cli:access api:access conversations:read conversations:write workspaces:read workspaces:write';
const GROK_PROXY = 'https://cli-chat-proxy.grok.com/v1';
const XAI_API = 'https://api.x.ai/v1';

const FLOW_TTL_MS = 15 * 60_000;
const REFRESH_MARGIN_MS = 2 * 60_000;
const HTTP_TIMEOUT_MS = 30_000;

/** Stored (sealed) credentials. */
export interface StoredCredentials {
  mode: 'oauth' | 'api_key';
  accessToken?: string;
  refreshToken?: string;
  idToken?: string;
  accountId?: string;
  apiKey?: string;
  email?: string;
  plan?: string;
  /** epoch ms */
  expiresAt?: number;
  fedramp?: boolean;
}

export interface ChatToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
  name?: string;
}
export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}
export type ToolChoice = 'auto' | 'none';
export interface CompletionInput {
  messages: ChatMessage[];
  model?: string | null;
  maxTokens?: number | null;
  tools?: ToolDefinition[];
  toolChoice?: ToolChoice;
}
export interface CompletionResult {
  text: string;
  toolCalls?: ChatToolCall[];
  finishReason?: string | null;
  model: string;
  providerId: string;
  providerType: string;
  usage: { inputTokens: number | null; cachedTokens?: number | null; outputTokens: number | null; reasoningTokens?: number | null; totalTokens: number | null; providerCostMinor?: number | null };
}

const runtime = (deps: Deps): LlmRuntime => deps.llm ?? {};
const f = (deps: Deps): typeof fetch => runtime(deps).fetch ?? fetch;

export function jwtClaims(token: string | undefined): Record<string, unknown> {
  if (!token) return {};
  const part = token.split('.')[1];
  if (!part) return {};
  try { return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>; } catch { return {}; }
}

function pkcePair() {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

async function http(deps: Deps, url: string, init: RequestInit): Promise<{ status: number; json: any; text: string }> {
  let res: Response;
  try {
    res = await f(deps)(url, { ...init, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
  } catch {
    throw new DomainError('llm.upstream_unreachable', 502, { host: new URL(url).host });
  }
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, json, text };
}
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
const FORM_HEADERS = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };

function grokHeaders(deps: Deps): Record<string, string> {
  return { 'x-grok-client-version': runtime(deps).grokClientVersion ?? '1.0.45' };
}

export function kindOf(p: { provider_type: string }): SubscriptionKind {
  if (p.provider_type === 'codex' || p.provider_type === 'grok_build') return p.provider_type;
  throw new DomainError('llm.unsupported_provider_type', 422, { providerType: p.provider_type, supported: SUBSCRIPTION_KINDS });
}

// ── credential metadata ──
function codexIdentity(c: StoredCredentials): void {
  const claims = jwtClaims(c.idToken);
  const auth = (claims['https://api.openai.com/auth'] ?? {}) as Record<string, unknown>;
  const profile = (claims['https://api.openai.com/profile'] ?? {}) as Record<string, unknown>;
  const email = (typeof claims.email === 'string' && claims.email) || (typeof profile.email === 'string' && profile.email) || undefined;
  if (email) c.email = email;
  if (typeof auth.chatgpt_plan_type === 'string') c.plan = auth.chatgpt_plan_type;
  if (!c.accountId && typeof auth.chatgpt_account_id === 'string') c.accountId = auth.chatgpt_account_id;
  if (auth.chatgpt_account_is_fedramp === true) c.fedramp = true;
}
function tokenExpiry(c: StoredCredentials, expiresIn?: unknown): void {
  if (typeof expiresIn === 'number' && expiresIn > 0) { c.expiresAt = Date.now() + expiresIn * 1000; return; }
  const exp = jwtClaims(c.accessToken).exp;
  if (typeof exp === 'number') c.expiresAt = exp * 1000;
}
export function accountLabel(kind: SubscriptionKind, c: StoredCredentials): string {
  if (c.mode === 'api_key') return kind === 'codex' ? 'API key (OpenAI)' : 'API key (xAI)';
  const parts = [c.email, c.plan].filter(Boolean) as string[];
  if (!parts.length && c.accountId) parts.push('account ' + c.accountId);
  return parts.join(' · ') || (kind === 'codex' ? 'ChatGPT' : 'Grok');
}

function credsOf(deps: Deps, p: D.SubscriptionProviderRow): StoredCredentials | undefined {
  return unsealJson<StoredCredentials>(deps, p.credentials_sealed);
}

async function saveConnected(deps: Deps, p: D.SubscriptionProviderRow, c: StoredCredentials, authMode: D.SubscriptionAuthMode) {
  const kind = kindOf(p);
  await D.updateSubscription(deps.db, p.id, {
    credentialsSealed: sealJson(deps, c), subscriptionAuthMode: authMode, authStatus: 'connected',
    accountLabel: accountLabel(kind, c), expiresAt: c.expiresAt ? new Date(c.expiresAt) : null, lastError: null,
  });
  await D.deleteProviderFlows(deps.db, p.id);
}

// ── token exchange helpers ──
async function codexExchangeCode(deps: Deps, code: string, verifier: string, redirectUri: string): Promise<StoredCredentials> {
  const r = await http(deps, CODEX_ISSUER + '/oauth/token', {
    method: 'POST', headers: FORM_HEADERS,
    body: form({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: CODEX_CLIENT_ID, redirect_uri: redirectUri }),
  });
  if (r.status !== 200 || typeof r.json?.access_token !== 'string') throw new DomainError('llm.token_exchange_failed', 502, { provider: 'codex', status: r.status });
  const c: StoredCredentials = { mode: 'oauth', accessToken: r.json.access_token, refreshToken: r.json.refresh_token, idToken: r.json.id_token };
  codexIdentity(c);
  tokenExpiry(c, r.json.expires_in);
  return c;
}

async function grokExchangeCode(deps: Deps, code: string, verifier: string, redirectUri: string): Promise<StoredCredentials> {
  const r = await http(deps, GROK_TOKEN, {
    method: 'POST', headers: { ...FORM_HEADERS, ...grokHeaders(deps) },
    body: form({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: GROK_CLIENT_ID, code_verifier: verifier }),
  });
  if (r.status !== 200 || typeof r.json?.access_token !== 'string') throw new DomainError('llm.token_exchange_failed', 502, { provider: 'grok_build', status: r.status });
  return grokFromTokens(r.json);
}

function grokFromTokens(t: any, prev?: StoredCredentials): StoredCredentials {
  const c: StoredCredentials = { mode: 'oauth', accessToken: t.access_token, refreshToken: t.refresh_token ?? prev?.refreshToken, idToken: t.id_token ?? prev?.idToken };
  const claims = { ...jwtClaims(c.accessToken), ...jwtClaims(c.idToken) };
  if (typeof claims.email === 'string') c.email = claims.email; else if (prev?.email) c.email = prev.email;
  if (prev?.plan) c.plan = prev.plan;
  tokenExpiry(c, t.expires_in);
  return c;
}

// ── device code ──
interface DevicePayload { deviceAuthId?: string; deviceCode?: string; userCode: string; interval: number }

export async function deviceStart(deps: Deps, p: D.SubscriptionProviderRow, now: Date) {
  const kind = kindOf(p);
  let payload: DevicePayload;
  let out: Record<string, unknown>;
  if (kind === 'codex') {
    const r = await http(deps, CODEX_ISSUER + '/api/accounts/deviceauth/usercode', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: CODEX_CLIENT_ID }),
    });
    if (r.status !== 200 || !r.json?.device_auth_id) throw new DomainError('llm.device_start_failed', 502, { provider: kind, status: r.status });
    const interval = Math.max(1, Number(r.json.interval) || 5);
    payload = { deviceAuthId: String(r.json.device_auth_id), userCode: String(r.json.user_code ?? r.json.usercode ?? ''), interval };
    out = { userCode: payload.userCode, verificationUri: CODEX_DEVICE_VERIFICATION, verificationUriComplete: null, interval, expiresIn: FLOW_TTL_MS / 1000 };
  } else {
    const r = await http(deps, GROK_DEVICE, {
      method: 'POST', headers: { ...FORM_HEADERS, ...grokHeaders(deps), 'x-grok-client-surface': 'headless' },
      body: form({ client_id: GROK_CLIENT_ID, scope: GROK_SCOPES, referrer: 'grok-build' }),
    });
    if (r.status !== 200 || !r.json?.device_code) throw new DomainError('llm.device_start_failed', 502, { provider: kind, status: r.status });
    const interval = Math.max(1, Number(r.json.interval) || 5);
    payload = { deviceCode: String(r.json.device_code), userCode: String(r.json.user_code ?? ''), interval };
    out = {
      userCode: payload.userCode, verificationUri: r.json.verification_uri ?? 'https://accounts.x.ai/oauth2/device',
      verificationUriComplete: r.json.verification_uri_complete ?? null, interval, expiresIn: Number(r.json.expires_in) || FLOW_TTL_MS / 1000,
    };
  }
  const expiresAt = new Date(now.getTime() + Math.min(FLOW_TTL_MS, (Number(out.expiresIn) || 900) * 1000));
  const flow = await D.createAuthFlow(deps.db, { providerId: p.id, flowType: 'device', payloadSealed: sealJson(deps, payload), expiresAt });
  if (p.auth_status !== 'connected') await D.updateSubscription(deps.db, p.id, { authStatus: 'pending', subscriptionAuthMode: 'oauth_device' });
  return { flowId: flow.id, providerId: p.id, providerType: kind, expiresAt, ...out };
}

export async function devicePoll(deps: Deps, p: D.SubscriptionProviderRow, now: Date, flowId?: string | null) {
  const kind = kindOf(p);
  const flow = await D.latestAuthFlow(deps.db, p.id, 'device', flowId);
  if (!flow) throw new DomainError('llm.flow_not_found', 404, { flowType: 'device' });
  if (new Date(flow.expires_at).getTime() <= now.getTime()) {
    await D.deleteAuthFlow(deps.db, flow.id);
    if (p.auth_status === 'pending') await D.updateSubscription(deps.db, p.id, { authStatus: 'disconnected' });
    return { status: 'expired' as const, flowId: flow.id };
  }
  const payload = unsealJson<DevicePayload>(deps, flow.payload_sealed);
  if (!payload) throw new DomainError('llm.flow_unreadable', 409, {});
  let creds: StoredCredentials | undefined;
  if (kind === 'codex') {
    const r = await http(deps, CODEX_ISSUER + '/api/accounts/deviceauth/token', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ device_auth_id: payload.deviceAuthId, user_code: payload.userCode }),
    });
    if (r.status === 403 || r.status === 404) return { status: 'pending' as const, flowId: flow.id, interval: payload.interval };
    if (r.status !== 200 || !r.json?.authorization_code) throw new DomainError('llm.device_poll_failed', 502, { provider: kind, status: r.status });
    creds = await codexExchangeCode(deps, String(r.json.authorization_code), String(r.json.code_verifier), CODEX_DEVICE_REDIRECT);
  } else {
    const r = await http(deps, GROK_TOKEN, {
      method: 'POST', headers: { ...FORM_HEADERS, ...grokHeaders(deps) },
      body: form({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: payload.deviceCode!, client_id: GROK_CLIENT_ID }),
    });
    if (r.status === 200 && typeof r.json?.access_token === 'string') creds = grokFromTokens(r.json);
    else {
      const err = r.json?.error;
      if (err === 'authorization_pending') return { status: 'pending' as const, flowId: flow.id, interval: payload.interval };
      if (err === 'slow_down') return { status: 'pending' as const, flowId: flow.id, interval: payload.interval + 5 };
      await D.deleteAuthFlow(deps.db, flow.id);
      if (p.auth_status === 'pending') await D.updateSubscription(deps.db, p.id, { authStatus: 'disconnected' });
      if (err === 'expired_token') return { status: 'expired' as const, flowId: flow.id };
      if (err === 'access_denied') return { status: 'denied' as const, flowId: flow.id };
      throw new DomainError('llm.device_poll_failed', 502, { provider: kind, status: r.status });
    }
  }
  await saveConnected(deps, p, creds!, 'oauth_device');
  return { status: 'connected' as const, flowId: flow.id };
}

// ── PKCE ──
interface PkcePayload { verifier: string; state: string; nonce?: string; redirectUri: string }

export async function pkceStart(deps: Deps, p: D.SubscriptionProviderRow, now: Date) {
  const kind = kindOf(p);
  const { verifier, challenge } = pkcePair();
  const state = randomBytes(24).toString('base64url');
  let authorizeUrl: string;
  let redirectUri: string;
  const payload: PkcePayload = { verifier, state, redirectUri: '' };
  if (kind === 'codex') {
    redirectUri = CODEX_PKCE_REDIRECT;
    const q = new URLSearchParams({
      response_type: 'code', client_id: CODEX_CLIENT_ID, redirect_uri: redirectUri, scope: CODEX_SCOPE,
      code_challenge: challenge, code_challenge_method: 'S256', state,
      id_token_add_organizations: 'true', codex_cli_simplified_flow: 'true', originator: 'codex_cli_rs',
    });
    authorizeUrl = CODEX_ISSUER + '/oauth/authorize?' + q;
  } else {
    redirectUri = GROK_PKCE_REDIRECT;
    const nonce = randomBytes(16).toString('base64url');
    payload.nonce = nonce;
    const q = new URLSearchParams({
      response_type: 'code', client_id: GROK_CLIENT_ID, redirect_uri: redirectUri, scope: GROK_SCOPES,
      code_challenge: challenge, code_challenge_method: 'S256', state, nonce, referrer: 'grok-build',
    });
    authorizeUrl = GROK_AUTHORIZE + '?' + q;
  }
  payload.redirectUri = redirectUri;
  const expiresAt = new Date(now.getTime() + FLOW_TTL_MS);
  const flow = await D.createAuthFlow(deps.db, { providerId: p.id, flowType: 'pkce', state, payloadSealed: sealJson(deps, payload), expiresAt });
  if (p.auth_status !== 'connected') await D.updateSubscription(deps.db, p.id, { authStatus: 'pending', subscriptionAuthMode: 'oauth_pkce' });
  return { flowId: flow.id, providerId: p.id, providerType: kind, authorizeUrl, redirectUri, state, expiresAt };
}

/** Accepts a full redirect URL, a query string, or a bare code (then state may be sent separately). */
export function parseRedirectInput(input: string): { code?: string; state?: string; error?: string; isUrl: boolean } {
  const s = input.trim();
  if (!s) return { isUrl: false };
  let qs: string | undefined;
  const isUrl = /^https?:\/\//i.test(s);
  if (isUrl) { try { qs = new URL(s).search.slice(1); } catch { qs = undefined; } }
  else if (s.startsWith('?') || /(^|&)(code|error|state)=/.test(s)) qs = s.replace(/^\?/, '');
  if (qs === undefined) return { code: s, isUrl: false };
  const p = new URLSearchParams(qs);
  return { code: p.get('code') ?? undefined, state: p.get('state') ?? undefined, error: p.get('error') ?? undefined, isUrl };
}

export async function pkceComplete(deps: Deps, p: D.SubscriptionProviderRow, now: Date, input: { redirectUrl?: string; code?: string; state?: string; flowId?: string | null }) {
  const kind = kindOf(p);
  const flow = await D.latestAuthFlow(deps.db, p.id, 'pkce', input.flowId);
  if (!flow) throw new DomainError('llm.flow_not_found', 404, { flowType: 'pkce' });
  if (new Date(flow.expires_at).getTime() <= now.getTime()) { await D.deleteAuthFlow(deps.db, flow.id); throw new DomainError('llm.flow_expired', 409, {}); }
  const payload = unsealJson<PkcePayload>(deps, flow.payload_sealed);
  if (!payload) throw new DomainError('llm.flow_unreadable', 409, {});
  const parsed = parseRedirectInput(input.redirectUrl ?? input.code ?? '');
  if (parsed.error) throw new DomainError('llm.authorization_denied', 422, { error: String(parsed.error).slice(0, 80) });
  const code = parsed.code;
  if (!code) throw new DomainError('validation', 422, { field: 'redirectUrl' });
  const state = parsed.state ?? input.state;
  if (state !== undefined) {
    if (state !== payload.state) throw new DomainError('llm.state_mismatch', 422, {});
  } else if (parsed.isUrl) {
    throw new DomainError('llm.state_missing', 422, {});
  }
  const creds = kind === 'codex'
    ? await codexExchangeCode(deps, code, payload.verifier, payload.redirectUri)
    : await grokExchangeCode(deps, code, payload.verifier, payload.redirectUri);
  await saveConnected(deps, p, creds, 'oauth_pkce');
  return { status: 'connected' as const };
}

// ── import ──
function parseJsonObject(v: unknown, field: string): Record<string, any> {
  let o = v;
  if (typeof v === 'string') { try { o = JSON.parse(v); } catch { throw new DomainError('llm.invalid_auth_json', 422, { field }); } }
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new DomainError('llm.invalid_auth_json', 422, { field });
  return o as Record<string, any>;
}
const strOrU = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export function parseCodexAuthJson(v: unknown): StoredCredentials {
  const o = parseJsonObject(v, 'authJson');
  const t = o.tokens && typeof o.tokens === 'object' ? o.tokens as Record<string, unknown> : {};
  const access = strOrU(t.access_token);
  if (access) {
    const c: StoredCredentials = { mode: 'oauth', accessToken: access, refreshToken: strOrU(t.refresh_token), idToken: strOrU(t.id_token), accountId: strOrU(t.account_id) };
    codexIdentity(c);
    tokenExpiry(c);
    return c;
  }
  const key = strOrU(o.OPENAI_API_KEY);
  if (key) return { mode: 'api_key', apiKey: key };
  throw new DomainError('llm.invalid_auth_json', 422, { field: 'authJson', expected: 'tokens.access_token or OPENAI_API_KEY' });
}

export function parseGrokAuthJson(v: unknown): StoredCredentials {
  const o = parseJsonObject(v, 'authJson');
  const entries: Record<string, any>[] = [];
  if (strOrU(o.key) || strOrU(o.access_token)) entries.push(o);
  else {
    const preferred = GROK_ISSUER + '::' + GROK_CLIENT_ID;
    if (o[preferred] && typeof o[preferred] === 'object') entries.push(o[preferred]);
    for (const [k, e] of Object.entries(o)) if (k !== preferred && e && typeof e === 'object') entries.push(e as Record<string, any>);
  }
  for (const e of entries) {
    const access = strOrU(e.key) ?? strOrU(e.access_token);
    if (!access) continue;
    const c: StoredCredentials = { mode: 'oauth', accessToken: access, refreshToken: strOrU(e.refresh_token), email: strOrU(e.email) };
    if (!c.email) { const em = jwtClaims(access).email; if (typeof em === 'string') c.email = em; }
    if (e.expires_at) { const t = new Date(e.expires_at).getTime(); if (Number.isFinite(t)) c.expiresAt = t; }
    if (!c.expiresAt) tokenExpiry(c);
    return c;
  }
  const key = strOrU(o.XAI_API_KEY);
  if (key) return { mode: 'api_key', apiKey: key };
  throw new DomainError('llm.invalid_auth_json', 422, { field: 'authJson', expected: 'scoped entry with key' });
}

export async function importCredentials(deps: Deps, p: D.SubscriptionProviderRow, b: { authJson?: unknown; apiKey?: unknown }) {
  const kind = kindOf(p);
  let c: StoredCredentials;
  let mode: D.SubscriptionAuthMode;
  if (b.apiKey !== undefined && b.apiKey !== null && b.apiKey !== '') {
    if (typeof b.apiKey !== 'string' || b.apiKey.trim().length < 8 || b.apiKey.length > 512) throw new DomainError('validation', 422, { field: 'apiKey' });
    c = { mode: 'api_key', apiKey: b.apiKey.trim() };
    mode = 'api_key';
  } else if (b.authJson !== undefined) {
    c = kind === 'codex' ? parseCodexAuthJson(b.authJson) : parseGrokAuthJson(b.authJson);
    mode = c.mode === 'api_key' ? 'api_key' : 'auth_json';
  } else throw new DomainError('validation', 422, { field: 'authJson|apiKey' });
  await saveConnected(deps, p, c, mode);
  return { mode, kind };
}

// ── refresh ──
export async function refreshCredentials(deps: Deps, p: D.SubscriptionProviderRow, c: StoredCredentials): Promise<StoredCredentials> {
  const kind = kindOf(p);
  if (c.mode !== 'oauth' || !c.refreshToken) throw new DomainError('llm.refresh_unavailable', 409, { providerId: p.id });
  let next: StoredCredentials;
  if (kind === 'codex') {
    const r = await http(deps, CODEX_ISSUER + '/oauth/token', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ client_id: CODEX_CLIENT_ID, grant_type: 'refresh_token', refresh_token: c.refreshToken }),
    });
    if (r.status !== 200 || typeof r.json?.access_token !== 'string') {
      await markRefreshFailure(deps, p, r.status);
      throw new DomainError('llm.refresh_failed', 502, { provider: kind, status: r.status });
    }
    next = { ...c, accessToken: r.json.access_token, refreshToken: r.json.refresh_token ?? c.refreshToken, idToken: r.json.id_token ?? c.idToken };
    if (r.json.id_token) codexIdentity(next);
    next.expiresAt = undefined;
    tokenExpiry(next, r.json.expires_in);
  } else {
    const r = await http(deps, GROK_TOKEN, {
      method: 'POST', headers: { ...FORM_HEADERS, ...grokHeaders(deps) },
      body: form({ grant_type: 'refresh_token', refresh_token: c.refreshToken, client_id: GROK_CLIENT_ID }),
    });
    if (r.status !== 200 || typeof r.json?.access_token !== 'string') {
      await markRefreshFailure(deps, p, r.status);
      throw new DomainError('llm.refresh_failed', 502, { provider: kind, status: r.status });
    }
    next = { ...grokFromTokens(r.json, c), accountId: c.accountId };
  }
  await D.updateSubscription(deps.db, p.id, {
    credentialsSealed: sealJson(deps, next), authStatus: 'connected', accountLabel: accountLabel(kind, next),
    expiresAt: next.expiresAt ? new Date(next.expiresAt) : null, lastError: null,
  });
  return next;
}

async function markRefreshFailure(deps: Deps, p: D.SubscriptionProviderRow, status: number) {
  const permanent = status === 400 || status === 401 || status === 403;
  await D.updateSubscription(deps.db, p.id, { authStatus: permanent ? 'expired' : 'error', lastError: 'refresh_failed_http_' + status });
}

export function storedCredentials(deps: Deps, p: D.SubscriptionProviderRow): StoredCredentials | undefined { return credsOf(deps, p); }

/** Returns usable credentials, refreshing the access token when it expires in < 2 minutes. */
/** Resolves an external secret reference (env:NAME) to a key, for providers registered before direct key entry. */
function keyFromRef(ref: string | null | undefined): string | undefined {
  const m = /^env:(?:\/\/)?([A-Za-z_][A-Za-z0-9_]*)$/.exec(ref ?? '');
  const v = m ? process.env[m[1]!] : undefined;
  return v && v.trim() ? v.trim() : undefined;
}

const OPENAI_COMPATIBLE_DEFAULTS: Record<string, string> = {
  codex: OPENAI_API,
  grok_build: XAI_API,
  qwen: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
};

export async function freshCredentials(deps: Deps, p: D.SubscriptionProviderRow, now: Date, force = false): Promise<StoredCredentials> {
  let c = credsOf(deps, p);
  if (!c) {
    const k = keyFromRef(p.secret_ref);
    if (k) c = { mode: 'api_key', apiKey: k };
  }
  // A key resolved from an env: reference has no stored connection state; treat it as usable.
  const fromRef = !p.credentials_sealed && !!c;
  if (!c || (p.auth_status === 'disconnected' && !fromRef)) throw new DomainError('llm.not_connected', 409, { providerId: p.id });
  if (c.mode === 'oauth' && c.refreshToken && (force || (c.expiresAt !== undefined && c.expiresAt - now.getTime() < REFRESH_MARGIN_MS))) {
    return refreshCredentials(deps, p, c);
  }
  return c;
}

// ── inference ──
function splitMessages(msgs: ChatMessage[]) {
  const system = msgs.filter((m) => m.role === 'system').map((m) => m.content ?? '').filter(Boolean).join('\n\n');
  const rest = msgs.filter((m) => m.role !== 'system').map((m) => ({
    role: m.role === 'assistant' ? 'assistant' as const : 'user' as const,
    content: m.content ?? (m.tool_calls ? JSON.stringify(m.tool_calls) : ''),
  }));
  return { system, rest };
}

export function parseResponsesSse(text: string): { text: string; usage?: any; model?: string; error?: string } {
  let out = '';
  let done = '';
  let usage: any;
  let model: string | undefined;
  let error: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') continue;
    let ev: any;
    try { ev = JSON.parse(data); } catch { continue; }
    if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') out += ev.delta;
    else if (ev.type === 'response.completed' || ev.type === 'response.incomplete') {
      usage = ev.response?.usage; model = ev.response?.model;
      if (!out) done = textFromResponseOutput(ev.response);
    } else if (ev.type === 'response.failed' || ev.type === 'error') {
      error = String(ev.response?.error?.code ?? ev.error?.code ?? ev.code ?? 'response_failed').slice(0, 80);
    }
  }
  if (!out && !done && text.trim().startsWith('{')) {
    try { const j = JSON.parse(text); done = textFromResponseOutput(j); usage = j.usage; model = j.model; } catch { /* ignore */ }
  }
  return { text: out || done, usage, model, error };
}
function textFromResponseOutput(resp: any): string {
  if (!resp || !Array.isArray(resp.output)) return typeof resp?.output_text === 'string' ? resp.output_text : '';
  const parts: string[] = [];
  for (const item of resp.output) {
    if (item?.type === 'message' && Array.isArray(item.content)) for (const c of item.content) if (c?.type === 'output_text' && typeof c.text === 'string') parts.push(c.text);
  }
  return parts.join('');
}

function usageOf(u: any): CompletionResult['usage'] {
  if (!u || typeof u !== 'object') return { inputTokens: null, outputTokens: null, totalTokens: null };
  const i = u.input_tokens ?? u.prompt_tokens;
  const c = u.prompt_tokens_details?.cached_tokens ?? u.input_tokens_details?.cached_tokens ?? u.cache_read_input_tokens ?? u.cached_tokens;
  const o = u.output_tokens ?? u.completion_tokens;
  const r = u.completion_tokens_details?.reasoning_tokens ?? u.output_tokens_details?.reasoning_tokens ?? u.reasoning_tokens;
  const t = u.total_tokens ?? (typeof i === 'number' && typeof o === 'number' ? i + o : null);
  const rawCostRub = typeof u.cost_rub === 'number' ? u.cost_rub : null;
  const providerCostMinor = rawCostRub !== null && Number.isFinite(rawCostRub) && rawCostRub >= 0 ? Math.round(rawCostRub * 100) : null;
  return {
    inputTokens: typeof i === 'number' ? i : null,
    outputTokens: typeof o === 'number' ? o : null,
    totalTokens: typeof t === 'number' ? t : null,
    ...(typeof c === 'number' ? { cachedTokens: c } : {}),
    ...(typeof r === 'number' ? { reasoningTokens: r } : {}),
    ...(providerCostMinor !== null ? { providerCostMinor } : {}),
  };
}

async function codexResponses(deps: Deps, c: StoredCredentials, model: string, input: CompletionInput) {
  const { system, rest } = splitMessages(input.messages);
  const ver = runtime(deps).codexClientVersion ?? '0.55.0';
  const headers: Record<string, string> = {
    'content-type': 'application/json', accept: 'text/event-stream', authorization: 'Bearer ' + c.accessToken,
    originator: 'codex_cli_rs', 'user-agent': 'codex_cli_rs/' + ver,
  };
  if (c.accountId) headers['chatgpt-account-id'] = c.accountId;
  if (c.fedramp) headers['x-openai-fedramp'] = 'true';
  const body: Record<string, unknown> = {
    model, instructions: system || 'You are a helpful assistant.',
    input: rest.map((m) => ({ type: 'message', role: m.role, content: [{ type: m.role === 'assistant' ? 'output_text' : 'input_text', text: m.content }] })),
    store: false, stream: true,
  };
  let res: Response;
  try { res = await f(deps)(CODEX_BACKEND + '/responses', { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(180_000) }); }
  catch { throw new DomainError('llm.upstream_unreachable', 502, { host: 'chatgpt.com' }); }
  const text = await res.text();
  return { status: res.status, text };
}

const RESERVED_CHAT_BODY_KEYS = new Set(['model', 'messages', 'stream', 'tools', 'tool_choice']);
const SECRET_SCRUB_RE = /(Bearer\s+[A-Za-z0-9._-]+|\bsk-[A-Za-z0-9_-]{8,}|\bxai-[A-Za-z0-9_-]{8,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+)?)/gi;

function sanitizeUpstreamDetail(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  let s = typeof raw === 'string' ? raw : typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
  s = s.replace(SECRET_SCRUB_RE, '[redacted]').replace(/\s+/g, ' ').trim();
  if (!s) return undefined;
  return s.length > 240 ? s.slice(0, 237) + '...' : s;
}

function extractUpstreamDetail(json: any, rawText?: string): string | undefined {
  const fromJson = json?.error?.message ?? (typeof json?.error === 'string' ? json.error : undefined) ?? json?.message ?? json?.detail;
  return sanitizeUpstreamDetail(fromJson ?? rawText);
}

function extractMessageText(message: any, hasToolCalls = false): string {
  const content = message?.content;
  const primary = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((x: any) => (typeof x === 'string' ? x : typeof x?.text === 'string' ? x.text : typeof x?.content === 'string' ? x.content : '')).join('')
      : '';
  if (primary) return primary;
  if (!hasToolCalls && typeof message?.reasoning_content === 'string' && message.reasoning_content.trim()) return message.reasoning_content;
  return '';
}

function extractToolCalls(message: any): ChatToolCall[] {
  const raw = message?.tool_calls;
  if (!Array.isArray(raw)) return [];
  const out: ChatToolCall[] = [];
  for (let i = 0; i < raw.length; i++) {
    const tc = raw[i];
    const name = tc?.function?.name;
    if (typeof name !== 'string' || !name.trim()) continue;
    const rawArgs = tc?.function?.arguments;
    const args = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs ?? {});
    out.push({
      id: typeof tc?.id === 'string' && tc.id.trim() ? tc.id : 'call_' + i,
      type: 'function',
      function: { name: name.trim(), arguments: args },
    });
  }
  return out;
}

async function chatCompletions(deps: Deps, url: string, headers: Record<string, string>, model: string, input: CompletionInput, extraParams?: Record<string, unknown> | null) {
  const body: Record<string, unknown> = {};
  if (extraParams && typeof extraParams === 'object' && !Array.isArray(extraParams)) {
    for (const [k, v] of Object.entries(extraParams)) {
      if (!RESERVED_CHAT_BODY_KEYS.has(k) && v !== undefined) body[k] = v;
    }
  }
  body.model = model;
  body.messages = input.messages;
  body.stream = false;
  if (input.tools && input.tools.length > 0) {
    body.tools = input.tools;
    if (input.toolChoice) body.tool_choice = input.toolChoice;
  }
  if (input.maxTokens && body.max_completion_tokens === undefined) body.max_tokens = input.maxTokens;
  let res: Response;
  try {
    res = await f(deps)(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000),
    });
  } catch (err) {
    const detail = sanitizeUpstreamDetail(err instanceof Error ? err.message : String(err));
    throw new DomainError('llm.upstream_unreachable', 502, { host: new URL(url).host, ...(detail ? { detail } : {}) });
  }
  let text: string;
  try {
    text = await res.text();
  } catch (err) {
    // Upstream closed the connection mid-body ("terminated") or the 180 s timeout fired while streaming the body.
    const detail = sanitizeUpstreamDetail(err instanceof Error ? err.message : String(err));
    throw new DomainError('llm.upstream_unreachable', 502, { host: new URL(url).host, ...(detail ? { detail } : {}) });
  }
  let json: any;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, json, rawText: text };
}

type InferOutcome = {
  status: number;
  detail?: string;
  result?: { text: string; toolCalls?: ChatToolCall[]; finishReason?: string | null; model: string; usage: CompletionResult['usage'] };
};

function chatResult(r: { status: number; json: any; rawText?: string }, model: string): InferOutcome {
  if (r.status !== 200) return { status: r.status, detail: extractUpstreamDetail(r.json, r.rawText) };
  const choice = r.json?.choices?.[0];
  const msg = choice?.message;
  const toolCalls = extractToolCalls(msg);
  const text = extractMessageText(msg, toolCalls.length > 0);
  const finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : null;
  return {
    status: 200,
    result: {
      text,
      ...(toolCalls.length ? { toolCalls } : {}),
      finishReason,
      model: typeof r.json?.model === 'string' ? r.json.model : model,
      usage: usageOf(r.json?.usage),
    },
  };
}

/** Anthropic Messages API (claude providers without an OpenAI-compatible base URL). */
async function anthropicMessages(deps: Deps, base: string, apiKey: string, model: string, input: CompletionInput) {
  const { system, rest } = splitMessages(input.messages);
  const body: Record<string, unknown> = { model, max_tokens: input.maxTokens ?? 4096, messages: rest.map((m) => ({ role: m.role, content: m.content })) };
  if (system) body.system = system;
  const url = base.replace(/\/+$/, '') + '/messages';
  let res: Response;
  try { res = await f(deps)(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }, body: JSON.stringify(body), signal: AbortSignal.timeout(180_000) }); }
  catch { throw new DomainError('llm.upstream_unreachable', 502, { host: new URL(url).host }); }
  const rawText = await res.text();
  let j: any;
  try { j = JSON.parse(rawText); } catch { j = undefined; }
  if (res.status !== 200) return { status: res.status, detail: extractUpstreamDetail(j, rawText) };
  const text = Array.isArray(j?.content) ? j.content.map((x: any) => (x?.type === 'text' && typeof x.text === 'string' ? x.text : '')).join('') : '';
  return { status: 200, result: { text, model: typeof j?.model === 'string' ? j.model : model, usage: usageOf(j?.usage) } };
}

/** Providers other than Codex / Grok subscriptions: OpenAI-compatible chat completions with the stored API key. */
async function inferGeneric(deps: Deps, p: D.SubscriptionProviderRow, c: StoredCredentials, input: CompletionInput): Promise<InferOutcome> {
  const key = c.mode === 'api_key' ? c.apiKey : c.accessToken;
  if (!key) throw new DomainError('llm.not_connected', 409, { providerId: p.id });
  const model = (input.model && input.model.trim()) || p.model_name || '';
  if (!model) throw new DomainError('llm.model_required', 409, { providerId: p.id });
  const base = (p.base_url || OPENAI_COMPATIBLE_DEFAULTS[p.provider_type] || (p.provider_type === 'claude' ? 'https://api.anthropic.com/v1' : '')).trim().replace(/\/+$/, '');
  if (!base) throw new DomainError('provider.base_url_required', 409, { providerId: p.id, field: 'baseUrl' });
  if (p.provider_type === 'claude' && !/\/chat\/completions$/i.test(base) && /(^|\.)anthropic\.com$/.test(new URL(base).host)) return anthropicMessages(deps, base, key, model, input);
  const url = resolveChatCompletionsUrl(base);
  return chatResult(await chatCompletions(deps, url, { authorization: 'Bearer ' + key }, model, input, p.extra_params), model);
}

async function inferOnce(deps: Deps, p: D.SubscriptionProviderRow, c: StoredCredentials, input: CompletionInput) {
  if (p.provider_type !== 'codex' && p.provider_type !== 'grok_build') return inferGeneric(deps, p, c, input);
  const kind = kindOf(p);
  const model = (input.model && input.model.trim()) || p.model_name || SLOT_DEFAULTS[kind].model;
  if (kind === 'codex' && c.mode === 'oauth') {
    const r = await codexResponses(deps, c, model, input);
    if (r.status !== 200) {
      let j: any; try { j = JSON.parse(r.text); } catch { j = undefined; }
      return { status: r.status, detail: extractUpstreamDetail(j, r.text) };
    }
    const parsed = parseResponsesSse(r.text);
    if (parsed.error && !parsed.text) return { status: 502, detail: sanitizeUpstreamDetail(parsed.error) };
    return { status: 200, result: { text: parsed.text, model: parsed.model ?? model, usage: usageOf(parsed.usage) } };
  }
  let url: string;
  let headers: Record<string, string>;
  if (kind === 'codex') { url = OPENAI_API + '/chat/completions'; headers = { authorization: 'Bearer ' + c.apiKey }; }
  else if (c.mode === 'api_key') { url = XAI_API + '/chat/completions'; headers = { authorization: 'Bearer ' + c.apiKey }; }
  else {
    url = GROK_PROXY + '/chat/completions';
    headers = { authorization: 'Bearer ' + c.accessToken, 'x-xai-token-auth': 'xai-grok-cli', ...grokHeaders(deps), 'x-grok-model-override': model };
  }
  return chatResult(await chatCompletions(deps, url, headers, model, input, p.extra_params), model);
}

/** Completion through a connected provider; refreshes expiring tokens and retries once after a 401. */
export async function completeWithProvider(deps: Deps, providerId: string, input: CompletionInput, now: Date): Promise<CompletionResult> {
  let p = await D.getSubscriptionProvider(deps.db, providerId);
  if (!p.enabled) throw new DomainError('llm.provider_disabled', 409, { providerId });
  if (!input.messages.length) throw new DomainError('validation', 422, { field: 'messages' });
  let c = await freshCredentials(deps, p, now);
  let r = await inferOnce(deps, p, c, input);
  if (r.status === 401 && c.mode === 'oauth' && c.refreshToken) {
    c = await refreshCredentials(deps, p, c);
    r = await inferOnce(deps, p, c, input);
  }
  if (r.status !== 200 || !r.result) {
    await D.updateSubscription(deps.db, p.id, { lastError: 'inference_failed_http_' + r.status });
    throw new DomainError('llm.inference_failed', 502, { providerId, provider: p.slug, status: r.status, ...('detail' in r && r.detail ? { detail: r.detail } : {}) });
  }
  p = await D.getSubscriptionProvider(deps.db, providerId);
  return { ...r.result, providerId: p.id, providerType: p.provider_type };
}

// ── test connection ──
export async function testConnection(deps: Deps, p: D.SubscriptionProviderRow, now: Date) {
  const generic = p.provider_type !== 'codex' && p.provider_type !== 'grok_build';
  const kind: SubscriptionKind = generic ? 'codex' : kindOf(p);
  const c0 = await freshCredentials(deps, p, now);
  let c = c0;
  let url: string;
  let headers: Record<string, string>;
  if (kind === 'codex' && c.mode === 'oauth') {
    url = CODEX_BACKEND + '/models?client_version=' + encodeURIComponent(runtime(deps).codexClientVersion ?? '0.55.0');
    headers = { authorization: 'Bearer ' + c.accessToken, originator: 'codex_cli_rs' };
    if (c.accountId) headers['chatgpt-account-id'] = c.accountId;
  } else if (generic) {
    const base = (p.base_url || OPENAI_COMPATIBLE_DEFAULTS[p.provider_type] || (p.provider_type === 'claude' ? 'https://api.anthropic.com/v1' : '')).trim().replace(/\/+$/, '');
    if (!base) throw new DomainError('provider.base_url_required', 409, { providerId: p.id, field: 'baseUrl' });
    url = resolveModelsUrl(base);
    headers = p.provider_type === 'claude' && /(^|\.)anthropic\.com$/.test(new URL(base).host)
      ? { 'x-api-key': c.apiKey ?? '', 'anthropic-version': '2023-06-01' } : { authorization: 'Bearer ' + (c.apiKey ?? c.accessToken) };
  } else if (kind === 'codex') { url = OPENAI_API + '/models'; headers = { authorization: 'Bearer ' + c.apiKey }; }
  else if (c.mode === 'api_key') { url = XAI_API + '/models'; headers = { authorization: 'Bearer ' + c.apiKey }; }
  else { url = GROK_PROXY + '/models'; headers = { authorization: 'Bearer ' + c.accessToken, 'x-xai-token-auth': 'xai-grok-cli', ...grokHeaders(deps) }; }
  let status = 0;
  let models: string[] = [];
  const get = async () => {
    const res = await f(deps)(url, { method: 'GET', headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
    return res;
  };
  try {
    let res = await get();
    if (res.status === 401 && c.mode === 'oauth' && c.refreshToken) {
      c = await refreshCredentials(deps, p, c);
      headers.authorization = 'Bearer ' + c.accessToken;
      res = await get();
    }
    status = res.status;
    if (status === 200) models = modelIds(await res.json().catch(() => undefined));
  } catch { status = 0; }
  const success = status === 200;
  const updated = await D.updateSubscription(deps.db, p.id, {
    lastTestedAt: now,
    lastError: success ? null : (status ? 'test_failed_http_' + status : 'test_failed_unreachable'),
    ...(success ? { authStatus: 'connected' as const } : status === 401 || status === 403 ? { authStatus: 'expired' as const } : {}),
  });
  return { success, status, models: models.slice(0, 100), provider: D.publicSubscription(updated) };
}
function modelIds(j: any): string[] {
  const arr = Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : [];
  return arr.map((m: any) => (typeof m === 'string' ? m : m?.id ?? m?.slug ?? m?.model)).filter((x: unknown): x is string => typeof x === 'string');
}

// ── disconnect ──
export async function disconnect(deps: Deps, p: D.SubscriptionProviderRow) {
  const kind = kindOf(p);
  const c = credsOf(deps, p);
  let revoked = false;
  if (kind === 'grok_build' && c?.mode === 'oauth') {
    const tok = c.refreshToken ?? c.accessToken;
    if (tok) {
      try {
        const r = await http(deps, GROK_REVOKE, {
          method: 'POST', headers: { ...FORM_HEADERS, ...grokHeaders(deps) },
          body: form({ token: tok, token_type_hint: c.refreshToken ? 'refresh_token' : 'access_token', client_id: GROK_CLIENT_ID }),
        });
        revoked = r.status >= 200 && r.status < 300;
      } catch { revoked = false; }
    }
  }
  await D.deleteProviderFlows(deps.db, p.id);
  const updated = await D.updateSubscription(deps.db, p.id, {
    credentialsSealed: null, subscriptionAuthMode: 'none', authStatus: 'disconnected', accountLabel: null, expiresAt: null, lastError: null,
  });
  if (updated.is_uprava_default) await D.setUpravaDefaultProvider(deps.db, null);
  return { revoked, provider: await D.getSubscriptionProvider(deps.db, p.id) };
}

// ── runner routing ──
/** Provider for a runner call: explicit providerId → agent's bound connected subscription provider → Uprava default. */
export async function resolveProviderForRunner(deps: Deps, ref: { providerId?: string | null; agentId?: string | null }): Promise<D.SubscriptionProviderRow> {
  if (ref.providerId) return D.getSubscriptionProvider(deps.db, ref.providerId);
  if (ref.agentId) {
    const bound = await D.listAgentBoundProviders(deps.db, ref.agentId);
    const pick = bound.find((b) => (b.provider_type === 'codex' || b.provider_type === 'grok_build') && b.credentials_sealed)
      ?? bound.find((b) => b.credentials_sealed);
    if (pick) return pick;
  }
  const def = await D.getUpravaDefaultProvider(deps.db);
  if (def) return def;
  throw new DomainError('llm.no_provider', 409, {});
}

export function normalizeMessages(b: Record<string, unknown>): ChatMessage[] {
  const out: ChatMessage[] = [];
  if (typeof b.system === 'string' && b.system.trim()) out.push({ role: 'system', content: b.system });
  if (Array.isArray(b.messages)) {
    for (const m of b.messages) {
      if (!m || typeof m !== 'object') throw new DomainError('validation', 422, { field: 'messages' });
      const raw = m as Record<string, unknown>;
      const role = raw.role;
      const content = raw.content;
      if (role === 'system' || role === 'user') {
        if (typeof content !== 'string') throw new DomainError('validation', 422, { field: 'messages' });
        out.push({ role, content });
      } else if (role === 'assistant') {
        const hasCalls = Array.isArray(raw.tool_calls) && raw.tool_calls.length > 0;
        if (content !== null && content !== undefined && typeof content !== 'string') {
          throw new DomainError('validation', 422, { field: 'messages' });
        }
        let toolCalls: ChatToolCall[] | undefined;
        if (hasCalls) {
          toolCalls = [];
          for (const tc of raw.tool_calls as unknown[]) {
            if (!tc || typeof tc !== 'object') throw new DomainError('validation', 422, { field: 'messages' });
            const tco = tc as Record<string, unknown>;
            const fn = tco.function as Record<string, unknown> | undefined;
            if (typeof tco.id !== 'string' || !tco.id.trim() || !fn || typeof fn.name !== 'string' || !fn.name.trim() || typeof fn.arguments !== 'string') {
              throw new DomainError('validation', 422, { field: 'messages' });
            }
            toolCalls.push({ id: tco.id, type: 'function', function: { name: fn.name, arguments: fn.arguments } });
          }
        }
        const msgContent = typeof content === 'string' ? content : (hasCalls ? null : '');
        out.push({ role: 'assistant', content: msgContent, ...(toolCalls ? { tool_calls: toolCalls } : {}) });
      } else if (role === 'tool') {
        const toolCallId = raw.tool_call_id;
        if (typeof content !== 'string' || typeof toolCallId !== 'string' || !toolCallId.trim()) {
          throw new DomainError('validation', 422, { field: 'messages' });
        }
        const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : undefined;
        out.push({ role: 'tool', tool_call_id: toolCallId, content, ...(name ? { name } : {}) });
      } else {
        throw new DomainError('validation', 422, { field: 'messages' });
      }
    }
  } else if (typeof b.prompt === 'string' && b.prompt.trim()) out.push({ role: 'user', content: b.prompt });
  if (!out.some((m) => m.role !== 'system')) throw new DomainError('validation', 422, { field: 'messages|prompt' });
  const total = out.reduce((n, m) => n + (m.content?.length ?? 0) + (m.tool_calls ? m.tool_calls.reduce((s, tc) => s + tc.function.name.length + tc.function.arguments.length, 0) : 0), 0);
  if (total > 400_000) throw new DomainError('validation', 413, { field: 'messages' });
  return out;
}

export function normalizeTools(b: Record<string, unknown>): ToolDefinition[] | undefined {
  if (b.tools === undefined || b.tools === null) return undefined;
  if (!Array.isArray(b.tools)) throw new DomainError('validation', 422, { field: 'tools' });
  if (b.tools.length === 0) return undefined;
  const out: ToolDefinition[] = [];
  for (const item of b.tools) {
    if (!item || typeof item !== 'object') throw new DomainError('validation', 422, { field: 'tools' });
    const t = item as Record<string, unknown>;
    const fn = t.function as Record<string, unknown> | undefined;
    if (t.type !== 'function' || !fn || typeof fn !== 'object' || typeof fn.name !== 'string' || !fn.name.trim()) {
      throw new DomainError('validation', 422, { field: 'tools' });
    }
    out.push({
      type: 'function',
      function: {
        name: fn.name.trim(),
        ...(typeof fn.description === 'string' ? { description: fn.description } : {}),
        ...(fn.parameters && typeof fn.parameters === 'object' && !Array.isArray(fn.parameters)
          ? { parameters: fn.parameters as Record<string, unknown> }
          : {}),
      },
    });
  }
  return out;
}

export function normalizeToolChoice(b: Record<string, unknown>): ToolChoice | undefined {
  const raw = b.toolChoice ?? b.tool_choice;
  if (raw === undefined || raw === null) return undefined;
  if (raw === 'auto' || raw === 'none') return raw;
  throw new DomainError('validation', 422, { field: 'toolChoice' });
}
