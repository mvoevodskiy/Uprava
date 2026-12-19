import { randomUUID } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { SETTINGS, getDefinition, normalizeOpenAiBaseUrl, paramsHash, slugifyProviderName, verifyTelegramInitData, verifyTotp, evaluateRatio, totp, type SettingValue } from '@uprava/core';
import * as D from '@uprava/db';
import { DomainError, type Queryable } from '@uprava/db';
import type { Actor, Deps, Env } from './context';
import { registerBankRoutes } from './bank-routes';
import { metricsFor } from './metrics';
import { unseal } from './totp-seal';
import { sealJson } from './secret-seal';
import { forgePatchFrom, hasForgePatch, registerForgeRoutes } from './forge-routes';
import { registerTelegramRoutes } from './telegram';
import { createDigestService, registerDigestRoutes } from './digest';
import { activeSkillView } from './skill-routes';
import { metaFromPayload, runMeta, runOutputText, runSkill, runTrace, runUsage } from './skill-routes';
import { HeartbeatScheduler, getHeartbeatAgent, hasHeartbeatPatch, heartbeatView, parseHeartbeatPatch, updateHeartbeat, type HeartbeatAgentRow } from './heartbeat';


type C = Context<Env>;
export async function body(c: C): Promise<Record<string, unknown>> {
  const raw = await c.req.text();
  if (!raw) return {};
  const v = JSON.parse(raw);
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new DomainError('validation', 400, { message: 'JSON object expected' });
  return v as Record<string, unknown>;
}
export const str = (v: unknown, f: string): string => { if (typeof v !== 'string' || !v) throw new DomainError('validation', 422, { field: f }); return v; };
export const optStr = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
export const optInt = (v: unknown, f: string) => { if (v === undefined || v === null) return undefined; if (!Number.isSafeInteger(v)) throw new DomainError('validation', 422, { field: f }); return v as number; };

export function requireOwner(a: Actor): void { if (a.kind !== 'owner' && !a.delegated) throw new DomainError('auth.owner_only', 403); }
export const roleOf = (a: Actor) => a.role ?? (a.kind === 'owner' ? 'owner' : 'auditor');
/** Holding-wide management (owner or director): UI write controls for companies, agents, forge. */
export const INITIATIVE_TYPES = ['OWNER_DIRECTED', 'OWNER_SPONSORED_COMMERCIAL', 'AUTONOMOUS_COMMERCIAL', 'CLIENT_DELIVERY', 'INTERNAL_CAPABILITY', 'PARTNER_FUNDED'] as const;
export const seesAll = (a: Actor) => a.kind === 'owner' || (a.kind === 'observer' && !a.readable);
export const canManage = (a: Actor) => roleOf(a) === 'owner' || roleOf(a) === 'director';
export function canRead(a: Actor, companyId: string | null | undefined): void {
  if (a.kind === 'observer' && a.readable && companyId && !a.readable.includes(companyId)) throw new DomainError('not_found', 404);
  if (a.kind === 'agent' && companyId && a.companyId !== companyId) throw new DomainError('not_found', 404);
}
export function requireCompanyScope(a: Actor, companyId: string | null | undefined): void {
  if (a.kind === 'owner') return;
  if (a.kind === 'agent') {
    if (companyId && a.companyId !== companyId) throw new DomainError('auth.company_scope_forbidden', 403, { companyId });
    return;
  }
  if (a.readable) {
    if (!companyId || !a.readable.includes(companyId)) {
      throw new DomainError('auth.company_scope_forbidden', 403, { companyId: companyId ?? null });
    }
  }
}
export const opaActorKind = (a: Actor): 'system' | 'owner' | 'agent' | 'observer' =>
  a.kind === 'owner' ? 'system' : a.kind === 'agent' ? 'agent' : a.delegated ? 'owner' : 'observer';
const actorKind = (a: Actor) => (a.kind === 'agent' ? 'agent' : a.kind) as 'owner' | 'observer' | 'agent';
export const audit = (q: Queryable, a: Actor, action: string, objectType: string, objectId: string | null, extra: Partial<D.AuditInput> = {}) =>
  D.appendAudit(q, { actorKind: actorKind(a), actorId: a.id, action, objectType, objectId, channel: a.channel, ...extra });

export interface Helpers {
  body: typeof body; str: typeof str; optStr: typeof optStr; optInt: typeof optInt; requireOwner: typeof requireOwner; audit: typeof audit;
  authzInput: (q: Queryable, actor: { kind: string; id: string }, a: { class: string; companyId?: string | null; amountMinor?: number | null; extra?: Record<string, unknown> }, card?: Record<string, unknown>) => Promise<any>;
}

const SWITCHES = ['finance', 'payments', 'external_writes'] as const;

export function registerRoutes(app: Hono<Env>, deps: Deps, now: () => Date): void {
  const { db } = deps;
  const ns = () => now().getTime() * 1_000_000;

  // ── OPA input for actions and card approvals ──
  async function authzInput(q: Queryable, actor: { kind: string; id: string }, a: { class: string; companyId?: string | null; amountMinor?: number | null; extra?: Record<string, unknown> }, card?: Record<string, unknown>) {
    const ctx = { companyId: a.companyId ?? null };
    const g = (k: string) => D.getSetting<number>(q, k, ctx);
    const level = a.companyId ? (await D.getAssignment(q, a.companyId, a.class)).level : 'L1';
    const sw = await q.query<{ key: string; is_blocking: boolean }>('SELECT key, is_blocking FROM switches');
    const switches = Object.fromEntries(SWITCHES.map((k) => [`${k}_blocked`, sw.find((s) => s.key === k)?.is_blocking ?? true]));
    const rules = a.companyId ? (await D.listRules(q, { companyId: a.companyId, activeOnly: true })).map((r) => ({
      company_id: r.company_id, action_type: r.action_type, max_amount_minor: r.max_amount_minor, expires_at_ns: new Date(r.expires_at).getTime() * 1_000_000, revoked: !!r.revoked_at,
    })) : [];
    return {
      actor, now_ns: ns(),
      action: { ...(a.extra ?? {}), class: a.class, level, company_id: a.companyId ?? null, ...(a.amountMinor != null ? { amount_minor: a.amountMinor } : {}) },
      settings: {
        spend_single_minor: await g('spend.single'), refund_limit_minor: await g('refund.limit'), invoice_autolimit_minor: await g('invoice.autolimit'),
        hire_temp_max_minor: await g('hire.temp.max'), discount_limit_bps: await g('discount.limit'), totp_threshold_minor: await g('confirm.totp.threshold'),
        merge_reviews: await g('merge.reviews'), bank_payment_autolimit_minor: await g('bank.payment.autolimit'),
      },
      switches,
      metrics: { ratio_state: a.companyId ? await ratioState(q, a.companyId) : 'no_data' },
      rules,
      ...(card ? { card } : {}),
    };
  }

  async function ratioState(q: Queryable, companyId: string): Promise<string> {
    const costs = (await D.one<{ s: number; first: Date | null }>(q, `SELECT coalesce(sum(ca.rub_minor),0)::bigint AS s, min(ca.created_at) AS first FROM cost_attributions ca
      JOIN initiatives i ON i.id = ca.initiative_id WHERE ca.company_id = $1 AND i.type IN ('OWNER_SPONSORED_COMMERCIAL','AUTONOMOUS_COMMERCIAL','PARTNER_FUNDED')`, [companyId]))!;
    const credits = (await D.one<{ s: number }>(q, `SELECT coalesce(sum(e.amount_minor),0)::bigint AS s FROM transactions t JOIN ledger_entries e ON e.transaction_id = t.id
      JOIN treasury_accounts a ON a.id = e.account_id WHERE t.company_id = $1 AND t.kind = 'client_payment' AND a.kind = 'company_subaccount'`, [companyId]))!;
    return evaluateRatio({
      costsMinor: costs.s, confirmedCreditsMinor: credits.s, thresholdBps: await D.getSetting<number>(q, 'ratio.threshold', { companyId }),
      firstCostAt: costs.first ? new Date(costs.first) : undefined, now: now(), graceSeconds: await D.getSetting<number>(q, 'stoploss.grace', { companyId }),
    }).state;
  }

  registerBankRoutesFor(app, deps, now, authzInput);
  registerForgeRoutes(app, deps, now, { body, str, optStr, optInt, requireOwner, audit, authzInput });

  // ── auth ──
  app.post('/api/v1/auth/login', async (c) => {
    const b = await body(c);
    const password = str(b.password, 'password');
    const email = optStr(b.email) ?? (typeof b.login === 'string' && b.login.includes('@') ? b.login : undefined);
    const personId = optStr(b.personId) ?? (typeof b.login === 'string' && !b.login.includes('@') ? b.login : undefined);
    if (!email && !personId) throw new DomainError('validation', 422, { field: 'email' });
    const p = email ? await D.loginWithEmail(db, email, password) : await D.loginWithPassword(db, personId!, password);
    const ttl = await D.getSetting<number>(db, 'session.web');
    const s = await D.createSession(db, { personId: p.id, channel: 'web', ttlSeconds: ttl, now: now() });
    await D.appendAudit(db, { actorKind: p.is_owner ? 'owner' : 'observer', actorId: p.id, action: 'auth.login', objectType: 'session', channel: 'web' });
    return c.json({ token: s.token, expiresAt: s.expiresAt, channel: 'web' });
  });

  /** Telegram Mini App: initData signed with the bot token → 12 h session (`session.miniapp`). */
  app.post('/api/v1/auth/telegram', async (c) => {
    const b = await body(c);
    const data = verifyTelegramInitData(str(b.initData, 'initData'), deps.telegramBotToken);
    if (!data) throw new DomainError('auth.telegram_invalid', 401);
    const ttl = await D.getSetting<number>(db, 'session.miniapp');
    const authDate = Number(data.auth_date) * 1000;
    if (!Number.isFinite(authDate) || now().getTime() - authDate > ttl * 1000) throw new DomainError('auth.telegram_invalid', 401, { reason: 'stale' });
    let tgId: number;
    try { tgId = Number(JSON.parse(data.user ?? '{}').id); } catch { throw new DomainError('auth.telegram_invalid', 401); }
    const p = Number.isSafeInteger(tgId) ? await D.personByTelegram(db, tgId) : undefined;
    if (!p) throw new DomainError('auth.invalid_credentials', 401);
    const s = await D.createSession(db, { personId: p.id, channel: 'telegram_miniapp', ttlSeconds: ttl, now: now() });
    await D.appendAudit(db, { actorKind: p.is_owner ? 'owner' : 'observer', actorId: p.id, action: 'auth.login', objectType: 'session', channel: 'telegram_miniapp' });
    return c.json({ token: s.token, expiresAt: s.expiresAt, channel: 'telegram_miniapp' });
  });

  app.get('/api/v1/auth/me', async (c) => {
    const a = c.get('actor');
    const p = a.personId ? await D.getPerson(db, a.personId) : undefined;
    const tz = await D.resolveTimezone(db, a.personId);
    const holding = await D.one<{ name: string }>(db, 'SELECT name FROM holdings WHERE id = $1', [p?.holding_id ?? deps.holdingId]);
    return c.json({ kind: a.kind, id: a.id, channel: a.channel, locale: a.locale, personalLocale: p?.locale ?? null, displayName: p?.display_name ?? null, readableCompanies: a.readable ?? null,
      role: a.kind === 'agent' ? 'agent' : roleOf(a), email: p?.email ?? null, holdingName: holding?.name ?? null, status: p?.status ?? null,
      totpEnabled: p ? !!(p.totp_secret_ref && deps.secrets.get(p.totp_secret_ref)) || !!p.totp_secret_sealed : false, devMode: !!deps.dev,
      timezone: tz.timezone, effectiveTimezone: tz.effectiveTimezone, timezoneSource: tz.source });
  });
  app.post('/api/v1/auth/logout', async (c) => { await D.revokeSession(db, c.get('actor').token); return c.json({ ok: true }); });

  async function checkTotp(personId: string, code: unknown): Promise<boolean> {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return false;
    const p = await D.getPerson(db, personId);
    // Enrolled in the cabinet (sealed at rest) first, then the bootstrap reference from the secret store.
    const secret = (p.totp_secret_sealed ? unseal(deps, p.totp_secret_sealed) : undefined) ?? (p.totp_secret_ref ? deps.secrets.get(p.totp_secret_ref) : undefined);
    return !!secret && verifyTotp(secret, code, now());
  }
  app.post('/api/v1/auth/totp/verify', async (c) => {
    const a = c.get('actor');
    if (!a.personId) throw new DomainError('auth.owner_only', 403);
    return c.json({ valid: await checkTotp(a.personId, (await body(c)).code) });
  });

  // ── companies, repos, initiatives ──
  app.get('/api/v1/companies', async (c) => {
    const a = c.get('actor');
    if (c.req.query('includeArchived') === 'true' && a.kind === 'owner') return c.json({ items: await D.listCompaniesAll(db) });
    return c.json({ items: await D.listCompanies(db, a.kind === 'observer' ? a.readable : a.kind === 'agent' ? [a.companyId!] : undefined) });
  });
  app.post('/api/v1/companies', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    if (a.kind === 'observer' && a.readable) throw new DomainError('auth.company_scope_forbidden', 403);
    const b = await body(c);
    const co = await db.tx(async (q) => {
      const r = await D.createCompany(q, { holdingId: deps.holdingId, slug: str(b.slug, 'slug'), name: str(b.name, 'name'), role: (b.role ?? 'operating') as 'operating', monthlyBudgetMinor: optInt(b.monthlyBudgetMinor, 'monthlyBudgetMinor') });
      await audit(q, a, 'company.create', 'company', r.id, { companyId: r.id, payload: { slug: r.slug, monthlyBudgetMinor: r.monthly_budget_minor } });
      return r;
    });
    return c.json(co, 201);
  });
  app.get('/api/v1/companies/:id', async (c) => { canRead(c.get('actor'), c.req.param('id')); return c.json(await D.getCompany(db, c.req.param('id'))); });
  /** Company card edit: name, goal, strategy, productUrl, monthlyBudgetMinor, status (active|paused|archived), archived. Owner or director in scope. */
  app.patch('/api/v1/companies/:id', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    requireCompanyScope(a, c.req.param('id'));
    const b = await body(c);
    const nullableText = (v: unknown, f: string): string | null | undefined => {
      if (v === undefined) return undefined;
      if (v === null) return null;
      if (typeof v !== 'string') throw new DomainError('validation', 422, { field: f });
      return v.trim() ? v.trim() : null;
    };
    const status = optStr(b.status) as D.CompanyStatus | undefined;
    if (status && !D.COMPANY_STATUSES.includes(status)) throw new DomainError('validation', 422, { field: 'status', allowed: D.COMPANY_STATUSES });
    const r = await db.tx(async (q) => {
      const x = await D.updateCompany(q, c.req.param('id'), {
        name: optStr(b.name), archived: typeof b.archived === 'boolean' ? b.archived : undefined, status,
        goal: nullableText(b.goal, 'goal'), strategy: nullableText(b.strategy, 'strategy'), productUrl: nullableText(b.productUrl, 'productUrl'),
        monthlyBudgetMinor: optInt(b.monthlyBudgetMinor, 'monthlyBudgetMinor'),
      });
      await audit(q, a, 'company.update', 'company', x.id, { companyId: x.id, payload: b });
      return x;
    });
    return c.json(r);
  });

  app.get('/api/v1/repos', async (c) => {
    const a = c.get('actor'); const companyId = c.req.query('companyId');
    if (companyId) canRead(a, companyId);
    const items = await D.listRepositories(db, companyId);
    return c.json({ items: seesAll(a) ? items : items.filter((r) => (a.readable ?? [a.companyId]).includes(r.company_id)) });
  });
  app.post('/api/v1/repos', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const companyId = str(b.companyId, 'companyId');
    requireCompanyScope(a, companyId);
    const r = await db.tx(async (q) => {
      const created = await D.createRepository(q, { companyId, name: str(b.name, 'name'), hosting: optStr(b.hosting), sshUrl: str(b.sshUrl, 'sshUrl'), baseUrl: optStr(b.baseUrl) });
      const fp = forgePatchFrom(b);
      const x = hasForgePatch(fp) ? await D.updateRepositoryForge(q, created.id, fp) : created;
      await audit(q, a, 'repo.create', 'repository', x.id, { companyId: x.company_id, payload: { hosting: x.hosting, sshUrl: x.ssh_url, baseUrl: x.forge_base_url } });
      return x;
    });
    return c.json(r, 201);
  });
  app.patch('/api/v1/repos/:id', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const r = await db.tx(async (q) => {
      const cur = await D.getRepositoryForge(q, c.req.param('id'));
      requireCompanyScope(a, cur.company_id);
      const u = await D.updateRepository(q, c.req.param('id'), { hosting: optStr(b.hosting), sshUrl: optStr(b.sshUrl), baseUrl: b.baseUrl === null ? null : optStr(b.baseUrl) });
      const fp = forgePatchFrom(b);
      const x = hasForgePatch(fp) ? await D.updateRepositoryForge(q, u.id, fp) : u;
      await audit(q, a, 'repo.update', 'repository', x.id, { companyId: x.company_id, payload: b }); return x;
    });
    return c.json(r);
  });

  // ── model providers & subscriptions (2026-12-12): several instances per type; secret_ref only ──
  const providerInput = (b: Record<string, unknown>) => ({
    name: optStr(b.name), authMode: optStr(b.authMode),
    baseUrl: b.baseUrl === null ? null : optStr(b.baseUrl), modelName: b.modelName === null ? null : optStr(b.modelName),
    secretRef: b.secretRef === null ? null : (typeof b.secretRef === 'string' ? b.secretRef : undefined),
    extraParams: b.extraParams === undefined ? undefined : (b.extraParams as Record<string, unknown> | null),
    enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined, priority: optInt(b.priority, 'priority'),
    companyId: b.companyId === null ? null : optStr(b.companyId),
    rateLimitPerMin: b.rateLimitPerMin === null ? null : optInt(b.rateLimitPerMin, 'rateLimitPerMin'),
    monthlyCostLimitMinor: b.monthlyCostLimitMinor === null ? null : optInt(b.monthlyCostLimitMinor, 'monthlyCostLimitMinor'),
  });
  const providerAudit = (x: D.ProviderRow) => ({ slug: x.slug, providerType: x.provider_type, authMode: x.auth_mode, baseUrl: x.base_url, modelName: x.model_name,
    enabled: x.enabled, priority: x.priority, companyId: x.company_id, hasSecret: !!x.secret_ref || !!x.credentials_sealed, extraParamKeys: Object.keys(x.extra_params ?? {}) });
  /** Direct API key from the UI: trimmed, 8..512 chars. Undefined when the field is absent or empty (keep the stored key). */
  const providerApiKey = (b: Record<string, unknown>): string | undefined => {
    if (b.apiKey === undefined || b.apiKey === null || b.apiKey === '') return undefined;
    if (typeof b.apiKey !== 'string') throw new DomainError('validation', 422, { field: 'apiKey', minLength: 8, maxLength: 512 });
    const k = b.apiKey.trim();
    if (!k) return undefined;
    if (k.length < 8 || k.length > 512) throw new DomainError('validation', 422, { field: 'apiKey', minLength: 8, maxLength: 512 });
    return k;
  };
  const internalRef = (slug: string) => `vault://providers/${slug}`;
  /** Seals the key and stores it in credentials_sealed; secret_ref gets the safe internal reference unless an external one was given. */
  const saveProviderKey = async (q: Queryable, row: D.ProviderRow, key: string, externalRef: string | null | undefined) => {
    const ref = externalRef && externalRef !== internalRef(row.slug) ? externalRef
      : row.secret_ref && !row.secret_ref.startsWith('vault://providers/') ? row.secret_ref : internalRef(row.slug);
    return D.storeProviderApiKey(q, row.id, sealJson(deps, { mode: 'api_key', apiKey: key }), ref);
  };
  app.get('/api/v1/providers', async (c) => {
    const a = c.get('actor');
    const companyIds = seesAll(a) ? null : (a.kind === 'agent' ? [a.companyId!] : a.readable ?? []);
    const items = await D.listProviders(db, { companyIds, enabledOnly: c.req.query('enabled') === 'true' });
    return c.json({ items: items.map(D.publicProvider) });
  });
  app.get('/api/v1/providers/:id', async (c) => {
    const a = c.get('actor');
    const p = await D.getProvider(db, c.req.param('id'));
    canRead(a, p.company_id);
    return c.json(D.publicProvider(p));
  });
  app.post('/api/v1/providers', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const i = providerInput(b);
    const apiKey = providerApiKey(b);
    const name = str(b.name, 'name');
    const rawSlug = typeof b.slug === 'string' ? b.slug.trim() : '';
    const providerType = str(b.providerType, 'providerType');
    if (providerType === 'openai_compatible' && i.baseUrl) i.baseUrl = normalizeOpenAiBaseUrl(i.baseUrl);
    requireCompanyScope(a, i.companyId ?? null);
    const x = await db.tx(async (q) => {
      let slug = rawSlug;
      if (!slug) {
        const baseSlug = slugifyProviderName(name, providerType.replace(/_/g, '-'));
        slug = baseSlug;
        for (let n = 2; n <= 99; n++) {
          const dup = await q.query('SELECT 1 FROM model_providers WHERE slug = $1', [slug]);
          if (!dup.length) break;
          slug = `${baseSlug.slice(0, 44)}-${n}`;
        }
      }
      // A pasted key replaces the manual secret reference: store the internal reference so validation and the api_key CHECK pass.
      const secretRef = apiKey && !i.secretRef ? internalRef(slug) : i.secretRef;
      let r = await D.createProvider(q, { ...i, secretRef, slug, name, providerType, authMode: apiKey ? 'api_key' : str(b.authMode, 'authMode') });
      if (apiKey) r = await saveProviderKey(q, r, apiKey, i.secretRef);
      await audit(q, a, 'provider.create', 'model_provider', r.id, { companyId: r.company_id, payload: { ...providerAudit(r), directCredentialSaved: !!apiKey } });
      return r;
    });
    return c.json(D.publicProvider(x), 201);
  });
  app.put('/api/v1/providers/:id', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const cur = await D.getProvider(db, c.req.param('id'));
    requireCompanyScope(a, cur.company_id);
    const i = providerInput(b);
    const apiKey = providerApiKey(b);
    if (cur.provider_type === 'openai_compatible' && i.baseUrl) i.baseUrl = normalizeOpenAiBaseUrl(i.baseUrl);
    if ((apiKey || (i.authMode === 'api_key' && cur.credentials_sealed)) && !i.secretRef && !cur.secret_ref) i.secretRef = internalRef(cur.slug);
    if (i.companyId !== undefined) requireCompanyScope(a, i.companyId);
    if ((b.slug !== undefined && b.slug !== cur.slug) || (b.providerType !== undefined && b.providerType !== cur.provider_type)) throw new DomainError('provider.immutable_field', 422, { fields: ['slug', 'providerType'] });
    const x = await db.tx(async (q) => {
      let r = await D.updateProvider(q, c.req.param('id'), apiKey ? { ...i, authMode: 'api_key' } : i);
      if (apiKey) r = await saveProviderKey(q, r, apiKey, i.secretRef);
      await audit(q, a, 'provider.update', 'model_provider', r.id, { companyId: r.company_id, payload: { ...providerAudit(r), directCredentialSaved: !!apiKey } });
      return r;
    });
    return c.json(D.publicProvider(x));
  });
  /** DELETE disables (history and bindings stay; audit is append-only). */
  app.delete('/api/v1/providers/:id', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const cur = await D.getProvider(db, c.req.param('id'));
    requireCompanyScope(a, cur.company_id);
    const x = await db.tx(async (q) => {
      const r = await D.updateProvider(q, c.req.param('id'), { enabled: false });
      await audit(q, a, 'provider.disable', 'model_provider', r.id, { companyId: r.company_id, payload: providerAudit(r) });
      return r;
    });
    return c.json(D.publicProvider(x));
  });
  /** Any enabled provider of any type may become the Uprava default (clears the previous default in the same transaction). */
  app.post('/api/v1/providers/:id/default', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const cur = await D.getProvider(db, c.req.param('id'));
    requireCompanyScope(a, cur.company_id);
    const b = await body(c);
    const enable = b.enabled !== false;
    if (enable && !cur.enabled) throw new DomainError('llm.provider_disabled', 409, { providerId: cur.id });
    await db.tx(async (q) => {
      if (enable) await D.setUpravaDefaultProvider(q, cur.id);
      else if (cur.is_uprava_default) await D.setUpravaDefaultProvider(q, null);
      await audit(q, a, 'provider.set_default', 'model_provider', cur.id, { companyId: cur.company_id, payload: { slug: cur.slug, providerType: cur.provider_type, enabled: enable } });
    });
    return c.json({ provider: D.publicProvider(await D.getProvider(db, cur.id)), upravaDefaultProviderId: (await D.getUpravaDefaultProvider(db))?.id ?? null });
  });
  app.get('/api/v1/agents/:id/providers', async (c) => {
    const a = c.get('actor');
    const ag = await D.getAgent(db, c.req.param('id')); canRead(a, ag.company_id);
    return c.json({ items: (await D.listAgentProviders(db, ag.id)).map((r) => ({ ...D.publicProvider(r), bindingPriority: r.binding_priority })) });
  });
  app.post('/api/v1/agents/:id/providers', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const r = await db.tx(async (q) => {
      const ag = await D.getAgent(q, c.req.param('id'));
      requireCompanyScope(a, ag.company_id);
      const x = await D.bindAgentProvider(q, ag.id, str(b.providerId, 'providerId'), optInt(b.priority, 'priority') ?? 100);
      await audit(q, a, 'agent.provider_bind', 'agent', x.agent_id, { companyId: ag.company_id, payload: { providerId: x.provider_id, priority: x.priority } });
      return x;
    });
    return c.json(r, 201);
  });
  app.delete('/api/v1/agents/:id/providers/:providerId', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    await db.tx(async (q) => {
      const ag = await D.getAgent(q, c.req.param('id'));
      requireCompanyScope(a, ag.company_id);
      await D.unbindAgentProvider(q, ag.id, c.req.param('providerId'));
      await audit(q, a, 'agent.provider_unbind', 'agent', ag.id, { companyId: ag.company_id, payload: { providerId: c.req.param('providerId') } });
    });
    return c.json({ ok: true });
  });

  app.get('/api/v1/initiatives', async (c) => {
    const a = c.get('actor');
    const companyId = c.req.query('companyId'); if (companyId) canRead(a, companyId);
    // Initiatives of archived companies are hidden unless explicitly requested.
    const includeArchived = c.req.query('includeArchived') === 'true';
    const items = await db.query<{ company_id: string }>(`SELECT i.* FROM initiatives i JOIN companies co ON co.id = i.company_id
      WHERE ($1::uuid IS NULL OR i.company_id = $1) AND ($2::boolean OR co.archived_at IS NULL) ORDER BY i.created_at`, [companyId ?? null, includeArchived]);
    return c.json({ items: seesAll(a) ? items : items.filter((r) => (a.readable ?? [a.companyId]).includes(r.company_id)) });
  });
  app.post('/api/v1/initiatives', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const companyId = str(b.companyId, 'companyId');
    requireCompanyScope(a, companyId);
    const type = str(b.type, 'type');
    if (!(INITIATIVE_TYPES as readonly string[]).includes(type)) {
      throw new DomainError('validation', 422, {
        field: 'type',
        allowed: INITIATIVE_TYPES,
        message: `Invalid initiative type "${type}". Allowed values: ${INITIATIVE_TYPES.join(', ')}`,
      });
    }
    const r = await db.tx(async (q) => {
      await D.getCompany(q, companyId);
      const x = await D.guarded(D.one<{ id: string; company_id: string }>(q, 'INSERT INTO initiatives(company_id, type, title, budget_minor) VALUES ($1,$2,$3,$4) RETURNING *',
        [companyId, type, str(b.title, 'title'), optInt(b.budgetMinor, 'budgetMinor') ?? null]));
      await audit(q, a, 'initiative.create', 'initiative', x!.id, { companyId: x!.company_id, payload: { type } });
      return x;
    });
    return c.json(r, 201);
  });

  // ── agents & autonomy ──
  app.get('/api/v1/agents', async (c) => {
    const a = c.get('actor'); const companyId = c.req.query('companyId'); if (companyId) canRead(a, companyId);
    const items = (await D.listAgents(db, companyId)) as HeartbeatAgentRow[];
    let visible = seesAll(a) ? items : items.filter((x) => (a.readable ?? [a.companyId]).includes(x.company_id));
    // Agents of archived companies are hidden unless explicitly requested.
    if (c.req.query('includeArchived') !== 'true') {
      const archived = new Set((await db.query<{ id: string }>('SELECT id FROM companies WHERE archived_at IS NOT NULL')).map((x) => x.id));
      visible = visible.filter((x) => !archived.has(x.company_id));
    }
    const withSkill = [];
    for (const x of visible) {
      const sk = await D.getAgentActiveSkill(db, x.id);
      withSkill.push({ ...x, ...heartbeatView(x), activeSkill: sk ? { versionId: sk.versionId, documentId: sk.documentId, title: sk.title, version: sk.version, roleKey: sk.roleKey, contentHash: sk.contentHash, deployedAt: sk.deployedAt ? new Date(sk.deployedAt).toISOString() : null } : null });
    }
    return c.json({ items: withSkill });
  });
  /**
   * Hire an agent employee. Optional: description, monthlyLimitMinor, initialSkillMarkdown (compiled skill created,
   * accepted and deployed to the new employee), providerId (default model provider binding).
   * When the company is already linked to the runner (exec_company_id), the employee is hired in the runner too.
   */
  app.post('/api/v1/agents', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const companyId = str(b.companyId, 'companyId');
    requireCompanyScope(a, companyId);
    const description = typeof b.description === 'string' && b.description.trim() ? b.description.trim() : null;
    const monthlyLimitMinor = b.monthlyLimitMinor === null ? null : optInt(b.monthlyLimitMinor, 'monthlyLimitMinor') ?? null;
    const initialSkill = typeof b.initialSkillMarkdown === 'string' && b.initialSkillMarkdown.trim() ? b.initialSkillMarkdown.trim() : null;
    const providerId = optStr(b.providerId);
    if (providerId) await D.getProvider(db, providerId);
    let r = await db.tx(async (q) => {
      const x = await D.createAgent(q, { companyId, roleKey: str(b.roleKey, 'roleKey'), displayName: str(b.displayName, 'displayName'), isTemporary: b.isTemporary === true, description, monthlyLimitMinor });
      await audit(q, a, 'agent.create', 'agent', x.id, { companyId: x.company_id, payload: { roleKey: x.role_key, description, monthlyLimitMinor, providerId: providerId ?? null, hasInitialSkill: !!initialSkill } });
      if (providerId) {
        await D.bindAgentProvider(q, x.id, providerId, 100);
        await audit(q, a, 'agent.provider_bind', 'agent', x.id, { companyId: x.company_id, payload: { providerId } });
      }
      return x;
    });
    const company = await D.getCompany(db, companyId);
    let runnerSync: { synced: boolean; execAgentId: string | null; error: string | null } = { synced: false, execAgentId: null, error: null };
    if (company.exec_company_id) {
      try {
        let execAgentId: string;
        const hireWith = (ref: string, key: string) => deps.exec.agent.hire({
          idempotencyKey: key,
          spec: {
            companyRef: ref as never, roleKey: r.role_key, displayName: r.display_name, documentVersionId: 'unassigned', documentContentHash: '0'.repeat(64),
            binding: { level: 'holding' as const, provider: 'claude_code' as const, login: { kind: 'cli_subscription' as const } }, isTemporary: r.is_temporary,
          },
        });
        try {
          execAgentId = await hireWith(company.exec_company_id, `hire:${r.id}`);
        } catch (e) {
          // Stored link points to a company unknown to the execution runtime: re-link by slug and retry once.
          if ((e as { code?: string }).code !== 'not_found') throw e;
          const fresh = await deps.exec.company.ensure({ idempotencyKey: `company:${company.id}`, slug: company.slug, name: company.name });
          if (fresh === company.exec_company_id) throw e;
          await D.updateCompany(db, company.id, { execCompanyId: fresh });
          execAgentId = await hireWith(fresh, `hire:${r.id}:relink`);
        }
        r = await D.updateAgent(db, r.id, { execAgentId });
        runnerSync = { synced: true, execAgentId, error: null };
      } catch (e) {
        runnerSync = { synced: false, execAgentId: null, error: e instanceof Error ? e.message.slice(0, 300) : String(e) };
      }
    }
    let skill: Record<string, unknown> | null = null;
    let skillError: string | null = null;
    if (initialSkill) {
      try {
        const title = (typeof b.initialSkillTitle === 'string' && b.initialSkillTitle.trim()) ? b.initialSkillTitle.trim() : `${r.display_name} — навык`;
        const authorKind = a.kind === 'owner' ? 'owner' : 'observer';
        const existing = await D.one<{ id: string }>(db, 'SELECT id FROM role_documents WHERE role_key = $1 AND company_id = $2', [r.role_key, companyId]);
        const version = existing
          ? await D.createRoleDocumentVersion(db, existing.id, { content: initialSkill, changelog: 'Начальный навык при найме', authorKind, authorId: a.id })
          : (await D.createRoleDocument(db, { companyId, role: r.role_key, title, content: initialSkill, authorKind, authorId: a.id })).version;
        const accepted = await D.approveRoleDocumentVersion(db, version.id, { id: a.id });
        let deployed = false;
        if (r.exec_agent_id) {
          await deps.exec.skill.deploy({ idempotencyKey: `skill:${r.id}:${accepted.id}:${Date.now()}`, agentId: r.exec_agent_id as never, documentVersionId: accepted.id, contentHash: accepted.content_hash, content: accepted.content, title, version: Number(accepted.version) });
          deployed = true;
        }
        const active = await D.setAgentSkillVersion(db, r.id, accepted.id);
        await audit(db, a, 'skill.deploy', 'agent', r.id, { companyId, payload: { versionId: accepted.id, version: accepted.version, initial: true, runnerDeployed: deployed } });
        skill = { versionId: active.versionId, documentId: active.documentId, version: active.version, title: active.title, runnerDeployed: deployed };
      } catch (e) {
        skillError = e instanceof DomainError ? e.code : e instanceof Error ? e.message.slice(0, 300) : String(e);
      }
    }
    const fresh = await D.getAgent(db, r.id);
    return c.json({ ...fresh, runnerSync, skill, skillError, providerId: providerId ?? null }, 201);
  });

  app.get('/api/v1/agents/:id', async (c) => {
    const x = await getHeartbeatAgent(db, c.req.param('id')); canRead(c.get('actor'), x.company_id);
    return c.json({ ...x, ...heartbeatView(x) });
  });

  const heartbeat = deps.heartbeat ?? new HeartbeatScheduler(deps, now);

  /** Heartbeat settings of one agent (owner or readers of its company). */
  app.get('/api/v1/agents/:id/heartbeat', async (c) => {
    const x = await getHeartbeatAgent(db, c.req.param('id')); canRead(c.get('actor'), x.company_id);
    return c.json({ agentId: x.id, status: x.status, schedulerActive: heartbeat.active, ...heartbeatView(x) });
  });
  app.patch('/api/v1/agents/:id/heartbeat', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const patch = parseHeartbeatPatch(await body(c));
    if (!hasHeartbeatPatch(patch)) throw new DomainError('validation', 422, { message: 'heartbeatEnabled, heartbeatIntervalSeconds or heartbeatPrompt required' });
    const x = await db.tx(async (q) => {
      const cur = await D.getAgent(q, c.req.param('id'));
      requireCompanyScope(a, cur.company_id);
      const r = await updateHeartbeat(q, cur.id, patch, now());
      await audit(q, a, 'agent.heartbeat.configure', 'agent', r.id, { companyId: r.company_id, payload: { ...patch } });
      return r;
    });
    return c.json({ agentId: x.id, status: x.status, ...heartbeatView(x) });
  });
  /** Manual heartbeat trigger by the owner (same overlap / Kill Switch / budget guards as the scheduler). */
  app.post('/api/v1/agents/:id/heartbeat', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const cur = await D.getAgent(db, c.req.param('id'));
    requireCompanyScope(a, cur.company_id);
    const out = await heartbeat.triggerManually(cur.id, { kind: 'owner', id: a.id });
    if (out.result === 'skipped' && out.reason === 'overlap') throw new DomainError('heartbeat.overlap', 409, { activeRunId: out.activeRunId });
    if (out.result === 'failed') throw new DomainError(out.budgetExceeded ? 'heartbeat.budget_exceeded' : 'heartbeat.runtime_error', out.budgetExceeded ? 409 : 502, { reason: out.reason });
    return c.json(out, out.result === 'started' ? 201 : 200);
  });
  app.patch('/api/v1/agents/:id', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const status = optStr(b.status) as 'active' | 'paused' | 'terminated' | undefined;
    if (status && !['active', 'paused', 'terminated'].includes(status)) throw new DomainError('validation', 422, { field: 'status' });
    const description = b.description === undefined ? undefined : b.description === null ? null : typeof b.description === 'string' ? (b.description.trim() || null) : (() => { throw new DomainError('validation', 422, { field: 'description' }); })();
    const monthlyLimitMinor = b.monthlyLimitMinor === undefined ? undefined : b.monthlyLimitMinor === null ? null : optInt(b.monthlyLimitMinor, 'monthlyLimitMinor');
    const displayName = optStr(b.displayName)?.trim();
    const roleKey = optStr(b.roleKey);
    const hbPatch = parseHeartbeatPatch(b);
    const r = await db.tx(async (q) => {
      const cur = await D.getAgent(q, c.req.param('id'));
      requireCompanyScope(a, cur.company_id);
      let x = await D.updateAgent(q, cur.id, { status, displayName, roleKey, description, monthlyLimitMinor });
      const revokedTokens = (status === 'paused' || status === 'terminated') ? await D.revokeAgentSessions(q, x.id) : 0;
      await audit(q, a, 'agent.update', 'agent', x.id, { companyId: x.company_id, payload: { status, revokedTokens, displayName, roleKey, description, monthlyLimitMinor } });
      if (hasHeartbeatPatch(hbPatch)) {
        x = await updateHeartbeat(q, x.id, hbPatch, now());
        await audit(q, a, 'agent.heartbeat.configure', 'agent', x.id, { companyId: x.company_id, payload: { ...hbPatch } });
      }
      return x;
    });
    if (status && r.exec_agent_id) await deps.exec.agent.setStatus({ idempotencyKey: `agent-status:${r.id}:${status}:${now().getTime()}`, agentId: r.exec_agent_id as never, status });
    const hb = await getHeartbeatAgent(db, r.id);
    return c.json({ ...hb, ...heartbeatView(hb) });
  });
  /** Emergency Kill Switch for an agent: pauses or terminates it, revokes all active tokens, and stops active runs in the execution runtime. */
  app.post('/api/v1/agents/:id/kill', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const mode = optStr(b.mode) ?? 'pause';
    if (mode !== 'pause' && mode !== 'terminate') throw new DomainError('validation', 422, { field: 'mode' });
    const targetStatus = mode === 'terminate' ? 'terminated' : 'paused';
    const reason = optStr(b.reason) ?? null;
    const { agent: r, revokedTokens, alreadyTerminated } = await db.tx(async (q) => {
      const cur = await D.getAgent(q, c.req.param('id'));
      requireCompanyScope(a, cur.company_id);
      const wasTerminated = cur.status === 'terminated';
      const x = wasTerminated ? cur : await D.updateAgent(q, cur.id, { status: targetStatus });
      const revoked = await D.revokeAgentSessions(q, x.id);
      await audit(q, a, 'agent.kill', 'agent', x.id, { companyId: x.company_id, payload: { mode, status: x.status, revokedTokens: revoked, alreadyTerminated: wasTerminated, reason } });
      return { agent: x, revokedTokens: revoked, alreadyTerminated: wasTerminated };
    });
    if (r.exec_agent_id && !alreadyTerminated) {
      await deps.exec.agent.setStatus({
        idempotencyKey: optStr(b.idempotencyKey) ?? `agent-kill:${r.id}:${r.status}:${now().getTime()}`,
        agentId: r.exec_agent_id as never,
        status: r.status,
      });
    }
    return c.json({ agentId: r.id, status: r.status, revokedTokens, killedAt: now().toISOString() });
  });
  /**
   * Soft pause: marks the agent as paused so no new runs (manual or scheduled) are started.
   * Unlike the Kill Switch it does not revoke the agent's tokens and does not cancel a run already in progress.
   * Owner, or director within its company scope. Idempotent. Audited as agent.pause.
   */
  app.post('/api/v1/agents/:id/pause', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    if (!canManage(a)) throw new DomainError('auth.role_forbidden', 403);
    const b = await body(c).catch(() => ({} as Record<string, unknown>));
    const reason = optStr(b.reason) ?? null;
    const r = await db.tx(async (q) => {
      const cur = await D.getAgent(q, c.req.param('id'));
      requireCompanyScope(a, cur.company_id);
      if (cur.status === 'terminated') throw new DomainError('agent.terminated', 409, { id: cur.id });
      const changed = cur.status !== 'paused';
      const x = changed ? await D.updateAgent(q, cur.id, { status: 'paused' }) : cur;
      await audit(q, a, 'agent.pause', 'agent', x.id, { companyId: x.company_id, payload: { from: cur.status, status: x.status, changed, reason } });
      return x;
    });
    return c.json({ agentId: r.id, status: r.status, pausedAt: now().toISOString() });
  });
  /** Resume a paused agent (owner, or director within its company scope). Restores the execution-runtime status after a Kill Switch pause. Audited as agent.resume. */
  app.post('/api/v1/agents/:id/resume', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    if (!canManage(a)) throw new DomainError('auth.role_forbidden', 403);
    const r = await db.tx(async (q) => {
      const cur = await D.getAgent(q, c.req.param('id'));
      requireCompanyScope(a, cur.company_id);
      if (cur.status === 'terminated') throw new DomainError('agent.terminated', 409, { id: cur.id });
      const changed = cur.status !== 'active';
      const x = changed ? await D.updateAgent(q, cur.id, { status: 'active' }) : cur;
      await audit(q, a, 'agent.resume', 'agent', x.id, { companyId: x.company_id, payload: { from: cur.status, status: x.status, changed } });
      return { agent: x, changed };
    });
    if (r.changed && r.agent.exec_agent_id) {
      await deps.exec.agent.setStatus({ idempotencyKey: `agent-resume:${r.agent.id}:${now().getTime()}`, agentId: r.agent.exec_agent_id as never, status: 'active' }).catch(() => undefined);
    }
    return c.json({ agentId: r.agent.id, status: r.agent.status, resumedAt: now().toISOString() });
  });
  /** Agent token for the Tool Gateway / actions API. */
  app.post('/api/v1/agents/:id/token', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const ag = await D.getAgent(db, c.req.param('id'));
    requireCompanyScope(a, ag.company_id);
    const s = await D.createSession(db, { agentId: ag.id, channel: 'system', ttlSeconds: await D.getSetting<number>(db, 'session.web'), now: now() });
    await audit(db, a, 'agent.token_issued', 'agent', ag.id, { companyId: ag.company_id });
    return c.json({ token: s.token, expiresAt: s.expiresAt }, 201);
  });

  app.get('/api/v1/autonomy', async (c) => {
    const companyId = c.req.query('companyId'); if (companyId) canRead(c.get('actor'), companyId);
    const l3 = await D.getSetting<string>(db, 'autonomy.l3.visible');
    return c.json({ items: await D.listAssignments(db, companyId), l3Display: l3 === 'by_rule' ? 'available_by_rule' : 'hidden' });
  });
  /** Lowering applies now; raising (incl. L3) creates an owner card. */
  app.post('/api/v1/autonomy/level', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const companyId = str(b.companyId, 'companyId'); const actionClass = str(b.actionClass, 'actionClass'); const level = str(b.level, 'level') as 'L1' | 'L2' | 'L3';
    if (!['L1', 'L2', 'L3'].includes(level)) throw new DomainError('validation', 422, { field: 'level' });
    return db.tx(async (q) => {
      const cur = await D.getAssignment(q, companyId, actionClass);
      const rank = { L1: 1, L2: 2, L3: 3 };
      if (rank[level] <= rank[cur.level]) {
        const r = await D.setAutonomyLevel(q, companyId, actionClass, level, deps.ownerId);
        await audit(q, a, 'autonomy.lower', 'autonomy', r.id, { companyId, payload: { actionClass, from: cur.level, to: level } });
        return c.json({ status: 'applied', assignment: r });
      }
      const { card } = await D.createCard(q, { cardType: 'autonomy.promote', actionClass: 'authority.expand', companyId, params: { actionClass, from: cur.level, to: level }, createdBy: { kind: 'owner', id: a.id }, now: now() });
      await audit(q, a, 'card.create', 'decision_card', card.id, { companyId, decision: 'card', payload: { type: card.card_type, code: card.code } });
      return c.json({ status: 'card_required', card }, 202);
    });
  });

  // ── actions (agents / owner-as-system) → OPA → allow | card | deny ──
  app.post('/api/v1/actions', async (c) => {
    const a = c.get('actor');
    const b = await body(c);
    const cls = str(b.class, 'class');
    const companyId = a.kind === 'agent' ? a.companyId! : str(b.companyId, 'companyId');
    if (a.kind === 'agent' && b.companyId && b.companyId !== a.companyId) {
      await audit(db, a, 'security.cross_company_denied', 'company', String(b.companyId), { companyId: a.companyId, decision: 'deny', payload: { targetCompanyId: b.companyId, actionClass: cls } });
      throw new DomainError('not_found', 404);
    }
    if (a.kind === 'observer') requireCompanyScope(a, companyId);
    const amountMinor = optInt(b.amountMinor, 'amountMinor');
    const extra = { portfolio: optStr(b.portfolio) ?? 'commercial', within_budget: b.withinBudget === true, external: b.external === true };
    const out = await db.tx(async (q) => {
      const input = await authzInput(q, { kind: opaActorKind(a), id: a.id }, { class: cls, companyId, amountMinor, extra });
      const d = await deps.opa.evaluate('uprava/authz/decision', input);
      if (d.allow) {
        await audit(q, a, `action.${cls}`, 'action', null, { companyId, decision: 'allow', opaDecisionId: d.decisionId, payload: { amountMinor, params: b.params ?? {} } });
        return { kind: 'allow' as const, opaDecisionId: d.decisionId };
      }
      if (d.require_card) {
        const params = { class: cls, companyId, amountMinor: amountMinor ?? null, portfolio: extra.portfolio, initiativeId: optStr(b.initiativeId) ?? null, details: b.params ?? {} };
        const { card, token } = await D.createCard(q, { cardType: 'action', actionClass: cls, companyId, initiativeId: optStr(b.initiativeId), amountMinor, params, createdBy: { kind: a.kind === 'agent' ? 'agent' : 'owner', id: a.id }, now: now() });
        await audit(q, a, 'card.create', 'decision_card', card.id, { companyId, decision: 'card', opaDecisionId: d.decisionId, payload: { code: card.code, class: cls, amountMinor } });
        return { kind: 'card' as const, card, token };
      }
      return { kind: 'deny' as const, reasons: d.reasons, opaDecisionId: d.decisionId };
    });
    if (out.kind === 'allow') return c.json({ decision: 'allow', opaDecisionId: out.opaDecisionId });
    if (out.kind === 'card') return c.json({ decision: 'card', card: out.card, buttonToken: out.token }, 202);
    await audit(db, a, `action.${cls}`, 'action', null, { companyId, decision: 'deny', opaDecisionId: out.opaDecisionId, payload: { reasons: out.reasons, amountMinor } });
    throw new DomainError('opa.denied', 403, { reasons: out.reasons, opaDecisionId: out.opaDecisionId });
  });

  // ── switches (default blocking; unlocking only by card) ──
  app.get('/api/v1/switches', async (c) => {
    const rows = await db.query<{ key: string; is_blocking: boolean }>('SELECT key, is_blocking FROM switches');
    return c.json({ items: SWITCHES.map((k) => ({ key: k, blocking: rows.find((r) => r.key === k)?.is_blocking ?? true })) });
  });
  app.put('/api/v1/switches/:key', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const key = c.req.param('key');
    if (!(SWITCHES as readonly string[]).includes(key)) throw new DomainError('not_found', 404);
    const blocking = (await body(c)).blocking !== false;
    return db.tx(async (q) => {
      if (blocking) {
        await q.query(`INSERT INTO switches(key, is_blocking, changed_by) VALUES ($1, true, $2) ON CONFLICT (key) DO UPDATE SET is_blocking = true, changed_by = $2, changed_at = now(), card_id = NULL`, [key, a.id]);
        await audit(q, a, 'switch.block', 'switch', key, { decision: 'executed' });
        return c.json({ status: 'applied', key, blocking: true });
      }
      const { card } = await D.createCard(q, { cardType: 'switch.unlock', actionClass: 'switch.unlock', params: { key }, createdBy: { kind: 'owner', id: a.id }, now: now() });
      await audit(q, a, 'card.create', 'decision_card', card.id, { decision: 'card', payload: { code: card.code, key } });
      return c.json({ status: 'card_required', card }, 202);
    });
  });

  // ── cards ──
  app.get('/api/v1/cards', async (c) => {
    const a = c.get('actor');
    const items = await D.listCards(db, { status: c.req.query('status'), companyId: c.req.query('companyId') });
    return c.json({ items: seesAll(a) ? items : items.filter((x) => !x.company_id || (a.readable ?? [a.companyId]).includes(x.company_id)) });
  });
  app.get('/api/v1/cards/:id', async (c) => { const x = await D.getCard(db, c.req.param('id')); canRead(c.get('actor'), x.company_id); return c.json(x); });

  /** Two-tap step 1. */
  const firstTapFlow = (a: Actor, cardId: string) => db.tx(async (q) => {
    const x = await D.confirmFirstTap(q, cardId, now());
    await audit(q, a, 'card.first_tap', 'decision_card', x.id, { companyId: x.company_id, payload: { code: x.code, deadline: x.second_tap_deadline } });
    return x;
  });
  app.post('/api/v1/cards/:id/confirm', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const r = await firstTapFlow(a, c.req.param('id'));
    return c.json({ card: r, secondTapDeadline: r.second_tap_deadline, paramsHash: r.params_hash });
  });

  async function execute(q: Queryable, card: D.CardRow, a: Actor): Promise<Record<string, unknown>> {
    const p = card.params as Record<string, unknown>;
    switch (card.card_type) {
      case 'action':
        if (card.action_class === 'merge.main' && p.forgeMergeId) {
          const m = await D.setForgeMergeStatus(q, String(p.forgeMergeId), { status: 'approved', errorCode: null });
          return { forgeMergeId: m.id, merge: 'approved', headSha: m.head_sha };
        }
        if (card.action_class === 'payment.outgoing') {
          const bankPaymentId = String(p.bankPaymentId);
          await D.approveBankPayment(q, bankPaymentId, { kind: 'card', cardId: card.id });
          return { bankPaymentId, payment: 'approved' };
        }
        if ((card.action_class === 'spend' || card.action_class === 'spend.over_limit') && card.company_id && card.amount_minor) {
          const sub = await D.accountOf(q, deps.holdingId, 'company_subaccount', card.company_id);
          const ext = await D.accountOf(q, deps.holdingId, 'external_expense');
          await D.assertCovers(q, sub.id, card.amount_minor);
          const { tx } = await D.post(q, { idempotencyKey: `card:${card.id}`, kind: 'spend', companyId: card.company_id, initiativeId: card.initiative_id, cardId: card.id,
            memo: `Карточка ${card.code}`, entries: [{ accountId: sub.id, amountMinor: -card.amount_minor }, { accountId: ext.id, amountMinor: card.amount_minor }] });
          return { transactionId: tx.id };
        }
        return {};
      case 'setting.change': {
        const t = p.target as D.Target;
        const plan = await D.planChange(q, { kind: 'owner', id: deps.ownerId }, deps.ownerId, t, (p.reset ? undefined : p.newValue) as SettingValue | undefined, (p.rollbackOf as number | undefined) ?? undefined);
        const h = await D.applyChange(q, plan, deps.ownerId, a.channel, card.id);
        return { historyId: h.id };
      }
      case 'autonomy.promote': {
        const r = await D.setAutonomyLevel(q, card.company_id!, String(p.actionClass), p.to as 'L2' | 'L3', deps.ownerId, card.id);
        return { assignmentId: r.id, level: r.level };
      }
      case 'constitution.change': {
        const versionId = String(p.versionId ?? '');
        const v = await D.one<{ id: string; version: number; status: string }>(q, 'SELECT id, version, status FROM constitution_versions WHERE id::text = $1 AND holding_id = $2', [versionId, deps.holdingId]);
        if (!v) throw new DomainError('not_found', 404, { versionId });
        if (v.status !== 'proposed') throw new DomainError('constitution.already_decided', 409, { status: v.status });
        // Earlier accepted versions stay immutable history; the current constitution is the latest accepted version.
        await q.query(`UPDATE constitution_versions SET status = 'accepted', approved_by_card_id = $2, decided_at = $3 WHERE id = $1`, [v.id, card.id, now()]);
        return { versionId: v.id, version: v.version, constitution: 'accepted' };
      }
      case 'switch.unlock':
        await q.query(`INSERT INTO switches(key, is_blocking, changed_by, card_id) VALUES ($1, false, $2, $3) ON CONFLICT (key) DO UPDATE SET is_blocking = false, changed_by = $2, card_id = $3, changed_at = now()`, [p.key, deps.ownerId, card.id]);
        return { key: p.key, blocking: false };
      default:
        return {};
    }
  }

  /** Two-tap step 2 / decision. Approval re-checks OPA (expiry, params, TOTP, switches) before the effect. */
  /** Owner decision on a card: shared by POST /cards/:id/decide (web / Mini App) and the Telegram bot buttons. */
  async function decideFlow(a: Actor, cardId: string, b: Record<string, unknown>): Promise<Record<string, unknown>> {
    const decision = str(b.decision, 'decision') as D.Decide['decision'];
    if (!['approve', 'reject', 'return'].includes(decision)) throw new DomainError('validation', 422, { field: 'decision' });
    const pre = await D.getCard(db, cardId);
    const totpVerified = b.totp !== undefined ? await checkTotp(a.personId!, b.totp) : false;
    if (b.totp !== undefined && !totpVerified) {
      await audit(db, a, 'card.approve.denied', 'decision_card', pre.id, { companyId: pre.company_id, decision: 'deny', payload: { code: pre.code, actionClass: pre.action_class, reason: 'invalid_code' } });
      throw new DomainError('card.totp_required', 403, { reason: 'invalid_code' });
    }
    let deniedAudit: { opaDecisionId?: string; payload: Record<string, unknown> } | undefined;
    let result: { card: Awaited<ReturnType<typeof D.getCard>>; effect: Record<string, unknown>; autonomyEvents: unknown[] };
    try {
      result = await db.tx(async (q) => {
        const card = await D.decideCard(q, pre.id, { decision, by: a.personId!, via: a.channel, shownParamsHash: optStr(b.paramsHash), totpVerified, now: now() });
        let effect: Record<string, unknown> = {};
        let opaDecisionId: string | undefined;
        if (decision === 'approve') {
          const input = await authzInput(q, { kind: 'owner', id: a.id }, { class: card.action_class, companyId: card.company_id, amountMinor: card.amount_minor, extra: { portfolio: (card.params as { portfolio?: string }).portfolio ?? 'commercial' } }, {
            status: 'APPROVED', by_owner: true, channel: a.channel, totp_verified: totpVerified, expires_at_ns: new Date(card.expires_at).getTime() * 1_000_000,
            params_hash_matches: b.paramsHash === card.params_hash && paramsHash(card.params) === card.params_hash,
          });
          const d = await deps.opa.evaluate('uprava/authz/decision', input);
          opaDecisionId = d.decisionId;
          if (!d.allow) {
            deniedAudit = { opaDecisionId: d.decisionId, payload: { code: pre.code, actionClass: pre.action_class, reasons: d.reasons, totpVerified } };
            if (d.reasons.includes('totp_required')) throw new DomainError('card.totp_required', 403, { reasons: d.reasons });
            throw new DomainError('opa.denied', 403, { reasons: d.reasons, opaDecisionId: d.decisionId });
          }
        effect = await execute(q, card, a);
        await D.markExecuted(q, card.id);
      }
      if (decision !== 'approve' && card.action_class === 'merge.main' && (card.params as { forgeMergeId?: string }).forgeMergeId) await D.setForgeMergeStatus(q, String((card.params as { forgeMergeId?: string }).forgeMergeId), { status: 'rejected', errorCode: 'card.' + decision });
      if (decision === 'reject' && card.card_type === 'constitution.change' && (card.params as { versionId?: string }).versionId) {
        await q.query(`UPDATE constitution_versions SET status = 'rejected', decided_at = $2 WHERE id::text = $1 AND status = 'proposed'`, [String((card.params as { versionId?: string }).versionId), now()]);
      }
      if (decision !== 'approve' && card.action_class === 'payment.outgoing') await D.rejectBankPayment(q, String((card.params as { bankPaymentId?: string }).bankPaymentId));
      await audit(q, a, `card.${decision}`, 'decision_card', card.id, { companyId: card.company_id, decision: decision === 'approve' ? 'executed' : 'deny', opaDecisionId, payload: { code: card.code, effect, totpVerified } });
      let events: unknown[] = [];
      if (card.created_by_kind === 'agent' && card.company_id) {
        const outcome = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'returned';
        const r = await D.recordCardOutcome(q, card.company_id, card.action_class, outcome);
        events = r.events;
        for (const ev of r.events) await audit(q, a, `autonomy.${ev.type}`, 'autonomy', r.assignment.id, { companyId: card.company_id, payload: { ...ev, actionClass: card.action_class } });
      }
        return { card: await D.getCard(q, card.id), effect, autonomyEvents: events };
      });
    } catch (e) {
      if (deniedAudit) {
        await audit(db, a, 'card.approve.denied', 'decision_card', pre.id, { companyId: pre.company_id, decision: 'deny', opaDecisionId: deniedAudit.opaDecisionId, payload: deniedAudit.payload });
      } else if (e instanceof DomainError && (e.code === 'card.totp_required' || e.code === 'card.params_changed')) {
        await audit(db, a, 'card.approve.denied', 'decision_card', pre.id, { companyId: pre.company_id, decision: 'deny', payload: { code: pre.code, actionClass: pre.action_class, reason: e.code, totpVerified } });
      }
      throw e;
    }
    // The bank is called only after the approval transaction committed; the send step re-verifies the approval itself.
    if (decision === 'approve' && result.card.action_class === 'payment.outgoing') {
      const bankPaymentId = String((result.card.params as { bankPaymentId?: string }).bankPaymentId);
      try {
        const r = await D.dispatchBankPayment(db, { bank: await deps.bank.get(), holdingId: deps.holdingId, actor: { kind: 'owner', id: a.id } }, bankPaymentId);
        metricsFor(db).bankOps.inc({ kind: 'payment_send', result: r.sent ? 'sent' : 'not_sent' });
        return { ...result, bankPayment: r.payment, sent: r.sent };
      } catch (e) {
        metricsFor(db).bankOps.inc({ kind: 'payment_send', result: 'error' });
        if (e instanceof DomainError) return { ...result, bankPayment: await D.getBankPayment(db, bankPaymentId), sent: false, dispatchError: { code: e.code, details: e.details } };
        throw e;
      }
    }
    // Forge merge after an approved merge.main card: the gate is re-checked for the approved head SHA, then the forge merges that SHA only.
    if (decision === 'approve' && result.card.action_class === 'merge.main' && (result.card.params as { forgeMergeId?: string }).forgeMergeId) {
      const x = await deps.forge.dispatchMerge(String((result.card.params as { forgeMergeId?: string }).forgeMergeId), { kind: 'owner', id: a.id });
      return { ...result, forgeMerge: x.merge, merged: x.merged };
    }
    return result;
  }
  app.post('/api/v1/cards/:id/decide', async (c) => {
    const a = c.get('actor');
    if (a.kind !== 'owner') {
      await audit(db, a, 'card.decide.denied', 'decision_card', c.req.param('id'), { companyId: a.companyId ?? null, decision: 'deny', payload: { reason: 'owner_only' } });
      requireOwner(a);
    }
    return c.json(await decideFlow(a, c.req.param('id'), await body(c)));
  });

  registerTelegramRoutes(app, deps, now, { requireOwner, audit }, { firstTap: firstTapFlow, decide: decideFlow });
  registerDigestRoutes(app, createDigestService(deps, now), { requireOwner, audit }, deps);

  /** «Всегда разрешать» from an owner-approved card: 90 days, reminder 7 days before. */
  app.post('/api/v1/cards/:id/always-allow', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const r = await db.tx(async (q) => {
      const rule = await D.createAlwaysAllowRule(q, c.req.param('id'), deps.ownerId, { maxAmountMinor: optInt(b.maxAmountMinor, 'maxAmountMinor'), initiativeId: optStr(b.initiativeId), now: now() });
      await audit(q, a, 'rule.create', 'always_allow_rule', rule.id, { companyId: rule.company_id, payload: { actionType: rule.action_type, expiresAt: rule.expires_at, remindAt: rule.remind_at } });
      return rule;
    });
    return c.json(r, 201);
  });
  app.get('/api/v1/rules', async (c) => c.json({ items: await D.listRules(db, { companyId: c.req.query('companyId'), activeOnly: c.req.query('active') === 'true' }) }));
  app.delete('/api/v1/rules/:id', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const r = await db.tx(async (q) => { const x = await D.revokeRule(q, c.req.param('id')); await audit(q, a, 'rule.revoke', 'always_allow_rule', x.id, { companyId: x.company_id }); return x; });
    return c.json(r);
  });

  // ── treasury ──
  app.get('/api/v1/treasury/balances', async (c) => {
    const a = c.get('actor');
    const all = await D.balances(db, deps.holdingId);
    // Zero sub-accounts of archived companies are hidden; non-zero ones stay and are flagged as archived.
    const items = c.req.query('includeArchived') === 'true' ? all : all.filter((x) => !(x.company_archived && Number(x.balance_minor) === 0));
    return c.json({ items: seesAll(a) ? items : items.filter((x) => x.company_id && (a.readable ?? [a.companyId]).includes(x.company_id)), balanced: await D.bookIsBalanced(db) });
  });
  /**
   * LLM spend of AI agents, aggregated from run usage (CostEvent: input/output tokens, usd micros, cents),
   * grouped by company with a grand total. Owner, accountant and director; scoped roles see only their companies.
   */
  /**
   * LLM spend of AI agents from uprava.cost_attributions (RUB kopecks + USD estimate), grouped by company, agent and initiative.
   * `items` / `total` keep the previous per-company shape for the current UI. Owner, accountant, director and auditor; scoped roles see only their companies.
   */
  app.get('/api/v1/treasury/llm-costs', async (c) => {
    const a = c.get('actor');
    if (a.kind === 'agent' || !['owner', 'accountant', 'director', 'auditor'].includes(roleOf(a))) throw new DomainError('auth.role_forbidden', 403);
    let scope = seesAll(a) ? null : (a.readable ?? null);
    const companyId = c.req.query('companyId');
    if (companyId) {
      if (!D.isUuid(companyId)) throw new DomainError('validation', 422, { field: 'companyId' });
      if (scope && !scope.includes(companyId)) throw new DomainError('auth.company_scope_forbidden', 403, { companyId });
      scope = [companyId];
    }
    const parseDate = (v: string | undefined, f: string) => { if (!v) return null; const d = new Date(v); if (Number.isNaN(d.getTime())) throw new DomainError('validation', 422, { field: f }); return d; };
    const sum = await D.getLlmCostsSummary(db, { companyIds: scope, from: parseDate(c.req.query('from'), 'from'), to: parseDate(c.req.query('to'), 'to') });
    const names = new Map((await D.listCompaniesAll(db)).map((x) => [x.id, x.name]));
    const items = sum.byCompany.map((x) => ({
      companyId: x.companyId, companyName: x.companyName || names.get(x.companyId) || x.companyId, runs: x.runs,
      inputTokens: x.inputTokens, outputTokens: x.outputTokens, usdMicros: x.usdMicrosEstimate, costCents: Math.ceil(x.usdMicrosEstimate / 10_000),
      rubMinor: x.rubMinor,
    }));
    const attributed = new Set((await db.query<{ run_id: string }>(`SELECT run_id FROM cost_attributions WHERE run_id IS NOT NULL`)).map((x) => x.run_id));
    const starts = await db.query<{ object_id: string }>(`SELECT DISTINCT object_id FROM audit_log WHERE action = 'run.start' AND object_type = 'run' AND object_id IS NOT NULL`);
    const unattributedRuns = starts.filter((x) => !attributed.has(x.object_id)).length;
    return c.json({
      currency: 'RUB',
      items,
      total: { runs: sum.total.runs, inputTokens: sum.total.inputTokens, outputTokens: sum.total.outputTokens, usdMicros: sum.total.usdMicrosEstimate, costCents: Math.ceil(sum.total.usdMicrosEstimate / 10_000), rubMinor: sum.total.rubMinor },
      byCompany: sum.byCompany,
      byAgent: sum.byAgent,
      byInitiative: sum.byInitiative,
      tariff: sum.tariff,
      unattributedRuns,
    });
  });

  /** Owner-only idempotent backfill: attributes runner CostEvents of past runs (run.start audit records) into cost_attributions in RUB. */
  app.post('/api/v1/treasury/llm-costs/backfill', async (c) => {
    const a = c.get('actor');
    if (a.kind !== 'owner') throw new DomainError('auth.owner_only', 403);
    const rows = await db.query<{ object_id: string; company_id: string | null; payload: Record<string, unknown> }>(
      `SELECT DISTINCT ON (object_id) object_id, company_id, payload FROM audit_log WHERE action = 'run.start' AND object_type = 'run' AND object_id IS NOT NULL ORDER BY object_id, id`);
    const out = { scanned: rows.length, inserted: 0, alreadyRecorded: 0, noUsage: 0, noCompany: 0, runnerErrors: 0 };
    for (const r of rows) {
      const exists = await D.one(db, 'SELECT 1 FROM cost_attributions WHERE run_id = $1 OR exec_cost_event_id = $2 LIMIT 1', [r.object_id, 'run:' + r.object_id]);
      if (exists) { out.alreadyRecorded++; continue; }
      const p = r.payload ?? {};
      let agentId = typeof p.agentId === 'string' && D.isUuid(p.agentId) ? p.agentId : null;
      let companyId = r.company_id;
      if (!companyId && agentId) companyId = (await D.one<{ company_id: string }>(db, 'SELECT company_id FROM agents WHERE id = $1', [agentId]))?.company_id ?? null;
      if (!companyId) { out.noCompany++; continue; }
      if (agentId && !(await D.one(db, 'SELECT 1 FROM agents WHERE id = $1', [agentId]))) agentId = null;
      let events;
      try { events = await deps.exec.run.events(r.object_id as never); } catch { out.runnerErrors++; continue; }
      const u = runUsage(events);
      if (u.inputTokens + u.outputTokens <= 0) { out.noUsage++; continue; }
      const model = ([...events].reverse().find((e) => typeof (e as { model?: unknown }).model === 'string') as { model?: string } | undefined)?.model ?? null;
      const initiativeId = typeof p.initiativeId === 'string' && D.isUuid(p.initiativeId) ? p.initiativeId : null;
      const res = await D.insertCostAttribution(db, { companyId, agentId, initiativeId, runId: r.object_id, model, inputTokens: u.inputTokens, outputTokens: u.outputTokens });
      if (res.inserted) out.inserted++; else out.alreadyRecorded++;
    }
    await audit(db, a, 'treasury.llm_costs.backfill', 'cost_attribution', null, { payload: out });
    return c.json(out);
  });

  app.get('/api/v1/treasury/ledger', async (c) => {
    const a = c.get('actor'); const companyId = c.req.query('companyId');
    if (!seesAll(a) && !companyId) throw new DomainError('validation', 422, { field: 'companyId' });
    if (companyId) canRead(a, companyId);
    return c.json({ items: await D.ledger(db, { companyId }) });
  });
  app.post('/api/v1/treasury/invoices', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const companyId = str(b.companyId, 'companyId');
    requireCompanyScope(a, companyId);
    const amount = optInt(b.amountMinor, 'amountMinor');
    if (!amount || amount <= 0) throw new DomainError('validation', 422, { field: 'amountMinor' });
    const r = await db.tx(async (q) => {
      const x = await D.createInvoice(q, deps.payments, { companyId, initiativeId: str(b.initiativeId, 'initiativeId'), amountMinor: amount, description: str(b.description, 'description'), idempotencyKey: str(b.idempotencyKey, 'idempotencyKey') });
      if (!x.duplicate) await audit(q, a, 'payment.create_invoice', 'payment_invoice', x.invoice.id, { companyId: x.invoice.company_id, payload: { amountMinor: amount, orderId: x.invoice.order_id } });
      return x;
    });
    return c.json(r, r.duplicate ? 200 : 201);
  });
  /** T-Bank notification (no session; Token signature). Replies "OK" as the bank expects. */
  app.post('/api/v1/treasury/webhooks/tbank', async (c) => {
    const b = await body(c);
    const r = await db.tx(async (q) => {
      const x = await D.ingestTbankWebhook(q, deps.payments, deps.holdingId, b);
      await D.appendAudit(q, { actorKind: 'system', actorId: 'tbank', action: 'payment.webhook', objectType: 'payment', objectId: String(b.PaymentId ?? ''),
        companyId: x.effect === 'credited' ? x.companyId : null, decision: x.effect === 'rejected_signature' ? 'deny' : 'executed', channel: 'system', payload: { effect: x.effect, status: b.Status } });
      return x;
    });
    if (r.effect === 'rejected_signature') return c.json({ error: { code: 'payment.signature_invalid', message: 'invalid signature', details: {} } }, 403);
    return c.text('OK');
  });
  app.get('/api/v1/treasury/payouts/eligibility', async (c) => {
    requireOwner(c.get('actor'));
    const txId = c.req.query('transactionId');
    if (!txId) {
      throw new DomainError('validation', 422, {
        field: 'transactionId',
        message: 'Query parameter transactionId (UUID of a treasury transaction) is required',
      });
    }
    return c.json(await D.ownerPayoutEligibility(db, deps.holdingId, txId));
  });

  // ── settings ──
  app.get('/api/v1/settings', async (c) => {
    const a = c.get('actor'); const companyId = c.req.query('companyId'); if (companyId) canRead(a, companyId);
    return c.json({ items: await D.resolveAll(db, { companyId, personId: a.personId }), editable: a.kind === 'owner' });
  });
  app.get('/api/v1/settings/overrides', async (c) => {
    const a = c.get('actor'); const companyId = c.req.query('companyId'); if (companyId) canRead(a, companyId);
    const items = await D.listOverrides(db, companyId);
    return c.json({ items: seesAll(a) ? items : items.filter((x) => (a.readable ?? []).includes(x.company_id)) });
  });
  app.get('/api/v1/settings/history', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const companyId = c.req.query('companyId');
    if (companyId) canRead(a, companyId);
    const items = await D.settingHistory(db, { key: c.req.query('key'), companyId });
    return c.json({ items: seesAll(a) ? items : items.filter((r: any) => !r.company_id || (a.readable ?? []).includes(r.company_id)) });
  });

  async function changeSetting(c: C, plan: D.ChangePlan) {
    const a = c.get('actor');
    const d = getDefinition(plan.target.key);
    const opa = await deps.opa.evaluate('uprava/settings/decision', {
      actor: { kind: a.kind, id: a.id }, owner_id: deps.ownerId, target_scope: plan.target.scope, target_person_id: plan.target.personId ?? null,
      setting: { key: d.key, scope: d.scope, risky: d.risky, risk_direction: d.riskDirection }, from: plan.from, to: plan.to,
    });
    if (opa.reasons.length) throw new DomainError('settings.forbidden', 403, { reasons: opa.reasons, opaDecisionId: opa.decisionId });
    return db.tx(async (q) => {
      if (plan.raisesRisk || opa.require_card || !opa.allow) {
        const { card } = await D.createCard(q, { cardType: 'setting.change', actionClass: 'setting.change', companyId: plan.target.companyId ?? null,
          params: { target: plan.target, newValue: plan.newValue ?? null, reset: plan.newValue === undefined, from: plan.from, to: plan.to, rollbackOf: plan.rollbackOf ?? null }, createdBy: { kind: 'owner', id: a.id }, now: now() });
        await audit(q, a, 'setting.change_requested', 'setting', plan.target.key, { companyId: plan.target.companyId ?? null, decision: 'card', opaDecisionId: opa.decisionId, payload: { code: card.code, from: plan.from, to: plan.to } });
        return c.json({ status: 'card_required', card }, 202);
      }
      const h = await D.applyChange(q, plan, a.id, a.channel);
      await audit(q, a, plan.rollbackOf ? 'setting.rollback' : 'setting.change', 'setting', plan.target.key, { companyId: plan.target.companyId ?? null, decision: 'executed', opaDecisionId: opa.decisionId, payload: { historyId: h.id, from: plan.from, to: plan.to } });
      return c.json({ status: 'applied', history: h });
    });
  }

  app.put('/api/v1/settings/me/:key', async (c) => {
    const a = c.get('actor');
    if (!a.personId) throw new DomainError('settings.forbidden', 403);
    const b = await body(c);
    const plan = await D.planChange(db, a, deps.ownerId, { key: c.req.param('key'), scope: 'user', personId: a.personId }, b.reset ? undefined : (b.value as SettingValue));
    return changeSetting(c, plan);
  });
  app.put('/api/v1/settings/:key', async (c) => {
    const a = c.get('actor');
    const b = await body(c);
    const scope = (optStr(b.scope) ?? (b.companyId ? 'company' : 'global')) as 'global' | 'company';
    if (scope !== 'global' && scope !== 'company') throw new DomainError('settings.scope', 422);
    if (b.value === undefined && !b.reset) throw new DomainError('validation', 422, { field: 'value' });
    const plan = await D.planChange(db, a, deps.ownerId, { key: c.req.param('key'), scope, companyId: optStr(b.companyId) }, b.reset ? undefined : (b.value as SettingValue));
    return changeSetting(c, plan);
  });
  app.post('/api/v1/settings/history/:id/rollback', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isSafeInteger(id)) throw new DomainError('validation', 422);
    return changeSetting(c, await D.planRollback(db, c.get('actor'), deps.ownerId, id));
  });

  // ── i18n ──
  app.get('/api/v1/i18n/languages', async (c) => c.json({ items: await D.listLanguages(db), portalDefault: await D.portalDefault(db) }));
  app.put('/api/v1/i18n/languages/:locale', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const r = await db.tx(async (q) => {
      const x = await D.upsertLanguage(q, { locale: c.req.param('locale'), name: optStr(b.name), enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined, isDefault: b.isDefault === true ? true : undefined });
      await audit(q, a, 'i18n.language', 'i18n_dictionary', x.locale, { payload: b });
      return x;
    });
    return c.json(r);
  });
  app.put('/api/v1/i18n/me/language', async (c) => {
    const a = c.get('actor'); if (!a.personId) throw new DomainError('auth.owner_only', 403);
    const locale = (await body(c)).locale;
    await D.setUserLanguage(db, a.personId, typeof locale === 'string' ? locale : null);
    return c.json({ ok: true, locale: locale ?? null });
  });
  /** Personal time zone (owner and observer alike); null = «По умолчанию портала». */
  app.put('/api/v1/i18n/me/timezone', async (c) => {
    const a = c.get('actor');
    if (!a.personId || (a.kind !== 'owner' && a.kind !== 'observer')) throw new DomainError('auth.owner_only', 403);
    const tz = (await body(c)).timezone;
    if (tz !== null && typeof tz !== 'string') throw new DomainError('timezone.invalid', 422, { timezone: null });
    const r = await db.tx((q) => D.setUserTimezone(q, { id: a.personId!, kind: a.kind as 'owner' | 'observer', channel: a.channel }, tz));
    return c.json({ ok: true, ...r });
  });
  app.get('/api/v1/i18n/me/timezone', async (c) => c.json(await D.resolveTimezone(db, c.get('actor').personId)));
  app.get('/api/v1/i18n/dictionaries/:locale', async (c) => c.json(await D.dictionary(db, c.req.param('locale'))));
  app.get('/api/v1/i18n/entries', async (c) => c.json({ items: await D.listEntries(db, { locale: c.req.query('locale'), status: c.req.query('status') }) }));
  app.put('/api/v1/i18n/entries/:locale/:key', async (c) => {
    const a = c.get('actor');
    if (a.kind !== 'owner' && a.kind !== 'agent') throw new DomainError('auth.read_only', 403);
    const b = await body(c);
    const draftedBy = a.kind === 'agent' ? `agent:${a.id}` : a.id;
    const r = await D.draftEntry(db, { locale: c.req.param('locale'), key: c.req.param('key'), message: str(b.message, 'message'), draftedBy });
    return c.json(r);
  });
  for (const verb of ['approve', 'reject'] as const) {
    app.post(`/api/v1/i18n/entries/:locale/:key/${verb}`, async (c) => {
      const a = c.get('actor'); requireOwner(a);
      return c.json(await D.decideEntry(db, c.req.param('locale'), c.req.param('key'), verb === 'approve', a.id));
    });
  }
  app.get('/api/v1/i18n/audit', async (c) => { requireOwner(c.get('actor')); return c.json({ items: await D.i18nAudit(db, { locale: c.req.query('locale'), key: c.req.query('key') }) }); });
  const FORMATS = { json: 'application/json', csv: 'text/csv; charset=utf-8', xliff: 'application/xliff+xml; charset=utf-8' } as const;
  app.get('/api/v1/i18n/export', async (c) => {
    const format = (c.req.query('format') ?? 'json') as keyof typeof FORMATS;
    if (!FORMATS[format]) throw new DomainError('validation', 422, { field: 'format' });
    const locales = (c.req.query('locales') ?? 'ru,en').split(',').filter(Boolean);
    const text = await D.exportDictionaries(db, format, locales, c.req.query('source') ?? 'ru');
    return c.body(text, 200, { 'content-type': FORMATS[format] });
  });
  app.post('/api/v1/i18n/import', async (c) => {
    const a = c.get('actor');
    if (a.kind !== 'owner' && a.kind !== 'agent') throw new DomainError('auth.read_only', 403);
    const format = (c.req.query('format') ?? 'json') as keyof typeof FORMATS;
    if (!FORMATS[format]) throw new DomainError('validation', 422, { field: 'format' });
    const r = await D.importDictionaries(db, format, await c.req.text(), a.kind === 'agent' ? `agent:${a.id}` : a.id);
    return c.json(r);
  });

  // ── audit ──
  app.get('/api/v1/audit', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const items = await D.listAudit(db, { limit: Number(c.req.query('limit') ?? 100) || 100, objectType: c.req.query('objectType'), objectId: c.req.query('objectId') });
    return c.json({ items: seesAll(a) ? items : items.filter((r) => r.company_id !== null && (a.readable ?? [a.companyId]).includes(r.company_id)) });
  });
  app.get('/api/v1/audit/verify', async (c) => { requireOwner(c.get('actor')); return c.json(await D.verifyAuditChain(db)); });

  // ── runs via ExecutionPort ──
  app.post('/api/v1/runs', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const agent = await D.getAgent(db, str(b.agentId, 'agentId'));
    requireCompanyScope(a, agent.company_id);
    if (agent.status !== 'active') throw new DomainError('agent.not_active', 409, { id: agent.id, status: agent.status });
    const initiativeId = str(b.initiativeId, 'initiativeId');
    const ini = await D.one<{ company_id: string }>(db, 'SELECT company_id FROM initiatives WHERE id::text = $1', [initiativeId]);
    if (!ini || ini.company_id !== agent.company_id) throw new DomainError('run.initiative_mismatch', 422);
    const company = await D.getCompany(db, agent.company_id);
    const companyRef = company.exec_company_id ?? await deps.exec.company.ensure({ idempotencyKey: `company:${company.id}`, slug: company.slug, name: company.name });
    if (!company.exec_company_id) await D.updateCompany(db, company.id, { execCompanyId: companyRef });
    const skill = await runSkill(db, agent.id);
    const spec = {
      companyRef: companyRef as never, roleKey: agent.role_key, displayName: agent.display_name, documentVersionId: skill.documentVersionId, documentContentHash: skill.documentContentHash,
      binding: { level: 'holding' as const, provider: 'claude_code' as const, login: { kind: 'cli_subscription' as const } }, isTemporary: agent.is_temporary,
    };
    const execAgentId = agent.exec_agent_id ?? await deps.exec.agent.hire({ idempotencyKey: `hire:${agent.id}`, spec });
    if (!agent.exec_agent_id) await D.updateAgent(db, agent.id, { execAgentId });
    const prompt = str(b.prompt, 'prompt');
    const handle = await deps.exec.run.start({
      idempotencyKey: optStr(b.idempotencyKey) ?? randomUUID(), agent: { ...spec, execAgentId: execAgentId as never }, initiativeId, prompt,
      ...skill.request,
      toolPolicy: { allowedTools: [], deniedTools: ['payment.create_invoice', 'coding.merge.execute'], network: 'model_only', maxReviewRounds: await D.getSetting<number>(db, 'review.rounds'), databaseAccess: false },
      wallClockLimitSeconds: await D.getSetting<number>(db, 'run.wallclock'),
    });
    await audit(db, a, 'run.start', 'run', handle.runId, { companyId: agent.company_id, payload: { agentId: agent.id, initiativeId, deduplicated: handle.deduplicated, prompt, ...skill.audit } });
    return c.json(handle, handle.deduplicated ? 200 : 201);
  });
  app.get('/api/v1/runs/:id', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const runId = c.req.param('id') as never;
    try {
      const meta = await runMeta(db, String(runId));
      if (!seesAll(a)) requireCompanyScope(a, meta.companyId);
      const h = await deps.exec.run.get(runId);
      const events = await deps.exec.run.events(runId);
      const trace = runTrace(events as unknown as Array<Record<string, unknown>>, meta.startedAt);
      const [agentRow, companyRow, taskRow, costRow] = await Promise.all([
        meta.agentId ? D.one<{ display_name: string; role_key: string }>(db, 'SELECT display_name, role_key FROM agents WHERE id = $1', [meta.agentId]).catch(() => undefined) : Promise.resolve(undefined),
        meta.companyId ? D.one<{ name: string }>(db, 'SELECT name FROM companies WHERE id = $1', [meta.companyId]).catch(() => undefined) : Promise.resolve(undefined),
        meta.taskId && meta.companyId ? D.one<{ title: string; stage: string; status: string }>(db, 'SELECT title, stage, status FROM company_tasks WHERE id = $1 AND company_id = $2', [meta.taskId, meta.companyId]).catch(() => undefined) : Promise.resolve(undefined),
        D.one<{ rub_minor: number; usd_micros: number; model: string | null }>(db, 'SELECT coalesce(sum(rub_minor),0)::bigint AS rub_minor, coalesce(sum(usd_micros),0)::bigint AS usd_micros, max(model) AS model FROM cost_attributions WHERE run_id = $1', [String(runId)]).catch(() => undefined),
      ]);
      const usage = runUsage(events);
      return c.json({
        ...h, events, ...meta,
        agentName: agentRow?.display_name ?? null,
        agentRole: agentRow?.role_key ?? null,
        companyName: companyRow?.name ?? null,
        taskTitle: taskRow?.title ?? null,
        taskStage: taskRow?.stage ?? null,
        taskStatus: taskRow?.status ?? null,
        outputText: runOutputText(events),
        usage,
        costMinor: costRow ? Number(costRow.rub_minor) : null,
        costUsdMicros: costRow && Number(costRow.usd_micros) > 0 ? Number(costRow.usd_micros) : usage.usdMicros,
        model: costRow?.model ?? trace.model,
        startedAt: trace.startedAt ?? meta.startedAt,
        finishedAt: trace.finishedAt,
        durationMs: trace.durationMs,
        steps: trace.steps,
        logs: trace.logs,
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'not_found') throw new DomainError('run.not_found', 404);
      throw e;
    }
  });
  /** Emergency Kill Switch for a single run: cancels it in the execution runtime (killing any live sandbox container) and records audit. Idempotent. */
  app.post('/api/v1/runs/:id/cancel', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const runId = c.req.param('id') as never;
    const b = await body(c);
    const startAudit = await D.listAudit(db, { objectType: 'run', objectId: String(runId), limit: 5 });
    const companyId = startAudit.find((r) => r.company_id)?.company_id ?? null;
    if (!seesAll(a)) requireCompanyScope(a, companyId);
    let before;
    try {
      before = await deps.exec.run.get(runId);
    } catch (e) {
      if ((e as { code?: string }).code === 'not_found') throw new DomainError('run.not_found', 404);
      throw e;
    }
    const alreadyTerminal = before.status !== 'queued' && before.status !== 'running';
    if (!alreadyTerminal) {
      await deps.exec.run.cancel({
        idempotencyKey: optStr(b.idempotencyKey) ?? `cancel:${String(runId)}:${now().getTime()}`,
        runId,
      });
    }
    const after = await deps.exec.run.get(runId);
    await audit(db, a, 'run.cancel', 'run', String(runId), {
      companyId,
      payload: { previousStatus: before.status, status: after.status, alreadyTerminal, reason: optStr(b.reason) ?? null },
    });
    return c.json({
      runId: after.runId,
      status: after.status,
      cancelled: after.status === 'cancelled',
      alreadyTerminal,
      cancelledAt: now().toISOString(),
    });
  });
}

/** Read models for the web cabinet and Mini App, plus dev-only helpers (active only when deps.dev is set). */
export function registerBankRoutesFor(app: Hono<Env>, deps: Deps, now: () => Date, authzInput: Helpers['authzInput']): void {
  registerBankRoutes(app, deps, now, { body, str, optStr, optInt, requireOwner, audit, authzInput });
}

export function registerUiRoutes(app: Hono<Env>, deps: Deps, now: () => Date): void {
  const { db } = deps;
  const requireDev = () => { if (!deps.dev) throw new DomainError('not_found', 404); return deps.dev; };

  app.get('/api/v1/dev/accounts', (c) => c.json({ items: requireDev().accounts }));
  app.post('/api/v1/dev/miniapp-login', async (c) => {
    requireDev();
    const b = await body(c);
    const password = str(b.password, 'password');
    const email = optStr(b.email) ?? (typeof b.login === 'string' && b.login.includes('@') ? b.login : undefined);
    const personId = optStr(b.personId) ?? (typeof b.login === 'string' && !b.login.includes('@') ? b.login : undefined);
    if (!email && !personId) throw new DomainError('validation', 422, { field: 'email' });
    const p = email ? await D.loginWithEmail(db, email, password) : await D.loginWithPassword(db, personId!, password);
    const ttl = await D.getSetting<number>(db, 'session.miniapp');
    const s = await D.createSession(db, { personId: p.id, channel: 'telegram_miniapp', ttlSeconds: ttl, now: now() });
    await D.appendAudit(db, { actorKind: p.is_owner ? 'owner' : 'observer', actorId: p.id, action: 'auth.login', objectType: 'session', channel: 'telegram_miniapp', payload: { dev: true } });
    return c.json({ token: s.token, expiresAt: s.expiresAt, channel: 'telegram_miniapp' });
  });
  app.get('/api/v1/dev/totp', (c) => {
    const dev = requireDev(); requireOwner(c.get('actor'));
    const secret = dev.totpRef ? deps.secrets.get(dev.totpRef) : undefined;
    if (!secret) throw new DomainError('not_found', 404);
    return c.json({ code: totp(secret, now()) });
  });

  app.get('/api/v1/settings/definitions', (c) => c.json({ items: SETTINGS }));

  app.get('/api/v1/runs', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const qAgent = c.req.query('agentId')?.trim() || undefined;
    const qCompany = c.req.query('companyId')?.trim() || undefined;
    const qStatus = c.req.query('status')?.trim() || undefined;
    const qTask = c.req.query('taskId')?.trim() || undefined;
    const qFrom = c.req.query('from')?.trim() ? new Date(c.req.query('from')!) : undefined;
    const qTo = c.req.query('to')?.trim() ? new Date(c.req.query('to')!) : undefined;
    const qNeedle = c.req.query('q')?.trim().toLowerCase() || '';
    const limit = Math.min(300, Math.max(1, Number(c.req.query('limit') ?? 150) || 150));
    if (qCompany && !seesAll(a)) requireCompanyScope(a, qCompany);
    const rows = await D.listAudit(db, { objectType: 'run', limit: Math.max(limit * 2, 200) });
    const [allAgents, allCompanies, costRows] = await Promise.all([
      db.query<{ id: string; display_name: string }>('SELECT id, display_name FROM agents').catch(() => []),
      db.query<{ id: string; name: string }>('SELECT id, name FROM companies').catch(() => []),
      db.query<{ run_id: string; rub_minor: number; model: string | null }>('SELECT run_id, coalesce(sum(rub_minor),0)::bigint AS rub_minor, max(model) AS model FROM cost_attributions WHERE run_id IS NOT NULL GROUP BY run_id').catch(() => []),
    ]);
    const agentNames = new Map(allAgents.map((x) => [x.id, x.display_name]));
    const companyNames = new Map(allCompanies.map((x) => [x.id, x.name]));
    const costsByRun = new Map(costRows.map((x) => [x.run_id, { rubMinor: Number(x.rub_minor), model: x.model }]));
    const seen = new Set<string>();
    const items = [];
    for (const r of rows) {
      if (r.action !== 'run.start' || !r.object_id || seen.has(r.object_id)) continue;
      if (!seesAll(a) && (!r.company_id || !(a.readable ?? [a.companyId]).includes(r.company_id))) continue;
      if (qCompany && r.company_id !== qCompany) continue;
      const aid = (r.payload as { agentId?: string }).agentId ?? null;
      if (qAgent && aid !== qAgent) continue;
      const started = new Date(r.occurred_at);
      if (qFrom && !Number.isNaN(qFrom.getTime()) && started < qFrom) continue;
      if (qTo && !Number.isNaN(qTo.getTime()) && started > qTo) continue;
      const meta = metaFromPayload(r.payload);
      if (qTask && meta.taskId !== qTask) continue;
      seen.add(r.object_id);
      const h = await deps.exec.run.get(r.object_id as never).catch(() => undefined);
      const status = h?.status ?? 'unknown';
      if (qStatus && status !== qStatus) continue;
      const events = h ? await deps.exec.run.events(r.object_id as never).catch(() => []) : [];
      const outputText = runOutputText(events);
      const agentName = aid ? (agentNames.get(aid) ?? null) : null;
      const companyName = r.company_id ? (companyNames.get(r.company_id) ?? null) : null;
      if (qNeedle) {
        const hay = [r.object_id, agentName, companyName, meta.prompt, outputText, status].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(qNeedle)) continue;
      }
      const trace = runTrace(events as unknown as Array<Record<string, unknown>>, started.toISOString());
      const cost = costsByRun.get(r.object_id);
      items.push({
        runId: r.object_id, status, companyId: r.company_id, companyName, agentId: aid, agentName,
        startedAt: r.occurred_at, finishedAt: trace.finishedAt, durationMs: trace.durationMs,
        model: cost?.model ?? trace.model, costMinor: cost ? cost.rubMinor : null,
        ...meta, outputText, events, usage: runUsage(events),
      });
      if (items.length >= limit) break;
    }
    return c.json({ items });
  });

  app.get('/api/v1/treasury/invoices', async (c) => {
    const a = c.get('actor');
    const rows = await db.query<{ company_id: string }>('SELECT * FROM payment_invoices ORDER BY created_at DESC LIMIT 200');
    return c.json({ items: rows.filter((r) => seesAll(a) || (a.kind === 'observer' && a.readable?.includes(r.company_id))) });
  });

  /** Webhook tester (mock T-Bank only): builds a correctly signed notification and feeds it through the real webhook path. */
  app.post('/api/v1/treasury/webhooks/tbank/simulate', async (c) => {
    requireOwner(c.get('actor'));
    const mock = deps.payments as unknown as { notification?: (id: string, status: string) => Record<string, unknown> };
    if (typeof mock.notification !== 'function') throw new DomainError('not_found', 404);
    const b = await body(c);
    const inv = await D.one<{ provider_payment_id: string | null; company_id: string }>(db, 'SELECT provider_payment_id, company_id FROM payment_invoices WHERE id::text = $1', [str(b.invoiceId, 'invoiceId')]);
    if (!inv?.provider_payment_id) throw new DomainError('not_found', 404);
    requireCompanyScope(c.get('actor'), inv.company_id);
    const n = mock.notification(inv.provider_payment_id, optStr(b.status) ?? 'CONFIRMED');
    const tampered = b.tamper === true ? { ...n, Amount: Number(n.Amount ?? 0) + 100 } : n;
    const res = await app.request('/api/v1/treasury/webhooks/tbank', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(tampered) });
    return c.json({ status: res.status, response: await res.text(), notification: { PaymentId: n.PaymentId, Status: n.Status, Amount: tampered.Amount } });
  });

  /** Constitution and company scope (read model for the cabinet and Mini App). */
  app.get('/api/v1/constitution', async (c) => {
    const a = c.get('actor');
    const current = await D.one(db, `SELECT id, version, content, content_hash, status, decided_at FROM constitution_versions WHERE holding_id = $1 AND status = 'accepted' ORDER BY version DESC LIMIT 1`, [deps.holdingId])
      ?? await D.one(db, `SELECT id, version, content, content_hash, status, decided_at FROM constitution_versions WHERE holding_id = $1 ORDER BY version DESC LIMIT 1`, [deps.holdingId]);
    const companies = (await D.listCompanies(db)).filter((x) => seesAll(a) || a.readable?.includes(x.id));
    const scope = [];
    for (const co of companies) {
      scope.push({ id: co.id, name: co.name, slug: co.slug, role: co.role,
        budgetMonthMinor: await D.resolveSetting(db, 'budget.month', { companyId: co.id }).then((r) => r.value).catch(() => null),
        autonomy: await D.listAssignments(db, co.id) });
    }
    return c.json({ current: current ?? null, scope });
  });
}
