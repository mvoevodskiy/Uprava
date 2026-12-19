/**
 * Compiled skills of agent employees: role documents, compiled versions, approval and deployment to agents.
 *  GET  /api/v1/skills                                  list documents with versions, current text and bound agents
 *  POST /api/v1/skills                                  create a document + first compiled version (owner / director)
 *  POST /api/v1/skills/:documentId/versions             new compiled version (owner / director)
 *  POST /api/v1/skills/versions/:versionId/approve      accept a version (owner / director)
 *  POST /api/v1/agents/:agentId/skill                   deploy an accepted version to an agent (owner / director)
 * Mutations by accountant / auditor are rejected by the RBAC middleware (403).
 */
import type { Hono } from 'hono';
import * as D from '@uprava/db';
import { DomainError, type Queryable } from '@uprava/db';
import type { Actor, Deps, Env } from './context';
import { audit, body, canManage, canRead, optStr, requireCompanyScope, roleOf, str } from './routes';

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

export function versionView(v: D.RoleDocumentVersionRow) {
  return {
    id: v.id, documentId: v.document_id, version: Number(v.version), content: v.content, contentHash: v.content_hash,
    changelog: v.changelog ?? null, status: v.status, authorKind: v.author_kind, authorId: v.author_id,
    reviewerId: v.reviewer_id, decidedAt: iso(v.decided_at), createdAt: iso(v.created_at),
    targetCompanies: v.target_companies, targetRoles: v.target_roles,
  };
}

export function activeSkillView(s: D.AgentActiveSkill | null) {
  if (!s) return null;
  return {
    versionId: s.versionId, documentId: s.documentId, version: s.version, title: s.title, roleKey: s.roleKey,
    contentHash: s.contentHash, deployedAt: iso(s.deployedAt),
  };
}

function requireManager(a: Actor): void {
  if (!canManage(a)) throw new DomainError(roleOf(a) === 'auditor' ? 'auth.read_only' : 'auth.role_forbidden', 403);
}

const authorKind = (a: Actor) => (a.kind === 'owner' ? 'owner' : a.kind === 'agent' ? 'agent' : 'observer');

function visibleToActor(a: Actor, companyId: string | null, targets: string[]): boolean {
  if (a.kind === 'owner' || !a.readable) return true;
  if (companyId) return a.readable.includes(companyId);
  // Holding-wide skills apply to every company of the holding.
  return true;
}

export function registerSkillRoutes(app: Hono<Env>, deps: Deps): void {
  const { db } = deps;

  app.get('/api/v1/skills', async (c) => {
    const a = c.get('actor');
    const companyId = c.req.query('companyId') || undefined;
    const role = c.req.query('role') || undefined;
    if (companyId && !/^[0-9a-f-]{36}$/i.test(companyId)) throw new DomainError('validation', 422, { field: 'companyId' });
    if (companyId) canRead(a, companyId);
    await D.ensureSkillLibrary(db).catch(() => []);
    const docs = await D.listRoleDocuments(db, { companyId, role });
    const items = [];
    for (const d of docs) {
      const versions = await D.listRoleDocumentVersions(db, d.id);
      if (!visibleToActor(a, d.company_id, versions[0]?.target_companies ?? [])) continue;
      const bound = await D.listAgentsBySkillVersions(db, versions.map((v) => v.id));
      const accepted = versions.find((v) => v.status === 'accepted');
      const current = versions[0];
      items.push({
        id: d.id, role: d.role_key, title: d.title, companyId: d.company_id, createdAt: iso(d.created_at),
        currentVersion: current ? versionView(current) : null,
        acceptedVersion: accepted ? versionView(accepted) : null,
        content: current?.content ?? '',
        versions: versions.map((v) => ({
          ...versionView(v),
          agents: bound.filter((b) => b.active_skill_version_id === v.id).map((b) => ({ id: b.id, displayName: b.display_name, companyId: b.company_id, roleKey: b.role_key, deployedAt: iso(b.active_skill_deployed_at) })),
        })),
        agents: bound.map((b) => ({ id: b.id, displayName: b.display_name, companyId: b.company_id, roleKey: b.role_key, versionId: b.active_skill_version_id, deployedAt: iso(b.active_skill_deployed_at) })),
      });
    }
    return c.json({ items, canManage: canManage(a) });
  });

  app.post('/api/v1/skills', async (c) => {
    const a = c.get('actor'); requireManager(a);
    const b = await body(c);
    const companyId = optStr(b.companyId) ?? null;
    requireCompanyScope(a, companyId);
    const r = await D.createRoleDocument(db, {
      companyId, role: str(b.role, 'role'), title: str(b.title, 'title'), content: str(b.content, 'content'),
      authorKind: authorKind(a), authorId: a.id,
    });
    await audit(db, a, 'skill.create', 'role_document', r.document.id, { companyId, payload: { role: r.document.role_key, versionId: r.version.id, version: r.version.version, contentHash: r.version.content_hash } });
    return c.json({ document: { id: r.document.id, role: r.document.role_key, title: r.document.title, companyId: r.document.company_id }, version: versionView(r.version) }, 201);
  });

  app.post('/api/v1/skills/:documentId/versions', async (c) => {
    const a = c.get('actor'); requireManager(a);
    const b = await body(c);
    const doc = await D.getRoleDocument(db, c.req.param('documentId'));
    requireCompanyScope(a, doc.company_id);
    const v = await D.createRoleDocumentVersion(db, doc.id, { content: str(b.content, 'content'), changelog: optStr(b.changelog) ?? null, authorKind: authorKind(a), authorId: a.id });
    await audit(db, a, 'skill.version.create', 'role_document_version', v.id, { companyId: doc.company_id, payload: { documentId: doc.id, version: v.version, contentHash: v.content_hash, changelog: v.changelog } });
    return c.json({ version: versionView(v) }, 201);
  });

  app.post('/api/v1/skills/versions/:versionId/approve', async (c) => {
    const a = c.get('actor'); requireManager(a);
    const before = await D.getRoleDocumentVersion(db, c.req.param('versionId'));
    requireCompanyScope(a, before.doc_company_id);
    if (roleOf(a) !== 'owner' && before.author_id === a.id) {
      throw new DomainError('skill.self_approve_forbidden', 403, { versionId: before.id, authorId: before.author_id });
    }
    const v = await D.approveRoleDocumentVersion(db, before.id, { id: a.id });
    if (before.status !== 'accepted') {
      await audit(db, a, 'skill.version.approve', 'role_document_version', v.id, { companyId: before.doc_company_id, payload: { documentId: v.document_id, version: v.version, contentHash: v.content_hash, approvedBy: a.id, authorId: v.author_id, selfApproved: v.author_id === a.id } });
    }
    return c.json({ version: versionView(v) });
  });

  /** Assigns and deploys an accepted compiled skill version to an agent: runner sync with the full text, DB binding, audit. */
  app.post('/api/v1/agents/:agentId/skill', async (c) => {
    const a = c.get('actor'); requireManager(a);
    const b = await body(c);
    const versionId = str(b.versionId, 'versionId');
    const agent = await D.getAgent(db, c.req.param('agentId'));
    requireCompanyScope(a, agent.company_id);
    if (agent.status === 'terminated') throw new DomainError('agent.terminated', 409, { id: agent.id });
    const v = await D.getRoleDocumentVersion(db, versionId);
    if (v.status !== 'accepted') throw new DomainError('skill.version_not_accepted', 409, { status: v.status });
    if (!v.target_companies.includes(agent.company_id)) throw new DomainError('skill.company_mismatch', 422, { agentCompanyId: agent.company_id });

    let execAgentId = agent.exec_agent_id;
    if (!execAgentId) {
      const company = await D.getCompany(db, agent.company_id);
      const companyRef = company.exec_company_id ?? await deps.exec.company.ensure({ idempotencyKey: 'company:' + company.id, slug: company.slug, name: company.name });
      if (!company.exec_company_id) await D.updateCompany(db, company.id, { execCompanyId: companyRef });
      execAgentId = await deps.exec.agent.hire({
        idempotencyKey: 'hire:' + agent.id,
        spec: {
          companyRef: companyRef as never, roleKey: agent.role_key, displayName: agent.display_name, documentVersionId: v.id, documentContentHash: v.content_hash,
          binding: { level: 'holding', provider: 'claude_code', login: { kind: 'cli_subscription' } }, isTemporary: agent.is_temporary,
        },
      });
      await D.updateAgent(db, agent.id, { execAgentId });
    }
    let deployed = true; let deployError: string | null = null;
    try {
      await deps.exec.skill.deploy({
        idempotencyKey: 'skill:' + agent.id + ':' + v.id + ':' + Date.now(), agentId: execAgentId as never,
        documentVersionId: v.id, contentHash: v.content_hash, content: v.content, title: v.title, version: Number(v.version),
      });
    } catch (e) {
      deployed = false;
      deployError = e instanceof Error ? e.message.slice(0, 300) : String(e);
    }
    if (!deployed) {
      await audit(db, a, 'skill.deploy.failed', 'agent', agent.id, { companyId: agent.company_id, decision: 'failed', payload: { versionId: v.id, error: deployError } });
      throw new DomainError('skill.deploy_failed', 502, { error: deployError });
    }
    const active = await D.setAgentSkillVersion(db, agent.id, v.id);
    await audit(db, a, 'skill.deploy', 'agent', agent.id, { companyId: agent.company_id, payload: { versionId: v.id, documentId: v.document_id, version: v.version, contentHash: v.content_hash, title: v.title, execAgentId } });
    return c.json({ agentId: agent.id, deployed: true, skill: activeSkillView(active) });
  });

  app.get('/api/v1/agents/:agentId/skill', async (c) => {
    const agent = await D.getAgent(db, c.req.param('agentId'));
    canRead(c.get('actor'), agent.company_id);
    const s = await D.getAgentActiveSkill(db, agent.id);
    return c.json({ agentId: agent.id, skill: s ? { ...activeSkillView(s), content: s.content } : null });
  });
}


/** Active compiled skill of an agent, shaped for exec.startRun; falls back to 'unassigned' when none is deployed. */
export async function runSkill(db: Queryable, agentId: string) {
  const s = await D.getAgentActiveSkill(db, agentId);
  if (!s) return { documentVersionId: 'unassigned', documentContentHash: '0'.repeat(64), request: {}, audit: { documentVersionId: 'unassigned', skillTitle: null, skillVersion: null } };
  return {
    documentVersionId: s.versionId, documentContentHash: s.contentHash,
    request: { compiledSkill: s.content, skillTitle: s.title, skillVersion: s.version },
    audit: { documentVersionId: s.versionId, skillTitle: s.title, skillVersion: s.version },
  };
}

/** Prompt and compiled skill recorded in the run.start audit record. */
const TASK_ID_IN_PROMPT = /Внутренняя задача\s+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

export function metaFromPayload(payload: unknown) {
  const p = (payload ?? {}) as { prompt?: unknown; documentVersionId?: unknown; skillTitle?: unknown; skillVersion?: unknown; taskId?: unknown; initiativeId?: unknown; trigger?: unknown };
  const prompt = typeof p.prompt === 'string' ? p.prompt : null;
  const taskFromPrompt = prompt ? TASK_ID_IN_PROMPT.exec(prompt)?.[1] ?? null : null;
  return {
    prompt,
    documentVersionId: typeof p.documentVersionId === 'string' ? p.documentVersionId : null,
    skillTitle: typeof p.skillTitle === 'string' ? p.skillTitle : null,
    skillVersion: typeof p.skillVersion === 'number' ? p.skillVersion : null,
    taskId: typeof p.taskId === 'string' && D.isUuid(p.taskId) ? p.taskId : taskFromPrompt,
    initiativeId: typeof p.initiativeId === 'string' ? p.initiativeId : null,
    trigger: typeof p.trigger === 'string' ? p.trigger : null,
  };
}

export async function runMeta(db: Queryable, runId: string) {
  const rows = await D.listAudit(db, { objectType: 'run', objectId: runId, limit: 20 });
  const start = rows.find((r) => r.action === 'run.start');
  const p = (start?.payload ?? {}) as { agentId?: unknown };
  return {
    ...metaFromPayload(start?.payload),
    agentId: typeof p.agentId === 'string' ? p.agentId : null,
    companyId: start?.company_id ?? null,
    startedAt: start?.occurred_at ? new Date(start.occurred_at).toISOString() : null,
  };
}

export interface RunStepView {
  index: number;
  kind: 'llm_step' | 'tool_call' | 'cost' | 'error' | 'recovery' | 'status';
  title: string;
  tool?: string;
  phase?: string;
  argsPreview?: string | null;
  resultPreview?: string | null;
  error?: string | null;
  tokensIn?: number;
  tokensOut?: number;
  model?: string | null;
  at?: string | null;
}

const preview = (v: unknown, max = 500): string | null => {
  if (v === undefined || v === null) return null;
  const s = typeof v === 'string' ? v : (() => { try { return JSON.stringify(v); } catch { return String(v); } })();
  return s.length > max ? s.slice(0, max) + '…' : s;
};

/** Parses raw execution events into structured steps, timing, model, and logs for the Run Detail Card. */
export function runTrace(events: ReadonlyArray<Record<string, unknown>>, fallbackStartedAt?: string | null) {
  let firstAt: string | null = fallbackStartedAt ?? null;
  let finishedAt: string | null = null;
  let model: string | null = null;
  const steps: RunStepView[] = [];
  const logs: Array<{ index: number; type: string; at: string | null; message: string | null; detail: string | null }> = [];

  events.forEach((raw, idx) => {
    const type = String(raw.type ?? raw.eventType ?? 'event');
    const at = typeof raw.at === 'string' ? raw.at : typeof raw.createdAt === 'string' ? raw.createdAt : null;
    if (at && !firstAt) firstAt = at;
    if (at && ['RunFinished', 'RunFailed', 'RunCancelled', 'succeeded', 'failed', 'cancelled'].includes(type)) {
      finishedAt = at;
    }
    if (!model && typeof raw.model === 'string' && raw.model.trim()) model = raw.model.trim();
    const payload = (raw.payload && typeof raw.payload === 'object' ? raw.payload : raw) as Record<string, unknown>;
    if (!model && typeof payload.model === 'string' && payload.model.trim()) model = payload.model.trim();

    if (type === 'ToolCall' || type === 'tool_call') {
      const tool = String(raw.tool ?? payload.tool ?? 'tool');
      const phase = typeof raw.phase === 'string' ? raw.phase : typeof payload.phase === 'string' ? payload.phase : 'call';
      steps.push({
        index: steps.length + 1,
        kind: 'tool_call',
        title: `${tool} (${phase})`,
        tool,
        phase,
        argsPreview: preview(raw.args ?? payload.args ?? raw.input ?? payload.input),
        resultPreview: preview(raw.result ?? payload.result ?? raw.output ?? payload.output ?? raw.summary),
        error: preview(raw.error ?? payload.error),
        at,
      });
    } else if (type === 'CostEvent' || type === 'cost') {
      steps.push({
        index: steps.length + 1,
        kind: 'cost',
        title: `LLM step${typeof payload.model === 'string' ? ` · ${payload.model}` : ''}`,
        tokensIn: Number(raw.tokensIn ?? payload.tokensIn ?? 0),
        tokensOut: Number(raw.tokensOut ?? payload.tokensOut ?? 0),
        model: typeof payload.model === 'string' ? payload.model : null,
        at,
      });
    } else if (type === 'RunFailed' || type === 'failed' || type === 'error') {
      steps.push({
        index: steps.length + 1,
        kind: 'error',
        title: type,
        error: preview(raw.reason ?? raw.message ?? payload.reason ?? payload.error),
        at,
      });
    } else if (type === 'recovery_scheduled' || type === 'shutdown_interrupted' || type === 'recovery_abandoned') {
      steps.push({
        index: steps.length + 1,
        kind: 'recovery',
        title: type,
        resultPreview: preview(raw.message ?? payload.previousSummary ?? payload.reason),
        at,
      });
    } else if (type === 'RunStarted' || type === 'RunFinished' || type === 'RunCancelled' || type === 'started' || type === 'succeeded' || type === 'cancelled') {
      steps.push({
        index: steps.length + 1,
        kind: 'status',
        title: type,
        resultPreview: preview(raw.summary ?? raw.message ?? payload.summary),
        at,
      });
    }

    logs.push({
      index: idx + 1,
      type,
      at,
      message: preview(raw.message ?? raw.summary ?? raw.chunk ?? raw.reason ?? raw.tool ?? null, 300),
      detail: preview(raw, 800),
    });
  });

  if (!finishedAt && events.length > 0) {
    const last = events[events.length - 1]!;
    const lastType = String(last.type ?? last.eventType ?? '');
    if (['RunFinished', 'RunFailed', 'RunCancelled', 'succeeded', 'failed', 'cancelled'].includes(lastType)) {
      finishedAt = typeof last.at === 'string' ? last.at : typeof last.createdAt === 'string' ? last.createdAt : null;
    }
  }
  const durationMs = firstAt && finishedAt ? Math.max(0, new Date(finishedAt).getTime() - new Date(firstAt).getTime()) : null;
  return { startedAt: firstAt, finishedAt, durationMs, model, steps, logs };
}

/** Summed token & cost usage across all CostEvent entries of a run. */
export function runUsage(events: ReadonlyArray<{ type: string; tokensIn?: number; tokensOut?: number; usdMicros?: number }>) {
  let inputTokens = 0;
  let outputTokens = 0;
  let usdMicros = 0;
  for (const e of events) {
    if (e.type !== 'CostEvent') continue;
    inputTokens += Number(e.tokensIn ?? 0);
    outputTokens += Number(e.tokensOut ?? 0);
    usdMicros += Number(e.usdMicros ?? 0);
  }
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    usdMicros,
    costCents: usdMicros > 0 ? Math.max(1, Math.ceil(usdMicros / 10_000)) : 0,
  };
}

/** Full readable agent answer: transcript chunks joined, otherwise the final summary. */
export function runOutputText(events: ReadonlyArray<{ type: string; chunk?: string; summary?: string }>): string | null {
  const chunks = events.filter((e) => e.type === 'Transcript' && typeof e.chunk === 'string').map((e) => e.chunk!);
  if (chunks.length) return chunks.join('');
  const fin = [...events].reverse().find((e) => e.type === 'RunFinished' && typeof e.summary === 'string');
  return fin?.summary ?? null;
}
