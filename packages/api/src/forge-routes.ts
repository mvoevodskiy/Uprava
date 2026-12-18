/**
 * Forge routes (GitFlic cloud / Self-Hosted, GitLab CE / Self-Hosted): per-repo config, connectivity check, merge requests,
 * Uprava's merge gate (green pipeline on the exact head SHA → OPA merge.main → allow | owner card) and verified webhooks.
 */
import type { Context, Hono } from 'hono';
import { FORGE_CAPABILITIES, ForgeError, forgeHostingOf, forgeKindOf, normalizeForgeEvent, resolveApiUrl, verifyForgeWebhook } from '@uprava/forge';
import * as D from '@uprava/db';
import { DomainError, type Queryable } from '@uprava/db';
import type { Actor, Deps, Env } from './context';
import { opaActorKind, requireCompanyScope, type Helpers } from './routes';
import { metricsFor } from './metrics';

const strList = (v: unknown, field: string): string[] | undefined => {
  if (v === undefined) return undefined;
  if (typeof v === 'string') return v.split(/[\s,]+/).filter(Boolean);
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v as string[];
  throw new DomainError('validation', 422, { field });
};
const nullableStr = (v: unknown, field: string): string | null | undefined => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'string') throw new DomainError('validation', 422, { field });
  return v.trim();
};
/** Forge fields of a repo create / patch body. */
export function forgePatchFrom(b: Record<string, unknown>): D.ForgePatch {
  return {
    projectPath: nullableStr(b.projectPath, 'projectPath'), apiUrl: nullableStr(b.apiUrl, 'apiUrl'), tokenRef: nullableStr(b.tokenRef, 'tokenRef'),
    webhookSecretRef: nullableStr(b.webhookSecretRef, 'webhookSecretRef'), webhookSigningRef: nullableStr(b.webhookSigningRef, 'webhookSigningRef'),
    caRef: nullableStr(b.caRef, 'caRef'), webhookAllowlist: strList(b.webhookAllowlist, 'webhookAllowlist'), mergeTargets: strList(b.mergeTargets, 'mergeTargets'),
  };
}
export const hasForgePatch = (p: D.ForgePatch) => Object.values(p).some((v) => v !== undefined);

export function registerForgeRoutes(app: Hono<Env>, deps: Deps, now: () => Date, h: Helpers): void {
  const { db } = deps;
  const { body, str, optStr, requireOwner, audit, authzInput } = h;

  const readRepo = async (a: Actor, id: string, q: Queryable = db) => {
    const r = await D.getRepositoryForge(q, id);
    if (a.kind === 'observer' && a.readable && !a.readable.includes(r.company_id)) throw new DomainError('repo.not_found', 404, { id });
    if (a.kind === 'agent' && a.companyId !== r.company_id) throw new DomainError('repo.not_found', 404, { id });
    return r;
  };
  const writer = (a: Actor) => { if (a.kind === 'observer' && !a.delegated) throw new DomainError('auth.read_only', 403); };
  const iidOf = (c: Context<Env>) => { const n = Number(c.req.param('iid')); if (!Number.isSafeInteger(n) || n < 1) throw new DomainError('validation', 422, { field: 'iid' }); return n; };
  const pathOf = (r: D.RepoForgeRow) => { if (!r.forge_project_path) throw new ForgeError('forge.not_configured', 'repository has no forge project path'); return r.forge_project_path; };

  const view = (r: D.RepoForgeRow) => {
    const hosting = forgeHostingOf(r.hosting);
    let apiUrl: string | null = null;
    try { apiUrl = hosting ? resolveApiUrl({ hosting: r.hosting, baseUrl: r.forge_base_url, apiUrl: r.forge_api_url }) : null; } catch { apiUrl = null; }
    return {
      repoId: r.id, hosting: r.hosting, forge: hosting, kind: hosting ? forgeKindOf(hosting) : null, supported: !!hosting,
      baseUrl: r.forge_base_url, apiUrl, apiUrlOverride: r.forge_api_url, projectPath: r.forge_project_path,
      tokenRef: r.forge_token_ref, webhookSecretRef: r.forge_webhook_secret_ref, webhookSigningRef: r.forge_webhook_signing_ref, caRef: r.forge_ca_ref,
      webhookAllowlist: r.forge_webhook_allowlist, mergeTargets: r.forge_merge_targets, protectedPaths: r.protected_paths,
      webhookPath: '/api/v1/forge/webhooks/' + r.id, secretsResolve: deps.forge.secretsPresent(r),
      capabilities: hosting ? FORGE_CAPABILITIES[hosting] : null,
    };
  };

  app.get('/api/v1/forges', (c) => c.json({ items: Object.entries(FORGE_CAPABILITIES).map(([hosting, cap]) => ({ hosting, ...cap })) }));

  app.get('/api/v1/repos/:id/forge', async (c) => {
    const a = c.get('actor');
    const r = await readRepo(a, c.req.param('id'));
    const v = view(r);
    return c.json(a.kind === 'owner' ? v : { ...v, tokenRef: undefined, webhookSecretRef: undefined, webhookSigningRef: undefined, caRef: undefined, webhookAllowlist: undefined });
  });

  app.patch('/api/v1/repos/:id/forge', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const p = forgePatchFrom(await body(c));
    const r = await db.tx(async (q) => {
      const cur = await D.getRepositoryForge(q, c.req.param('id'));
      requireCompanyScope(a, cur.company_id);
      const x = await D.updateRepositoryForge(q, cur.id, p);
      await audit(q, a, 'repo.forge.update', 'repository', x.id, { companyId: x.company_id, payload: { ...p } });
      return x;
    });
    return c.json(view(r));
  });

  /** Connectivity: token owner + project (no writes). */
  app.post('/api/v1/repos/:id/forge/check', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const r = await readRepo(a, c.req.param('id'));
    const f = await deps.forge.port(r);
    const identity = await f.whoami();
    const project = r.forge_project_path ? await f.getProject(r.forge_project_path) : null;
    await audit(db, a, 'repo.forge.check', 'repository', r.id, { companyId: r.company_id, decision: 'executed', payload: { forge: f.kind, apiUrl: f.apiUrl, user: identity.username, project: project?.path ?? null } });
    return c.json({ connected: true, forge: f.kind, apiUrl: f.apiUrl, identity, project });
  });

  app.get('/api/v1/repos/:id/forge/projects', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const r = await readRepo(a, c.req.param('id'));
    return c.json(await (await deps.forge.port(r)).listProjects({ search: c.req.query('search'), page: Number(c.req.query('page') ?? 1) || 1 }));
  });

  app.get('/api/v1/repos/:id/merge-requests', async (c) => {
    const a = c.get('actor');
    const r = await readRepo(a, c.req.param('id'));
    const state = (c.req.query('state') ?? 'opened') as 'opened' | 'merged' | 'closed' | 'all';
    if (!['opened', 'merged', 'closed', 'all'].includes(state)) throw new DomainError('validation', 422, { field: 'state' });
    return c.json(await (await deps.forge.port(r)).listMergeRequests(pathOf(r), { state, page: Number(c.req.query('page') ?? 1) || 1 }));
  });

  /** MR + head pipeline + Uprava gate (what the merge button will check). */
  app.get('/api/v1/repos/:id/merge-requests/:iid', async (c) => {
    const a = c.get('actor');
    const r = await readRepo(a, c.req.param('id'));
    const iid = iidOf(c);
    const chk = await deps.forge.check(r, iid);
    metricsFor(db).forgeEvents.inc({ provider: r.hosting, kind: 'gate_check', result: chk.gate.pass ? 'pass' : 'fail' });
    const merges = (await D.listForgeMerges(db, r.id)).filter((m) => m.mr_iid === iid);
    return c.json({ ...chk, merges });
  });

  app.post('/api/v1/repos/:id/merge-requests', async (c) => {
    const a = c.get('actor'); writer(a);
    const r = await readRepo(a, c.req.param('id'));
    const b = await body(c);
    const mr = await (await deps.forge.port(r)).createMergeRequest(pathOf(r), {
      sourceBranch: str(b.sourceBranch, 'sourceBranch'), targetBranch: optStr(b.targetBranch) ?? r.default_branch, title: str(b.title, 'title'),
      description: optStr(b.description), draft: b.draft === true, squash: b.squash === true, removeSourceBranch: b.removeSourceBranch === true,
    });
    await audit(db, a, 'forge.mr.create', 'repository', r.id, { companyId: r.company_id, decision: 'executed', payload: { iid: mr.iid, sourceBranch: mr.sourceBranch, targetBranch: mr.targetBranch } });
    return c.json(mr, 201);
  });

  /** Merge through Uprava's gate: the forge itself (GitFlic Free / GitLab CE) would not stop a red or unapproved MR. */
  app.post('/api/v1/repos/:id/merge-requests/:iid/merge', async (c) => {
    const a = c.get('actor'); writer(a);
    const r = await readRepo(a, c.req.param('id'));
    const iid = iidOf(c);
    const chk = await deps.forge.check(r, iid);
    metricsFor(db).forgeEvents.inc({ provider: r.hosting, kind: 'gate_check', result: chk.gate.pass ? 'pass' : 'fail' });
    if (!chk.gate.pass) {
      await audit(db, a, 'forge.merge.gate', 'repository', r.id, { companyId: r.company_id, decision: 'deny', payload: { iid, headSha: chk.gate.headSha, reasons: chk.gate.reasons, pipeline: chk.pipeline.status } });
      throw new DomainError('forge.gate_failed', 409, { reasons: chk.gate.reasons, headSha: chk.gate.headSha, pipeline: chk.pipeline });
    }
    const headSha = chk.gate.headSha!;
    const out = await db.tx(async (q) => {
      const { merge, duplicate } = await D.upsertForgeMerge(q, { repositoryId: r.id, companyId: r.company_id, mrIid: iid, headSha, targetBranch: chk.mr.targetBranch, requestedBy: a.id, gate: chk.gate });
      if (duplicate && merge.status !== 'requested' && merge.status !== 'failed') return { merge, decision: 'existing' as const, card: merge.card_id ? await D.getCard(q, merge.card_id) : null };
      const extra = { tests_green: chk.gate.testsGreen, protected_paths_touched: chk.protectedTouched.length > 0 || !chk.changedComplete, independent_reviews: 0, repo_id: r.id, mr_iid: iid, target_branch: chk.mr.targetBranch };
      const input = await authzInput(q, { kind: opaActorKind(a), id: a.id }, { class: 'merge.main', companyId: r.company_id, extra });
      const d = await deps.opa.evaluate('uprava/authz/decision', input);
      if (d.allow) {
        const m = await D.setForgeMergeStatus(q, merge.id, { status: 'approved', errorCode: null });
        await audit(q, a, 'forge.merge.approve', 'forge_merge', merge.id, { companyId: r.company_id, decision: 'allow', opaDecisionId: d.decisionId, payload: { iid, headSha } });
        return { merge: m, decision: 'allow' as const, card: null };
      }
      if (d.require_card) {
        const params = { class: 'merge.main', portfolio: 'internal', forgeMergeId: merge.id, repoId: r.id, repo: r.name, forge: r.hosting, mrIid: iid, title: chk.mr.title,
          sourceBranch: chk.mr.sourceBranch, targetBranch: chk.mr.targetBranch, headSha, pipeline: { id: chk.pipeline.id, status: chk.pipeline.status }, protectedPathsTouched: chk.protectedTouched };
        const { card } = await D.createCard(q, { cardType: 'action', actionClass: 'merge.main', companyId: r.company_id, amountMinor: null, params, createdBy: { kind: a.kind === 'agent' ? 'agent' : 'owner', id: a.id }, ttlGroup: 'code', now: now() });
        const m = await D.setForgeMergeStatus(q, merge.id, { status: 'awaiting_card', cardId: card.id, errorCode: null });
        await audit(q, a, 'card.create', 'decision_card', card.id, { companyId: r.company_id, decision: 'card', opaDecisionId: d.decisionId, payload: { code: card.code, class: 'merge.main', iid, headSha } });
        return { merge: m, decision: 'card' as const, card };
      }
      const m = await D.setForgeMergeStatus(q, merge.id, { status: 'rejected', errorCode: 'opa.denied' });
      await audit(q, a, 'forge.merge.deny', 'forge_merge', merge.id, { companyId: r.company_id, decision: 'deny', opaDecisionId: d.decisionId, payload: { reasons: d.reasons } });
      return { merge: m, decision: 'deny' as const, card: null, reasons: d.reasons as string[], opaDecisionId: d.decisionId as string };
    });
    if (out.decision !== 'allow') metricsFor(db).forgeEvents.inc({ provider: r.hosting, kind: 'merge', result: out.decision });
    if (out.decision === 'deny') throw new DomainError('opa.denied', 403, { reasons: out.reasons, opaDecisionId: out.opaDecisionId });
    if (out.decision === 'allow') {
      const x = await deps.forge.dispatchMerge(out.merge.id, a);
      return c.json({ decision: 'allow', merge: x.merge, merged: x.merged, gate: chk.gate }, x.merged ? 200 : 502);
    }
    return c.json({ decision: out.decision, merge: out.merge, card: out.card, gate: chk.gate }, out.decision === 'card' ? 202 : 200);
  });

  app.get('/api/v1/repos/:id/merges', async (c) => {
    const r = await readRepo(c.get('actor'), c.req.param('id'));
    return c.json({ items: await D.listForgeMerges(db, r.id) });
  });

  /** Retry the merge step of an approved merge (e.g. after a forge outage); the gate is re-checked for the approved SHA. */
  app.post('/api/v1/forge/merges/:id/dispatch', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const cur = await D.getForgeMerge(db, c.req.param('id'));
    requireCompanyScope(a, cur.company_id);
    return c.json(await deps.forge.dispatchMerge(cur.id, a));
  });

  app.get('/api/v1/repos/:id/forge/deliveries', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const r = await readRepo(a, c.req.param('id'));
    return c.json({ items: await D.listWebhookDeliveries(db, r.id, Number(c.req.query('limit') ?? 50) || 50) });
  });

  // ── incoming webhooks (public route; authenticated by the forge secret / HMAC, fail closed) ──
  app.post('/api/v1/forge/webhooks/:repoId', async (c) => {
    const maxBytes = await D.getSetting<number>(db, 'forge.webhook.max_bytes');
    if (Number(c.req.header('content-length') ?? 0) > maxBytes) throw new DomainError('forge.webhook_too_large', 413);
    const raw = await c.req.text();
    if (Buffer.byteLength(raw) > maxBytes) throw new DomainError('forge.webhook_too_large', 413);
    const id = c.req.param('repoId');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new DomainError('not_found', 404);
    const repo = await D.getRepositoryForge(db, id).catch(() => null);
    const hosting = repo ? forgeHostingOf(repo.hosting) : null;
    if (!repo || !hosting) throw new DomainError('not_found', 404);
    const kind = forgeKindOf(hosting);
    const headers: Record<string, string> = {};
    c.req.raw.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    const socketIp = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress ?? null;
    const remoteIp = deps.forge.trustProxy ? (headers['x-forwarded-for']?.split(',')[0]?.trim() || socketIp) : socketIp;
    const verdict = verifyForgeWebhook({
      kind, headers, rawBody: raw, secret: deps.forge.resolve(repo.forge_webhook_secret_ref) ?? null, signingKey: deps.forge.resolve(repo.forge_webhook_signing_ref) ?? null,
      remoteIp, allowlist: repo.forge_webhook_allowlist, now: now(), toleranceS: await D.getSetting<number>(db, 'forge.webhook.tolerance'),
    });
    if (!verdict.valid) {
      await D.appendAudit(db, { actorKind: 'system', actorId: 'forge-webhook', action: 'forge.webhook.reject', objectType: 'repository', objectId: repo.id, companyId: repo.company_id, decision: 'deny', channel: 'system', payload: { reason: verdict.reason, forge: kind, ip: remoteIp } });
      metricsFor(db).forgeEvents.inc({ provider: kind, kind: 'webhook', result: 'rejected' });
      throw new DomainError('forge.webhook_unauthorized', 401);
    }
    let payload: unknown;
    try { payload = JSON.parse(raw); } catch { throw new DomainError('validation', 400, { message: 'invalid JSON' }); }
    const event = normalizeForgeEvent(kind, headers, payload);
    if (event.projectPath && repo.forge_project_path && event.projectPath.toLowerCase() !== repo.forge_project_path.toLowerCase()) {
      throw new DomainError('forge.webhook_project_mismatch', 422, { expected: repo.forge_project_path, got: event.projectPath });
    }
    const rec = await db.tx(async (q) => {
      const x = await D.recordWebhookDelivery(q, { repositoryId: repo.id, deliveryId: verdict.deliveryId, authMethod: verdict.method, eventKind: event.kind, event });
      if (!x.duplicate) await D.appendAudit(q, { actorKind: 'system', actorId: 'forge-webhook', action: 'forge.webhook', objectType: 'forge_webhook_delivery', objectId: x.id, companyId: repo.company_id, decision: 'executed', channel: 'system', payload: { forge: kind, method: verdict.method, event } });
      return x;
    });
    metricsFor(db).forgeEvents.inc({ provider: kind, kind: 'webhook', result: rec.duplicate ? 'duplicate' : 'accepted' });
    return c.json({ accepted: !rec.duplicate, duplicate: rec.duplicate, event }, rec.duplicate ? 200 : 202);
  });
}
