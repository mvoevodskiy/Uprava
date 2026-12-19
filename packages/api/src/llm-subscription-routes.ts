/** HTTP routes for Codex / Grok subscription logins and LLM completions (T-20, Phase A). Owner-only mutations. */
import { timingSafeEqual } from 'node:crypto';
import type { Context, Hono } from 'hono';
import * as D from '@uprava/db';
import { DomainError } from '@uprava/db';
import type { Deps, Env } from './context';
import { audit, body, optStr, requireOwner } from './routes';
import * as S from './llm-subscriptions';

type C = Context<Env>;

const safeAudit = (p: D.SubscriptionProviderRow) => ({
  slug: p.slug, providerType: p.provider_type, authMode: p.subscription_auth_mode, authStatus: p.auth_status, accountLabel: p.account_label,
});

export function registerLlmSubscriptionRoutes(app: Hono<Env>, deps: Deps, now: () => Date): void {
  const { db } = deps;

  const load = async (c: C) => {
    const p = await D.getSubscriptionProvider(db, c.req.param('id') ?? '');
    S.kindOf(p);
    return p;
  };
  const view = async (id: string) => D.publicSubscription(await D.getSubscriptionProvider(db, id));

  app.get('/api/v1/llm/subscriptions', async (c) => {
    requireOwner(c.get('actor'));
    const all = await D.listSubscriptionProviders(db);
    const items = all.filter((p) => p.provider_type === 'codex' || p.provider_type === 'grok_build' || p.credentials_sealed);
    const slots = S.SUBSCRIPTION_KINDS.map((kind) => {
      const found = all.find((p) => p.provider_type === kind && p.slug === S.SLOT_DEFAULTS[kind].slug) ?? all.find((p) => p.provider_type === kind);
      return { providerType: kind, ...S.SLOT_DEFAULTS[kind], exists: !!found, providerId: found?.id ?? null };
    });
    const def = all.find((p) => p.is_uprava_default);
    return c.json({ items: items.map(D.publicSubscription), slots, upravaDefaultProviderId: def?.id ?? null });
  });

  app.post('/api/v1/llm/subscriptions/ensure', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const kind = (optStr(b.providerType) ?? optStr(b.kind)) as S.SubscriptionKind | undefined;
    if (!kind || !S.SUBSCRIPTION_KINDS.includes(kind)) throw new DomainError('validation', 422, { field: 'providerType', allowed: S.SUBSCRIPTION_KINDS });
    const d = S.SLOT_DEFAULTS[kind];
    const model = optStr(b.modelName);
    const r = await db.tx(async (q) => {
      let p = await D.findProviderBySlug(q, d.slug);
      if (p && p.provider_type !== kind) p = await D.findProviderByType(q, kind);
      if (!p) p = await D.findProviderByType(q, kind);
      let created = false;
      if (!p) {
        const row = await D.createProvider(q, { slug: d.slug, name: optStr(b.name) ?? d.name, providerType: kind, authMode: 'subscription', modelName: model ?? d.model });
        p = await D.getSubscriptionProvider(q, row.id);
        created = true;
        await audit(q, a, 'llm_subscription.ensure', 'model_provider', p.id, { payload: { ...safeAudit(p), created } });
      } else if (model && model !== p.model_name) {
        await D.updateProvider(q, p.id, { modelName: model });
        p = await D.getSubscriptionProvider(q, p.id);
      }
      return { p, created };
    });
    return c.json({ ...D.publicSubscription(r.p), created: r.created }, r.created ? 201 : 200);
  });

  app.post('/api/v1/llm/subscriptions/:id/auth/device/start', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const p = await load(c);
    const r = await S.deviceStart(deps, p, now());
    await audit(db, a, 'llm_subscription.device_start', 'model_provider', p.id, { payload: { slug: p.slug, providerType: p.provider_type, flowId: r.flowId } });
    return c.json(r);
  });

  app.post('/api/v1/llm/subscriptions/:id/auth/device/poll', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const p = await load(c);
    const b = await body(c);
    const r = await S.devicePoll(deps, p, now(), optStr(b.flowId));
    if (r.status === 'connected') {
      const cur = await D.getSubscriptionProvider(db, p.id);
      await audit(db, a, 'llm_subscription.connected', 'model_provider', p.id, { payload: { ...safeAudit(cur), via: 'oauth_device' } });
    }
    return c.json({ ...r, provider: await view(p.id) });
  });

  app.post('/api/v1/llm/subscriptions/:id/auth/pkce/start', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const p = await load(c);
    const r = await S.pkceStart(deps, p, now());
    await audit(db, a, 'llm_subscription.pkce_start', 'model_provider', p.id, { payload: { slug: p.slug, providerType: p.provider_type, flowId: r.flowId } });
    return c.json(r);
  });

  app.post('/api/v1/llm/subscriptions/:id/auth/pkce/complete', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const p = await load(c);
    const b = await body(c);
    await S.pkceComplete(deps, p, now(), { redirectUrl: optStr(b.redirectUrl), code: optStr(b.code), state: optStr(b.state), flowId: optStr(b.flowId) });
    const cur = await D.getSubscriptionProvider(db, p.id);
    await audit(db, a, 'llm_subscription.connected', 'model_provider', p.id, { payload: { ...safeAudit(cur), via: 'oauth_pkce' } });
    return c.json({ status: 'connected', provider: D.publicSubscription(cur) });
  });

  app.post('/api/v1/llm/subscriptions/:id/auth/import', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const p = await load(c);
    const b = await body(c);
    const r = await S.importCredentials(deps, p, { authJson: b.authJson, apiKey: b.apiKey });
    const cur = await D.getSubscriptionProvider(db, p.id);
    await audit(db, a, 'llm_subscription.connected', 'model_provider', p.id, { payload: { ...safeAudit(cur), via: cur.subscription_auth_mode, credentialKind: r.mode } });
    return c.json({ status: 'connected', provider: D.publicSubscription(cur) });
  });

  app.post('/api/v1/llm/subscriptions/:id/auth/refresh', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const p = await load(c);
    const creds = S.storedCredentials(deps, p);
    if (!creds || p.auth_status === 'disconnected') throw new DomainError('llm.not_connected', 409, { providerId: p.id });
    await S.refreshCredentials(deps, p, creds);
    const cur = await D.getSubscriptionProvider(db, p.id);
    await audit(db, a, 'llm_subscription.refresh', 'model_provider', p.id, { payload: safeAudit(cur) });
    return c.json({ status: 'connected', provider: D.publicSubscription(cur) });
  });

  app.post('/api/v1/llm/subscriptions/:id/test', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const p = await D.getSubscriptionProvider(db, c.req.param('id') ?? '');
    const r = await S.testConnection(deps, p, now());
    await audit(db, a, 'llm_subscription.test', 'model_provider', p.id, { payload: { slug: p.slug, providerType: p.provider_type, success: r.success, status: r.status } });
    return c.json(r);
  });

  app.post('/api/v1/llm/subscriptions/:id/disconnect', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const p = await load(c);
    // No transaction wrapper here: disconnect calls the upstream revoke endpoint, and on PGlite a query issued
    // through deps.db inside an open transaction would wait on the single connection forever.
    const r = await S.disconnect(deps, p);
    await audit(db, a, 'llm_subscription.disconnect', 'model_provider', p.id, { payload: { slug: p.slug, providerType: p.provider_type, revoked: r.revoked, wasUpravaDefault: p.is_uprava_default } });
    return c.json({ status: 'disconnected', revoked: r.revoked, provider: D.publicSubscription(r.provider) });
  });

  const setDefault = async (c: C) => {
    const a = c.get('actor'); requireOwner(a);
    // Any model_providers row of any type may be the default, not only Codex / Grok subscriptions.
    const p = await D.getSubscriptionProvider(db, c.req.param('id') ?? '');
    const b = await body(c);
    const enable = b.enabled !== false;
    if (enable && (!p.credentials_sealed || p.auth_status === 'disconnected')) throw new DomainError('llm.not_connected', 409, { providerId: p.id });
    if (enable && !p.enabled) throw new DomainError('llm.provider_disabled', 409, { providerId: p.id });
    await db.tx(async (q) => {
      if (enable) await D.setUpravaDefaultProvider(q, p.id);
      else if (p.is_uprava_default) await D.setUpravaDefaultProvider(q, null);
      await audit(q, a, 'llm_subscription.set_uprava_default', 'model_provider', p.id, { payload: { slug: p.slug, providerType: p.provider_type, enabled: enable } });
    });
    return c.json({ provider: D.publicSubscription(await D.getSubscriptionProvider(db, p.id)), upravaDefaultProviderId: (await D.getUpravaDefaultProvider(db))?.id ?? null });
  };
  app.post('/api/v1/llm/subscriptions/:id/set-uprava-default', setDefault);
  app.post('/api/v1/llm/subscriptions/:id/default', setDefault);

  const completionBody = async (c: C) => {
    const b = await body(c);
    const messages = S.normalizeMessages(b);
    const tools = S.normalizeTools(b);
    const toolChoice = S.normalizeToolChoice(b);
    const maxTokens = typeof b.maxTokens === 'number' && Number.isSafeInteger(b.maxTokens) && b.maxTokens > 0 ? b.maxTokens : null;
    return { b, input: { messages, model: optStr(b.model) ?? null, maxTokens, ...(tools ? { tools } : {}), ...(toolChoice ? { toolChoice } : {}) } };
  };

  const approxPromptTokens = (msgs: S.ChatMessage[]): number => {
    const chars = msgs.reduce((sum, m) => sum + (typeof m.content === 'string' ? m.content.length : 0) + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0), 0);
    return Math.max(1, Math.ceil(chars / 4));
  };

  const resolveCallContext = async (runId: string | null, execOrUuidAgentId: string | null) => {
    let companyId: string | null = null;
    let agentId: string | null = null;
    let initiativeId: string | null = null;
    let taskId: string | null = null;
    if (runId) {
      const starts = await D.listAudit(db, { objectType: 'run', objectId: runId, limit: 10 }).catch(() => []);
      const start = starts.find((x) => x.action === 'run.start');
      if (start) {
        companyId = start.company_id ?? null;
        const pl = start.payload as { agentId?: unknown; initiativeId?: unknown; taskId?: unknown } | null;
        if (typeof pl?.agentId === 'string' && D.isUuid(pl.agentId)) agentId = pl.agentId;
        if (typeof pl?.initiativeId === 'string' && D.isUuid(pl.initiativeId)) initiativeId = pl.initiativeId;
        if (typeof pl?.taskId === 'string' && D.isUuid(pl.taskId)) taskId = pl.taskId;
      }
    }
    if ((!agentId || !companyId) && execOrUuidAgentId) {
      const ag = D.isUuid(execOrUuidAgentId)
        ? await D.one<{ id: string; company_id: string }>(db, 'SELECT id, company_id FROM agents WHERE id = $1 LIMIT 1', [execOrUuidAgentId]).catch(() => undefined)
        : await D.one<{ id: string; company_id: string }>(db, 'SELECT id, company_id FROM agents WHERE exec_agent_id = $1 LIMIT 1', [execOrUuidAgentId]).catch(() => undefined);
      if (ag) {
        agentId ??= ag.id;
        companyId ??= ag.company_id;
      }
    }
    return { companyId, agentId, initiativeId, taskId };
  };

  app.post('/api/v1/llm/uprava/complete', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const { b, input } = await completionBody(c);
    const providerId = optStr(b.providerId);
    const p = providerId ? await D.getSubscriptionProvider(db, providerId) : await D.getUpravaDefaultProvider(db);
    if (!p) throw new DomainError('llm.no_uprava_default', 409, {});
    const t0 = Date.now();
    try {
      const r = await S.completeWithProvider(deps, p.id, input, now());
      const durationMs = Date.now() - t0;
      await D.recordLlmCallEvent(db, {
        providerId: p.id, model: r.model,
        inputTokens: r.usage.inputTokens ?? approxPromptTokens(input.messages),
        cachedTokens: r.usage.cachedTokens ?? 0,
        outputTokens: r.usage.outputTokens ?? 0,
        reasoningTokens: r.usage.reasoningTokens ?? 0,
        providerCostMinor: r.usage.providerCostMinor ?? null,
        status: 'success', httpStatus: 200, durationMs,
      }).catch(() => undefined);
      await D.appendAudit(db, { actorKind: 'owner', actorId: a.id, action: 'llm_subscription.uprava_complete', objectType: 'model_provider', objectId: p.id, channel: a.channel,
        payload: { providerType: r.providerType, model: r.model, inputTokens: r.usage.inputTokens, cachedTokens: r.usage.cachedTokens ?? 0, outputTokens: r.usage.outputTokens, reasoningTokens: r.usage.reasoningTokens ?? 0 } });
      return c.json(r);
    } catch (err) {
      const durationMs = Date.now() - t0;
      const httpStatus = err instanceof DomainError ? err.status : 502;
      const detail = err instanceof Error ? err.message : String(err);
      await D.recordLlmCallEvent(db, {
        providerId: p.id, model: input.model || p.model_name || '',
        inputTokens: approxPromptTokens(input.messages), outputTokens: 0,
        status: 'failed', httpStatus, durationMs, errorDetail: detail, estimatedFromTimeout: durationMs >= 30_000,
      }).catch(() => undefined);
      throw err;
    }
  });

  // Internal proxy for @uprava/runner: authenticated by the shared runner bearer, not by a user session.
  app.post('/api/v1/internal/llm/complete', async (c) => {
    const expected = deps.llm?.runnerToken ?? '';
    const auth = c.req.header('authorization') ?? '';
    const got = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const ea = Buffer.from(expected); const ga = Buffer.from(got);
    if (!expected || !got || ea.length !== ga.length || !timingSafeEqual(ea, ga)) throw new DomainError('auth.unauthenticated', 401);
    const { b, input } = await completionBody(c);
    const runId = optStr(b.runId) ?? null;
    const rawAgentId = optStr(b.agentId) ?? null;
    const p = await S.resolveProviderForRunner(deps, { providerId: optStr(b.providerId), agentId: rawAgentId ?? undefined });
    const ctx = await resolveCallContext(runId, rawAgentId);
    const t0 = Date.now();
    try {
      const r = await S.completeWithProvider(deps, p.id, input, now());
      const durationMs = Date.now() - t0;
      await D.recordLlmCallEvent(db, {
        companyId: ctx.companyId, agentId: ctx.agentId, initiativeId: ctx.initiativeId, taskId: ctx.taskId,
        runId, providerId: p.id, model: r.model,
        inputTokens: r.usage.inputTokens ?? approxPromptTokens(input.messages),
        cachedTokens: r.usage.cachedTokens ?? 0,
        outputTokens: r.usage.outputTokens ?? 0,
        reasoningTokens: r.usage.reasoningTokens ?? 0,
        providerCostMinor: r.usage.providerCostMinor ?? null,
        status: 'success', httpStatus: 200, durationMs,
      }).catch(() => undefined);
      await D.appendAudit(db, { actorKind: 'system', actorId: 'runner', action: 'llm_subscription.runner_complete', objectType: 'model_provider', objectId: p.id, companyId: ctx.companyId,
        payload: { providerType: r.providerType, model: r.model, agentId: rawAgentId, runId, inputTokens: r.usage.inputTokens, cachedTokens: r.usage.cachedTokens ?? 0, outputTokens: r.usage.outputTokens, reasoningTokens: r.usage.reasoningTokens ?? 0 } });
      return c.json(r);
    } catch (err) {
      const durationMs = Date.now() - t0;
      const httpStatus = err instanceof DomainError ? err.status : 502;
      const errDetail = err instanceof DomainError
        ? String((err.details as { detail?: unknown; status?: unknown })?.detail ?? err.code)
        : (err instanceof Error ? err.message : String(err));
      // Record failed/timed-out attempt immediately so 502 disconnects & gateway timeouts are visible in Kassa.
      const estIn = approxPromptTokens(input.messages);
      await D.recordLlmCallEvent(db, {
        companyId: ctx.companyId, agentId: ctx.agentId, initiativeId: ctx.initiativeId, taskId: ctx.taskId,
        runId, providerId: p.id, model: input.model || p.model_name || '',
        inputTokens: estIn, outputTokens: 0,
        status: 'failed', httpStatus, durationMs, errorDetail: errDetail, estimatedFromTimeout: durationMs >= 30_000,
      }).catch(() => undefined);
      throw err;
    }
  });
}
