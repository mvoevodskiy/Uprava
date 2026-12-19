/**
 * Shared helpers for company management routes (chats, artifacts, internal tasks):
 * runner HTTP access (workspace files), agent run start / wait, run -> company mapping and RUB cost attribution.
 */
import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import * as D from '@uprava/db';
import { DomainError } from '@uprava/db';
import type { Actor, Deps, Env } from './context';
import { roleOf } from './routes';
import { runOutputText, runSkill, runUsage } from './skill-routes';

export type C = Context<Env>;

/** Same bearer check as POST /api/v1/internal/llm/complete: shared runner token, constant-time compare. */
export function runnerBearerValid(deps: Deps, authHeader: string | undefined): boolean {
  const expected = deps.llm?.runnerToken ?? '';
  const auth = authHeader ?? '';
  const got = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const ea = Buffer.from(expected);
  const ga = Buffer.from(got);
  return !!expected && !!got && ea.length === ga.length && timingSafeEqual(ea, ga);
}

export function requireRunnerBearer(deps: Deps, c: C): void {
  if (!runnerBearerValid(deps, c.req.header('authorization'))) throw new DomainError('auth.unauthenticated', 401);
}

export const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
export const num = (v: unknown) => Number(v ?? 0) || 0;

// ── runner workspace (read-only) ──
export interface WorkspaceTreeEntry { path: string; size: number; mtime: string }

export function runnerConfigured(deps: Deps): boolean {
  return !!deps.runner?.baseUrl;
}

async function runnerGet(deps: Deps, path: string): Promise<{ status: number; json: any }> {
  const cfg = deps.runner;
  if (!cfg?.baseUrl) throw new DomainError('runner.not_configured', 503, {});
  const f = cfg.fetch ?? fetch;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error('timeout')), cfg.timeoutMs ?? 15_000);
  let res: Response;
  try {
    res = await f(`${cfg.baseUrl.replace(/\/+$/, '')}${path}`, {
      headers: { accept: 'application/json', ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}) },
      signal: ac.signal,
    });
  } catch (e) {
    throw new DomainError('runner.unavailable', 502, { message: e instanceof Error ? e.message : String(e) });
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let json: any;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return { status: res.status, json };
}

/** Workspace tree of the company's runner workspace; `available:false` when the company is not linked to the runner or the runner is unreachable. */
export async function runnerWorkspaceTree(deps: Deps, execCompanyId: string | null): Promise<{ available: boolean; items: WorkspaceTreeEntry[]; truncated: boolean; reason?: string }> {
  if (!execCompanyId) return { available: false, items: [], truncated: false, reason: 'company_not_linked' };
  if (!runnerConfigured(deps)) return { available: false, items: [], truncated: false, reason: 'runner_not_configured' };
  try {
    const r = await runnerGet(deps, `/api/companies/${encodeURIComponent(execCompanyId)}/workspace/tree`);
    if (r.status === 404) return { available: false, items: [], truncated: false, reason: 'runner_company_not_found' };
    if (r.status !== 200) return { available: false, items: [], truncated: false, reason: `runner_http_${r.status}` };
    const items = Array.isArray(r.json?.items) ? (r.json.items as WorkspaceTreeEntry[]) : [];
    return { available: true, items, truncated: r.json?.truncated === true };
  } catch (e) {
    return { available: false, items: [], truncated: false, reason: e instanceof DomainError ? e.code : 'runner_unavailable' };
  }
}

export async function runnerWorkspaceFile(deps: Deps, execCompanyId: string | null, path: string): Promise<{ path: string; content: string; size: number; mtime: string }> {
  if (!execCompanyId) throw new DomainError('runner.company_not_linked', 409, {});
  const r = await runnerGet(deps, `/api/companies/${encodeURIComponent(execCompanyId)}/workspace/file?path=${encodeURIComponent(path)}`);
  if (r.status === 200) return r.json;
  if (r.status === 404) throw new DomainError('artifact.not_found', 404, { path, runner: r.json?.error ?? null });
  if (r.status === 400) throw new DomainError('artifact.invalid_path', 400, { path, runner: r.json?.error ?? null });
  if (r.status === 413) throw new DomainError('artifact.too_large', 413, { path });
  if (r.status === 415) throw new DomainError('artifact.not_text', 422, { path });
  throw new DomainError('runner.unavailable', 502, { status: r.status });
}

// ── access helpers ──
export async function loadCompany(deps: Deps, a: Actor, cid: string) {
  if (!D.isUuid(cid)) throw new DomainError('company.not_found', 404, { id: cid });
  const co = await D.getCompany(deps.db, cid);
  if (a.kind === 'observer' && a.readable && !a.readable.includes(co.id)) throw new DomainError('not_found', 404);
  if (a.kind === 'agent' && a.companyId !== co.id) throw new DomainError('not_found', 404);
  return co;
}

export async function loadCompanyAgent(deps: Deps, companyId: string, aid: string) {
  if (!D.isUuid(aid)) throw new DomainError('agent.not_found', 404, { id: aid });
  const ag = await D.getAgent(deps.db, aid);
  if (ag.company_id !== companyId) throw new DomainError('agent.not_found', 404, { id: aid });
  return ag;
}

/** Management writes (chat with employees, reviews, tasks): owner, or director within its company scope. */
export function requireManagerRole(a: Actor): void {
  const role = roleOf(a);
  if (a.kind === 'agent' || (role !== 'owner' && role !== 'director')) throw new DomainError(role === 'auditor' ? 'auth.read_only' : 'auth.role_forbidden', 403);
}

export const actorTaskKind = (a: Actor) => (a.kind === 'owner' ? 'owner' : a.kind === 'agent' ? 'agent' : roleOf(a));

// ── runs ──
export async function ensureExecAgent(deps: Deps, agent: D.AgentRow, company: D.CompanyRow): Promise<string> {
  const companyRef = company.exec_company_id ?? await deps.exec.company.ensure({ idempotencyKey: `company:${company.id}`, slug: company.slug, name: company.name });
  if (!company.exec_company_id) {
    await D.updateCompany(deps.db, company.id, { execCompanyId: companyRef });
    company.exec_company_id = companyRef;
  }
  if (agent.exec_agent_id) return agent.exec_agent_id;
  const skill = await runSkill(deps.db, agent.id);
  const hireSpec = (ref: string) => ({
    idempotencyKey: `hire:${agent.id}`,
    spec: {
      companyRef: ref as never, roleKey: agent.role_key, displayName: agent.display_name, documentVersionId: skill.documentVersionId, documentContentHash: skill.documentContentHash,
      binding: { level: 'holding' as const, provider: 'claude_code' as const, login: { kind: 'cli_subscription' as const } }, isTemporary: agent.is_temporary,
    },
  });
  let execAgentId: string;
  try {
    execAgentId = await deps.exec.agent.hire(hireSpec(companyRef));
  } catch (e) {
    // The stored link may point to a company unknown to the execution runtime; re-link by slug and retry once.
    if ((e as { code?: string }).code !== 'not_found') throw e;
    const fresh = await deps.exec.company.ensure({ idempotencyKey: `company:${company.id}`, slug: company.slug, name: company.name });
    if (fresh === companyRef) throw e;
    await D.updateCompany(deps.db, company.id, { execCompanyId: fresh });
    company.exec_company_id = fresh;
    execAgentId = await deps.exec.agent.hire({ ...hireSpec(fresh), idempotencyKey: `hire:${agent.id}:relink` });
  }
  await D.updateAgent(deps.db, agent.id, { execAgentId });
  agent.exec_agent_id = execAgentId;
  return execAgentId;
}

/** Initiative used for management runs: the company's latest active initiative, else a dedicated internal one. */
export async function managementInitiativeId(deps: Deps, companyId: string): Promise<string> {
  const existing = await D.primaryInitiativeId(deps.db, companyId);
  if (existing) return existing;
  const created = await D.one<{ id: string }>(deps.db, `INSERT INTO initiatives(company_id, type, title) VALUES ($1, 'INTERNAL_CAPABILITY', $2) RETURNING id`, [companyId, 'Управление компанией']);
  return created!.id;
}

export interface StartedRun { runId: string; status: string }

/** Starts a runner run for an agent with workspace tools enabled and records run.start in the audit log. */
export async function startAgentRun(deps: Deps, p: {
  agent: D.AgentRow; company: D.CompanyRow; prompt: string; trigger: string; actorKind: 'owner' | 'observer' | 'agent' | 'system'; actorId: string;
  extra?: Record<string, unknown>; wallClockSeconds?: number;
}): Promise<StartedRun> {
  if (p.agent.status !== 'active') throw new DomainError('agent.not_active', 409, { id: p.agent.id, status: p.agent.status });
  if ((p.company as { status?: string }).status === 'paused' || p.company.archived_at) throw new DomainError('company.not_active', 409, { id: p.company.id });
  const execAgentId = await ensureExecAgent(deps, p.agent, p.company);
  const initiativeId = await managementInitiativeId(deps, p.company.id);
  const skill = await runSkill(deps.db, p.agent.id);
  const spec = {
    companyRef: p.company.exec_company_id as never, roleKey: p.agent.role_key, displayName: p.agent.display_name,
    documentVersionId: skill.documentVersionId, documentContentHash: skill.documentContentHash,
    binding: { level: 'holding' as const, provider: 'claude_code' as const, login: { kind: 'cli_subscription' as const } }, isTemporary: p.agent.is_temporary,
  };
  const handle = await deps.exec.run.start({
    idempotencyKey: `${p.trigger}:${p.agent.id}:${randomUUID()}`, agent: { ...spec, execAgentId: execAgentId as never }, initiativeId, prompt: p.prompt,
    ...skill.request,
    toolPolicy: { allowedTools: [], deniedTools: ['payment.create_invoice', 'coding.merge.execute'], network: 'model_only', maxReviewRounds: await D.getSetting<number>(deps.db, 'review.rounds'), databaseAccess: false },
    wallClockLimitSeconds: p.wallClockSeconds ?? await D.getSetting<number>(deps.db, 'run.wallclock'),
  });
  await D.appendAudit(deps.db, {
    actorKind: p.actorKind, actorId: p.actorId, action: 'run.start', objectType: 'run', objectId: String(handle.runId), companyId: p.company.id,
    payload: { agentId: p.agent.id, initiativeId, deduplicated: handle.deduplicated, trigger: p.trigger, prompt: p.prompt, ...(p.extra ?? {}), ...skill.audit },
  });
  return { runId: String(handle.runId), status: handle.status };
}

export interface RunOutcome { status: string; done: boolean; text: string | null; failure: string | null; usage: { inputTokens: number; outputTokens: number; usdMicros: number }; model: string | null }

export async function readRunOutcome(deps: Deps, runId: string): Promise<RunOutcome> {
  const h = await deps.exec.run.get(runId as never);
  const events = await deps.exec.run.events(runId as never);
  const done = h.status !== 'queued' && h.status !== 'running';
  const failed = [...events].reverse().find((e) => e.type === 'RunFailed') as { reason?: string } | undefined;
  const model = ([...events].reverse().find((e) => e.type === 'CostEvent' && typeof (e as { model?: unknown }).model === 'string') as { model?: string } | undefined)?.model ?? null;
  const u = runUsage(events);
  const text = h.status === 'finished' ? runOutputText(events) : null;
  return {
    status: h.status, done, text, model,
    failure: h.status === 'failed' ? (failed?.reason ?? 'run failed') : h.status === 'cancelled' ? 'run cancelled' : null,
    usage: { inputTokens: u.inputTokens, outputTokens: u.outputTokens, usdMicros: u.usdMicros },
  };
}

/** Polls the run until it is terminal or the timeout elapses. */
export async function waitForRun(deps: Deps, runId: string, timeoutMs: number, pollMs = 1000): Promise<RunOutcome> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const o = await readRunOutcome(deps, runId);
    if (o.done || Date.now() >= deadline) return o;
    await new Promise((r) => setTimeout(r, Math.min(pollMs, Math.max(50, deadline - Date.now()))));
  }
}

/** Stores the run's token usage as a RUB cost attribution (idempotent per run). */
export async function attributeRunCost(deps: Deps, p: { runId: string; companyId: string; agentId: string | null; initiativeId?: string | null; model?: string | null; inputTokens: number; outputTokens: number }) {
  if (p.inputTokens + p.outputTokens <= 0) return null;
  return D.insertCostAttribution(deps.db, {
    companyId: p.companyId, agentId: p.agentId, initiativeId: p.initiativeId ?? null, runId: p.runId, model: p.model ?? null,
    inputTokens: p.inputTokens, outputTokens: p.outputTokens,
  });
}
