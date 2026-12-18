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

  app.post('/api/v1/llm/uprava/complete', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const { b, input } = await completionBody(c);
    const providerId = optStr(b.providerId);
    const p = providerId ? await D.getSubscriptionProvider(db, providerId) : await D.getUpravaDefaultProvider(db);
    if (!p) throw new DomainError('llm.no_uprava_default', 409, {});
    const r = await S.completeWithProvider(deps, p.id, input, now());
    await D.appendAudit(db, { actorKind: 'owner', actorId: a.id, action: 'llm_subscription.uprava_complete', objectType: 'model_provider', objectId: p.id, channel: a.channel,
      payload: { providerType: r.providerType, model: r.model, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens } });
    return c.json(r);
  });

  // Internal proxy for @uprava/runner: authenticated by the shared runner bearer, not by a user session.
  app.post('/api/v1/internal/llm/complete', async (c) => {
    const expected = deps.llm?.runnerToken ?? '';
    const auth = c.req.header('authorization') ?? '';
    const got = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const ea = Buffer.from(expected); const ga = Buffer.from(got);
    if (!expected || !got || ea.length !== ga.length || !timingSafeEqual(ea, ga)) throw new DomainError('auth.unauthenticated', 401);
    const { b, input } = await completionBody(c);
    const p = await S.resolveProviderForRunner(deps, { providerId: optStr(b.providerId), agentId: optStr(b.agentId) });
    const r = await S.completeWithProvider(deps, p.id, input, now());
    await D.appendAudit(db, { actorKind: 'system', actorId: 'runner', action: 'llm_subscription.runner_complete', objectType: 'model_provider', objectId: p.id,
      payload: { providerType: r.providerType, model: r.model, agentId: optStr(b.agentId) ?? null, runId: optStr(b.runId) ?? null, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens } });
    return c.json(r);
  });
}
