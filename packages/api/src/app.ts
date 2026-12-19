import { Hono, type Context } from 'hono';
import { BankError } from '@uprava/bank';
import { ImportError } from '@uprava/bank-import';
import { ForgeError } from '@uprava/forge';
import { DomainError, findSession, getAgent, getPerson, readableCompanyIds, effectiveRole } from '@uprava/db';
import { mutationDenied, readDenied, roleAllows } from './rbac';
import type { Actor, Deps, Env } from './context';
import { registerRoutes, registerUiRoutes } from './routes';
import { registerTeamRoutes } from './team-routes';
import { registerLlmSubscriptionRoutes } from './llm-subscription-routes';
import { registerSkillRoutes } from './skill-routes';
import { registerChatRoutes } from './chat-routes';
import { registerArtifactRoutes } from './artifact-routes';
import { registerTaskRoutes } from './task-routes';
import { registerKassaRoutes } from './kassa-routes';
import { instrumentOpa, logEvent, metricsAccessFromEnv, metricsFor, observabilityMiddleware, registerMetricsRoute, type MetricsAccess } from './metrics';

const PUBLIC = [/^\/health$/, /^\/ready$/, /^\/api\/v1\/auth\/(login|telegram|invite\/accept|password-reset\/(request|confirm))$/, /^\/api\/v1\/treasury\/webhooks\/tbank$/, /^\/api\/v1\/forge\/webhooks\/[^/]+$/, /^\/api\/v1\/telegram\/webhook$/];
/** Public reads: approved UI dictionaries (needed before sign-in) and dev-only helpers (404 unless deps.dev). */
const PUBLIC_GET = [/^\/api\/v1\/i18n\/dictionaries\/[a-z]{2}(-[A-Z]{2})?$/, /^\/api\/v1\/i18n\/languages$/, /^\/api\/v1\/dev\/accounts$/, /^\/api\/v1\/auth\/config$/, /^\/api\/v1\/auth\/invite\/[^/]+$/];
const PUBLIC_POST = [/^\/api\/v1\/dev\/miniapp-login$/];
/** Runner-internal endpoints: no user session; each handler verifies the shared runner bearer itself. */
const INTERNAL = /^\/api\/v1\/internal\//;

function pickLocale(c: Context, deps: Deps): string {
  const h = c.req.header('accept-language')?.split(',')[0]?.split('-')[0]?.trim();
  return deps.i18n.localeFor(h || undefined);
}

export function errorBody(deps: Deps, locale: string, code: string, details: Record<string, unknown> = {}) {
  const t = deps.i18n.translator(locale);
  let message = t.t(`errors.${code}`);
  if (message === `errors.${code}`) message = t.t('errors.generic', { code });
  if (code === 'validation' && typeof details.message === 'string' && details.message) {
    message = `${message}: ${details.message}`;
  }
  return { error: { code, message, details } };
}

/** Forge errors → HTTP: config problems are 503/422, forge-side failures 502, state conflicts 409. */
function forgeHttpStatus(code: string): 404 | 409 | 422 | 502 | 503 {
  if (code === 'forge.not_configured') return 503;
  if (code === 'forge.unsupported' || code === 'forge.validation') return 422;
  if (code === 'forge.not_found') return 404;
  if (code === 'forge.sha_mismatch' || code === 'forge.not_mergeable' || code === 'forge.conflict' || code === 'forge.gate_failed') return 409;
  return 502;
}

export interface AppOptions {
  /** /metrics protection; default from UPRAVA_METRICS_TOKEN / UPRAVA_METRICS_ALLOW. */
  metricsAccess?: MetricsAccess;
  /** structured JSON request logs (default on unless UPRAVA_LOG_REQUESTS=0) */
  requestLog?: boolean;
  logWrite?: (line: string) => void;
}

export function createApp(depsIn: Deps, opts: AppOptions = {}) {
  const app = new Hono<Env>();
  const metrics = metricsFor(depsIn.db);
  const deps: Deps = { ...depsIn, opa: instrumentOpa(depsIn.opa, metrics) };
  app.use('*', observabilityMiddleware(metrics, { log: opts.requestLog ?? (process.env.UPRAVA_LOG_REQUESTS ? process.env.UPRAVA_LOG_REQUESTS !== '0' : !process.env.VITEST), write: opts.logWrite }));
  const now = () => (deps.clock ? deps.clock() : new Date());

  app.onError((err, c) => {
    const locale = c.get('locale') ?? pickLocale(c, deps);
    if (err instanceof DomainError) return c.json(errorBody(deps, locale, err.code, err.details), err.status);
    if (err instanceof BankError) return c.json(errorBody(deps, locale, err.code, { bankErrorId: err.opts.bankErrorId, bankErrorCode: err.opts.bankErrorCode, definitive: err.opts.definitive }), err.code === 'bank.not_configured' ? 503 : 502);
    if (err instanceof ForgeError) return c.json(errorBody(deps, locale, err.code, { status: err.opts.status ?? null, retryable: !!err.opts.retryable, ...(err.opts.details ?? {}) }), forgeHttpStatus(err.code));
    if (err instanceof ImportError) return c.json(errorBody(deps, locale, err.code, { line: err.line }), 422);
    if (err instanceof SyntaxError) return c.json(errorBody(deps, locale, 'validation', { message: 'invalid JSON' }), 400);
    // message only (no stack locals / bodies); the request line with request_id is logged by the middleware
    logEvent('error', 'unhandled_error', { route: c.req.path, method: c.req.method, error: err instanceof Error ? err.name : typeof err, error_message: err instanceof Error ? err.message.slice(0, 300) : undefined }, opts.logWrite);
    return c.json(errorBody(deps, locale, 'internal'), 500);
  });
  app.notFound((c) => c.json(errorBody(deps, pickLocale(c, deps), 'not_found'), 404));

  // ── authentication: bearer session → actor (owner / observer / agent) ──
  app.use('*', async (c, next) => {
    c.set('locale', pickLocale(c, deps));
    if (c.req.path === '/metrics') return next(); // own protection: UPRAVA_METRICS_TOKEN / UPRAVA_METRICS_ALLOW
    if (PUBLIC.some((r) => r.test(c.req.path))) return next();
    if (c.req.method === 'GET' && PUBLIC_GET.some((r) => r.test(c.req.path)) && !c.req.header('authorization')) return next();
    if (c.req.method === 'POST' && PUBLIC_POST.some((r) => r.test(c.req.path))) return next();
    if (INTERNAL.test(c.req.path)) return next();
    const auth = c.req.header('authorization') ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const s = token ? await findSession(deps.db, token, now()) : undefined;
    if (!s) throw new DomainError('auth.unauthenticated', 401);
    let actor: Actor;
    if (s.subject_kind === 'agent') {
      const a = await getAgent(deps.db, s.agent_id!);
      if (a.status !== 'active') throw new DomainError('auth.unauthenticated', 401);
      actor = { kind: 'agent', id: a.id, agentId: a.id, companyId: a.company_id, channel: 'system', locale: c.get('locale'), token };
    } else {
      const p = await getPerson(deps.db, s.person_id!);
      if (p.status === 'suspended') throw new DomainError('auth.unauthenticated', 401);
      const role = effectiveRole(p);
      const isOwner = role === 'owner';
      const locale = deps.i18n.localeFor(p.locale ?? (c.req.header('accept-language') ? c.get('locale') : undefined));
      // Legacy observers (created before roles existed, via company read grants) keep their old scope and get no role delegation.
      const grants = isOwner ? [] : await readableCompanyIds(deps.db, p.id);
      const legacyObserver = !isOwner && role === 'auditor' && grants.length > 0;
      let readable: string[] | undefined;
      if (isOwner) readable = undefined;
      else if (p.company_scope && p.company_scope.length) readable = p.company_scope;
      else if (legacyObserver) readable = grants;
      else readable = undefined; // whole holding (director / accountant / invited auditor)
      actor = {
        kind: isOwner ? 'owner' : 'observer', id: p.id, personId: p.id, channel: s.channel, locale, token,
        readable, role, legacyObserver,
      };
      c.set('locale', locale);
    }
    c.set('actor', actor);
    // RBAC: non-owner roles are limited by role; auditors are read-only everywhere except personal settings.
    if (actor.kind === 'observer') {
      const role = actor.role ?? 'auditor';
      if (readDenied(actor, c.req.method, c.req.path)) throw new DomainError('auth.role_forbidden', 403);
      if (mutationDenied(actor, c.req.method, c.req.path)) throw new DomainError(role === 'auditor' ? 'auth.read_only' : 'auth.role_forbidden', 403);
      actor.delegated = !actor.legacyObserver && roleAllows(role, c.req.method, c.req.path);
    }
    return next();
  });

  app.get('/health', async (c) => c.json({ ok: true, service: 'uprava-api', version: deps.version ?? '0.5.0', time: now().toISOString() }));

  app.get('/ready', async (c) => {
    const checks: Record<string, boolean> = {};
    try { await deps.db.query('SELECT 1'); checks.db = true; } catch { checks.db = false; }
    // OPA must actually answer: an empty input must come back as a policy deny, not as "unavailable".
    const d = await deps.opa.evaluate('uprava/authz/decision', {});
    checks.opa = d.backend !== 'none' && !d.reasons.includes('opa_unavailable') && !d.reasons.includes('opa_timeout');
    checks.execution = (await deps.exec.health().catch(() => ({ ok: false }))).ok;
    const ok = Object.values(checks).every(Boolean);
    return c.json({ ok, checks }, ok ? 200 : 503);
  });

  registerMetricsRoute(app, deps.db, metrics, opts.metricsAccess ?? metricsAccessFromEnv(), deps.version);

  registerRoutes(app, deps, now);
  registerUiRoutes(app, deps, now);
  registerTeamRoutes(app, deps, now);
  registerLlmSubscriptionRoutes(app, deps, now);
  registerSkillRoutes(app, deps);
  registerChatRoutes(app, deps);
  registerArtifactRoutes(app, deps);
  registerTaskRoutes(app, deps);
  registerKassaRoutes(app, deps, now);
  return app;
}
