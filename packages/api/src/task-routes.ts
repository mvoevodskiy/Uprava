/**
 * Internal company task pipeline.
 * User-facing (people):
 *  GET   /api/v1/companies/:cid/tasks                 ?stage=&status=&assignedAgentId=&openOnly=true
 *  POST  /api/v1/companies/:cid/tasks
 *  GET   /api/v1/companies/:cid/tasks/:tid
 *  PATCH /api/v1/companies/:cid/tasks/:tid
 *  POST  /api/v1/companies/:cid/tasks/:tid/handoff
 *  GET   /api/v1/companies/:cid/tasks/:tid/events
 * Runner-internal (runner bearer, :execCid = runner company id, actor given as actorExecAgentId):
 *  GET   /api/v1/internal/companies/:execCid/team
 *  GET   /api/v1/internal/companies/:execCid/tasks
 *  POST  /api/v1/internal/companies/:execCid/tasks
 *  PATCH /api/v1/internal/companies/:execCid/tasks/:tid
 *  POST  /api/v1/internal/companies/:execCid/tasks/:tid/handoff
 *  POST  /api/v1/internal/companies/:execCid/tasks/:tid/submit-release
 *  POST  /api/v1/internal/runs/:runId/cost
 */
import type { Hono } from 'hono';
import * as D from '@uprava/db';
import { DomainError } from '@uprava/db';
import type { Deps, Env } from './context';
import { audit, body, optStr, str } from './routes';
import { taskView } from './artifact-routes';
import { metaFromPayload, runUsage } from './skill-routes';
import {
  actorTaskKind, iso, loadCompany, num, requireManagerRole, requireRunnerBearer, startAgentRun,
} from './management-common';

const strArr = (v: unknown, f: string): string[] | undefined => {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new DomainError('validation', 422, { field: f });
  return (v as string[]).map((x) => x.trim()).filter(Boolean).slice(0, 100);
};
const optText = (v: unknown, f: string): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new DomainError('validation', 422, { field: f });
  return v;
};

function patchFrom(b: Record<string, unknown>): D.TaskPatch {
  return {
    title: optText(b.title, 'title'), description: optText(b.description, 'description'),
    stage: optStr(b.stage) as D.TaskStage | undefined, status: optStr(b.status) as D.TaskStatus | undefined,
    assignedAgentId: b.assignedAgentId === null ? null : optStr(b.assignedAgentId),
    artifactPaths: strArr(b.artifactPaths, 'artifactPaths'), acceptanceCriteria: optText(b.acceptanceCriteria, 'acceptanceCriteria'),
    reviewNotes: optText(b.reviewNotes, 'reviewNotes'), note: optText(b.note, 'note'),
  };
}

function eventView(e: D.CompanyTaskEventRow & { from_agent_name: string | null; to_agent_name: string | null }) {
  return {
    id: e.id, taskId: e.task_id, actorKind: e.actor_kind, actorId: e.actor_id, eventType: e.event_type,
    fromStage: e.from_stage, toStage: e.to_stage, fromAgentId: e.from_agent_id, toAgentId: e.to_agent_id,
    fromAgentName: e.from_agent_name, toAgentName: e.to_agent_name, note: e.note, runId: e.run_id ?? null, createdAt: iso(e.created_at),
  };
}

async function taskWithNames(deps: Deps, companyId: string, taskId: string) {
  await D.getCompanyTask(deps.db, companyId, taskId);
  const rows = await D.listCompanyTasks(deps.db, companyId);
  return rows.find((t) => t.id === taskId)!;
}

/** Wakes the target agent with the task context. Best-effort: returns run id or an error code. */
export async function wakeAgentForTask(deps: Deps, company: D.CompanyRow, agentId: string | null, task: D.CompanyTaskRow, reason: string, note: string) {
  if (!agentId) return { run: null, error: null };
  const agent = await D.getAgent(deps.db, agentId).catch(() => null);
  if (!agent || agent.status !== 'active') return { run: null, error: agent ? `agent_${agent.status}` : 'agent_not_found' };
  try {
    const run = await startAgentRun(deps, {
      agent, company, trigger: 'task_handoff', actorKind: 'system', actorId: 'uprava',
      prompt: [
        `${reason}`,
        `Внутренняя задача ${task.id}: «${task.title}».`,
        `Этап: ${task.stage}; статус: ${task.status}; передач: ${task.handoff_count}/${D.MAX_TASK_HANDOFFS}.`,
        task.description ? `Описание: ${task.description}` : '',
        task.acceptance_criteria ? `Критерии приёмки: ${task.acceptance_criteria}` : '',
        task.artifact_paths?.length ? `Артефакты: ${task.artifact_paths.join(', ')}` : '',
        note ? `Сообщение от передающего: ${note}` : '',
        task.review_notes ? `Замечания: ${task.review_notes}` : '',
        '',
        'Выполни свою часть работы в общей рабочей области компании (/workspace), обнови задачу (update_internal_task) и передай её следующему участнику внутреннего процесса (handoff_task). Директор (ceo) после успешного внутреннего тестирования отправляет результат на внешнюю приёмку (submit_release_candidate).',
      ].filter((x) => x !== '').join('\n'),
      extra: { taskId: task.id },
    });
    return { run, error: null };
  } catch (e) {
    return { run: null, error: e instanceof DomainError ? e.code : e instanceof Error ? e.message.slice(0, 200) : String(e) };
  }
}

async function companyByExec(deps: Deps, execCid: string): Promise<D.CompanyRow> {
  const co = await D.one<D.CompanyRow>(deps.db, 'SELECT * FROM companies WHERE exec_company_id = $1 ORDER BY created_at LIMIT 1', [execCid]);
  if (!co) throw new DomainError('company.not_found', 404, { execCompanyId: execCid });
  return co;
}

/** Actor of an internal call: the runner agent (exec id) if known, otherwise the runner itself. */
async function internalActor(deps: Deps, companyId: string, b: Record<string, unknown>): Promise<{ actor: D.TaskActor; agent: D.AgentRow | null }> {
  const exec = optStr(b.actorExecAgentId);
  if (exec) {
    const ag = await D.one<D.AgentRow>(deps.db, 'SELECT * FROM agents WHERE exec_agent_id = $1 AND company_id = $2 LIMIT 1', [exec, companyId]);
    if (ag) return { actor: { kind: 'agent', id: ag.id }, agent: ag };
  }
  return { actor: { kind: 'agent', id: exec ? `exec:${exec}` : 'runner' }, agent: null };
}

/** Resolves an agent reference from runner tools: Uprava agent uuid, runner exec agent id, or role key. */
async function resolveCompanyAgentRef(deps: Deps, companyId: string, ref: unknown): Promise<string> {
  const v = str(ref, 'agentId').trim();
  if (D.isUuid(v)) {
    const a = await D.one<{ id: string }>(deps.db, 'SELECT id FROM agents WHERE id = $1 AND company_id = $2', [v, companyId]);
    if (a) return a.id;
  }
  const byExec = await D.one<{ id: string }>(deps.db, 'SELECT id FROM agents WHERE exec_agent_id = $1 AND company_id = $2 LIMIT 1', [v, companyId]);
  if (byExec) return byExec.id;
  const byRole = await D.one<{ id: string }>(deps.db, `SELECT id FROM agents WHERE role_key = $1 AND company_id = $2 AND status <> 'terminated' ORDER BY created_at LIMIT 1`, [v.toLowerCase(), companyId]);
  if (byRole) return byRole.id;
  throw new DomainError('task.assignee_invalid', 422, { agentRef: v });
}

export function registerTaskRoutes(app: Hono<Env>, deps: Deps): void {
  const { db } = deps;

  // ── user-facing ──
  app.get('/api/v1/companies/:cid/tasks', async (c) => {
    const co = await loadCompany(deps, c.get('actor'), c.req.param('cid'));
    const items = await D.listCompanyTasks(db, co.id, {
      stage: c.req.query('stage') || undefined, status: c.req.query('status') || undefined,
      assignedAgentId: D.isUuid(c.req.query('assignedAgentId')) ? c.req.query('assignedAgentId') : undefined,
      openOnly: c.req.query('openOnly') === 'true',
    });
    return c.json({ items: items.map(taskView), stages: D.TASK_STAGES, statuses: D.TASK_STATUSES, maxHandoffs: D.MAX_TASK_HANDOFFS });
  });

  app.post('/api/v1/companies/:cid/tasks', async (c) => {
    const a = c.get('actor');
    const co = await loadCompany(deps, a, c.req.param('cid'));
    requireManagerRole(a);
    const b = await body(c);
    const t = await D.createCompanyTask(db, {
      companyId: co.id, title: str(b.title, 'title'), description: optText(b.description, 'description'),
      stage: optStr(b.stage) as D.TaskStage | undefined, status: optStr(b.status) as D.TaskStatus | undefined,
      initiativeId: optStr(b.initiativeId) ?? null, assignedAgentId: optStr(b.assignedAgentId) ?? null,
      artifactPaths: strArr(b.artifactPaths, 'artifactPaths'), acceptanceCriteria: optText(b.acceptanceCriteria, 'acceptanceCriteria'),
      actor: { kind: actorTaskKind(a), id: a.id },
    });
    let wake: Awaited<ReturnType<typeof wakeAgentForTask>> | null = null;
    if (b.wake === true && t.assigned_agent_id) wake = await wakeAgentForTask(deps, co, t.assigned_agent_id, t, 'Вам назначена внутренняя задача.', '');
    await audit(db, a, 'company_task.create', 'company_task', t.id, { companyId: co.id, payload: { title: t.title, stage: t.stage, assignedAgentId: t.assigned_agent_id, runId: wake?.run?.runId ?? null } });
    return c.json({ task: taskView(await taskWithNames(deps, co.id, t.id)), run: wake?.run ?? null, wakeError: wake?.error ?? null }, 201);
  });

  app.get('/api/v1/companies/:cid/tasks/:tid', async (c) => {
    const co = await loadCompany(deps, c.get('actor'), c.req.param('cid'));
    const t = await taskWithNames(deps, co.id, c.req.param('tid'));
    const events = (await D.listTaskEvents(db, t.id)).map(eventView);
    const taskAudit = await D.listAudit(db, { objectType: 'company_task', objectId: t.id, limit: 100 });
    const runIds = new Set<string>();
    for (const ev of events) { if (ev.runId) runIds.add(ev.runId); }
    for (const row of taskAudit) {
      const rid = (row.payload as { runId?: unknown } | null)?.runId;
      if (typeof rid === 'string' && rid) runIds.add(rid);
    }
    const runAuditRows = await D.listAudit(db, { objectType: 'run', limit: 200 });
    const agents = await D.listAgents(db, co.id);
    const agentNames = new Map(agents.map((ag) => [ag.id, ag.display_name]));
    const linkedRuns: Array<Record<string, unknown>> = [];
    const seenRuns = new Set<string>();
    for (const row of runAuditRows) {
      if (row.action !== 'run.start' || !row.object_id || row.company_id !== co.id || seenRuns.has(row.object_id)) continue;
      const meta = metaFromPayload(row.payload);
      if (meta.taskId !== t.id && !runIds.has(row.object_id)) continue;
      seenRuns.add(row.object_id);
      const h = await deps.exec.run.get(row.object_id as never).catch(() => undefined);
      const evs = h ? await deps.exec.run.events(row.object_id as never).catch(() => []) : [];
      const aid = typeof (row.payload as { agentId?: unknown })?.agentId === 'string' ? String((row.payload as { agentId?: unknown }).agentId) : null;
      linkedRuns.push({
        runId: row.object_id,
        status: h?.status ?? 'unknown',
        agentId: aid,
        agentName: aid ? (agentNames.get(aid) ?? null) : null,
        startedAt: iso(row.occurred_at),
        usage: runUsage(evs),
        trigger: meta.trigger,
      });
    }
    const auditEvents = taskAudit.map((r) => ({
      id: r.id, action: r.action, actorKind: r.actor_kind, actorId: r.actor_id,
      decision: r.decision, payload: r.payload, occurredAt: iso(r.occurred_at),
    }));
    return c.json({ task: taskView(t), events, runs: linkedRuns, auditEvents });
  });

  app.post('/api/v1/companies/:cid/tasks/:tid/comments', async (c) => {
    const a = c.get('actor');
    const co = await loadCompany(deps, a, c.req.param('cid'));
    requireManagerRole(a);
    const t = await D.getCompanyTask(db, co.id, c.req.param('tid'));
    const b = await body(c);
    const note = str(b.note, 'note').trim();
    if (!note) throw new DomainError('validation', 422, { field: 'note' });
    await D.appendTaskEvent(db, {
      taskId: t.id, actor: { kind: actorTaskKind(a), id: a.id }, eventType: 'comment',
      fromStage: t.stage, toStage: t.stage, fromAgentId: t.assigned_agent_id, toAgentId: t.assigned_agent_id, note,
    });
    await audit(db, a, 'company_task.comment', 'company_task', t.id, { companyId: co.id, payload: { note } });
    return c.json({ task: taskView(await taskWithNames(deps, co.id, t.id)), events: (await D.listTaskEvents(db, t.id)).map(eventView) }, 201);
  });

  app.patch('/api/v1/companies/:cid/tasks/:tid', async (c) => {
    const a = c.get('actor');
    const co = await loadCompany(deps, a, c.req.param('cid'));
    requireManagerRole(a);
    const b = await body(c);
    const t = await D.updateCompanyTask(db, co.id, c.req.param('tid'), patchFrom(b), { kind: actorTaskKind(a), id: a.id });
    await audit(db, a, 'company_task.update', 'company_task', t.id, { companyId: co.id, payload: b });
    return c.json({ task: taskView(await taskWithNames(deps, co.id, t.id)) });
  });

  app.post('/api/v1/companies/:cid/tasks/:tid/handoff', async (c) => {
    const a = c.get('actor');
    const co = await loadCompany(deps, a, c.req.param('cid'));
    requireManagerRole(a);
    const b = await body(c);
    const toAgentId = await resolveCompanyAgentRef(deps, co.id, b.toAgentId);
    const t = await D.handoffCompanyTask(db, co.id, c.req.param('tid'), {
      toAgentId, stage: optStr(b.stage) as D.TaskStage | undefined, status: optStr(b.status) as D.TaskStatus | undefined,
      note: optText(b.note, 'note'), artifactPaths: strArr(b.artifactPaths, 'artifactPaths'),
    }, { kind: actorTaskKind(a), id: a.id });
    const wake = b.wake === false ? { run: null, error: null } : await wakeAgentForTask(deps, co, t.assigned_agent_id, t, 'Вам передана внутренняя задача.', optText(b.note, 'note') ?? '');
    await audit(db, a, 'company_task.handoff', 'company_task', t.id, { companyId: co.id, payload: { toAgentId, stage: t.stage, handoffCount: t.handoff_count, runId: wake.run?.runId ?? null } });
    return c.json({ task: taskView(await taskWithNames(deps, co.id, t.id)), run: wake.run, wakeError: wake.error });
  });

  app.get('/api/v1/companies/:cid/tasks/:tid/events', async (c) => {
    const co = await loadCompany(deps, c.get('actor'), c.req.param('cid'));
    const t = await D.getCompanyTask(db, co.id, c.req.param('tid'));
    return c.json({ taskId: t.id, items: (await D.listTaskEvents(db, t.id)).map(eventView) });
  });

  // ── runner-internal ──
  app.get('/api/v1/internal/companies/:execCid/team', async (c) => {
    requireRunnerBearer(deps, c);
    const co = await companyByExec(deps, c.req.param('execCid'));
    const staff = await D.listAgents(db, co.id);
    return c.json({
      company: { id: co.id, name: co.name, goal: (co as { goal?: string | null }).goal ?? null, productUrl: (co as { product_url?: string | null }).product_url ?? null },
      items: staff.map((s) => ({ id: s.id, execAgentId: s.exec_agent_id, displayName: s.display_name, roleKey: s.role_key, status: s.status, description: s.description ?? null })),
    });
  });

  app.get('/api/v1/internal/companies/:execCid/tasks', async (c) => {
    requireRunnerBearer(deps, c);
    const co = await companyByExec(deps, c.req.param('execCid'));
    let assigned = c.req.query('assignedAgentId') || undefined;
    const execAssigned = c.req.query('assignedExecAgentId');
    if (!assigned && execAssigned) {
      assigned = (await D.one<{ id: string }>(db, 'SELECT id FROM agents WHERE exec_agent_id = $1 AND company_id = $2 LIMIT 1', [execAssigned, co.id]))?.id ?? '00000000-0000-0000-0000-000000000000';
    }
    const items = await D.listCompanyTasks(db, co.id, {
      stage: c.req.query('stage') || undefined, status: c.req.query('status') || undefined, assignedAgentId: assigned, openOnly: c.req.query('openOnly') === 'true',
    });
    return c.json({ items: items.map(taskView), maxHandoffs: D.MAX_TASK_HANDOFFS });
  });

  app.post('/api/v1/internal/companies/:execCid/tasks', async (c) => {
    requireRunnerBearer(deps, c);
    const co = await companyByExec(deps, c.req.param('execCid'));
    const b = await body(c);
    const { actor } = await internalActor(deps, co.id, b);
    const assigned = b.assignedAgentId ? await resolveCompanyAgentRef(deps, co.id, b.assignedAgentId) : null;
    const t = await D.createCompanyTask(db, {
      companyId: co.id, title: str(b.title, 'title'), description: optText(b.description, 'description'),
      stage: optStr(b.stage) as D.TaskStage | undefined, assignedAgentId: assigned,
      artifactPaths: strArr(b.artifactPaths, 'artifactPaths'), acceptanceCriteria: optText(b.acceptanceCriteria, 'acceptanceCriteria'), actor,
    });
    await D.appendAudit(db, { actorKind: 'agent', actorId: actor.id, action: 'company_task.create', objectType: 'company_task', objectId: t.id, companyId: co.id, payload: { title: t.title, stage: t.stage, assignedAgentId: assigned, via: 'runner', runId: optStr(b.runId) ?? null } });
    return c.json({ task: taskView(await taskWithNames(deps, co.id, t.id)) }, 201);
  });

  app.patch('/api/v1/internal/companies/:execCid/tasks/:tid', async (c) => {
    requireRunnerBearer(deps, c);
    const co = await companyByExec(deps, c.req.param('execCid'));
    const b = await body(c);
    const { actor } = await internalActor(deps, co.id, b);
    const p = patchFrom(b);
    if (p.assignedAgentId) p.assignedAgentId = await resolveCompanyAgentRef(deps, co.id, p.assignedAgentId);
    const t = await D.updateCompanyTask(db, co.id, c.req.param('tid'), p, actor);
    return c.json({ task: taskView(await taskWithNames(deps, co.id, t.id)) });
  });

  app.post('/api/v1/internal/companies/:execCid/tasks/:tid/handoff', async (c) => {
    requireRunnerBearer(deps, c);
    const co = await companyByExec(deps, c.req.param('execCid'));
    const b = await body(c);
    const { actor } = await internalActor(deps, co.id, b);
    const toAgentId = await resolveCompanyAgentRef(deps, co.id, b.toAgentId);
    const note = optText(b.note, 'note') ?? '';
    const t = await D.handoffCompanyTask(db, co.id, c.req.param('tid'), {
      toAgentId, stage: optStr(b.stage) as D.TaskStage | undefined, status: optStr(b.status) as D.TaskStatus | undefined,
      note, artifactPaths: strArr(b.artifactPaths, 'artifactPaths'),
    }, actor);
    await D.appendAudit(db, { actorKind: 'agent', actorId: actor.id, action: 'company_task.handoff', objectType: 'company_task', objectId: t.id, companyId: co.id, payload: { toAgentId, stage: t.stage, handoffCount: t.handoff_count, via: 'runner', runId: optStr(b.runId) ?? null } });
    // Wake the target employee asynchronously: the calling run must not wait for the colleague's run.
    const wake = b.wake === false ? Promise.resolve({ run: null, error: null }) : wakeAgentForTask(deps, co, t.assigned_agent_id, t, 'Коллега передал вам внутреннюю задачу.', note);
    void wake.then((w) => {
      if (w.error) return D.appendAudit(db, { actorKind: 'system', actorId: 'uprava', action: 'company_task.wakeup_failed', objectType: 'company_task', objectId: t.id, companyId: co.id, decision: 'failed', payload: { toAgentId, error: w.error } });
      return undefined;
    }).catch(() => undefined);
    return c.json({ task: taskView(await taskWithNames(deps, co.id, t.id)), wakeup: b.wake === false ? 'skipped' : 'scheduled', handoffsLeft: Math.max(0, D.MAX_TASK_HANDOFFS - Number(t.handoff_count)) });
  });

  app.post('/api/v1/internal/companies/:execCid/tasks/:tid/submit-release', async (c) => {
    requireRunnerBearer(deps, c);
    const co = await companyByExec(deps, c.req.param('execCid'));
    const b = await body(c);
    const { actor, agent } = await internalActor(deps, co.id, b);
    if (!agent || agent.role_key !== 'ceo') throw new DomainError('task.release_director_only', 403, { roleKey: agent?.role_key ?? null });
    const t = await D.submitReleaseCandidate(db, co.id, c.req.param('tid'), optText(b.note, 'note') ?? '', actor);
    await D.appendAudit(db, { actorKind: 'agent', actorId: actor.id, action: 'company_task.submit_release', objectType: 'company_task', objectId: t.id, companyId: co.id, payload: { stage: t.stage, via: 'runner', runId: optStr(b.runId) ?? null } });
    return c.json({ task: taskView(await taskWithNames(deps, co.id, t.id)) });
  });

  app.post('/api/v1/internal/runs/:runId/cost', async (c) => {
    requireRunnerBearer(deps, c);
    const runId = c.req.param('runId');
    const b = await body(c);
    const inputTokens = Math.max(0, Math.floor(num(b.inputTokens)));
    const cachedTokens = Math.max(0, Math.floor(num(b.cachedTokens)));
    const outputTokens = Math.max(0, Math.floor(num(b.outputTokens)));
    const reasoningTokens = Math.max(0, Math.floor(num(b.reasoningTokens)));
    const runStatusRaw = optStr(b.status);
    const callStatus: D.LlmCallStatus = runStatusRaw === 'failed' || runStatusRaw === 'cancelled' ? 'failed' : runStatusRaw === 'retry' ? 'retry' : 'success';
    const starts = await D.listAudit(db, { objectType: 'run', objectId: runId, limit: 20 });
    const start = starts.find((r) => r.action === 'run.start');
    let companyId = start?.company_id ?? null;
    let agentId: string | null = typeof (start?.payload as { agentId?: unknown })?.agentId === 'string' ? (start!.payload as { agentId: string }).agentId : null;
    const initiativeId = typeof (start?.payload as { initiativeId?: unknown })?.initiativeId === 'string' ? (start!.payload as { initiativeId: string }).initiativeId : null;
    if (!companyId && optStr(b.execCompanyId)) companyId = (await D.one<{ id: string }>(db, 'SELECT id FROM companies WHERE exec_company_id = $1 LIMIT 1', [optStr(b.execCompanyId)] ))?.id ?? null;
    if (!agentId && optStr(b.execAgentId)) {
      const ag = await D.one<{ id: string; company_id: string }>(db, 'SELECT id, company_id FROM agents WHERE exec_agent_id = $1 LIMIT 1', [optStr(b.execAgentId)]);
      if (ag) { agentId = ag.id; companyId ??= ag.company_id; }
    }
    if (!companyId) throw new DomainError('run.not_found', 404, { runId });
    if (agentId && !D.isUuid(agentId)) agentId = null;
    if (inputTokens + outputTokens <= 0) return c.json({ runId, recorded: false, reason: 'no_usage' });
    const taskIdRaw = typeof (start?.payload as { taskId?: unknown })?.taskId === 'string' ? (start!.payload as { taskId: string }).taskId : null;
    const taskId = taskIdRaw && D.isUuid(taskIdRaw) ? taskIdRaw : null;
    const r = await D.insertCostAttribution(db, { companyId, agentId, initiativeId, taskId, runId, model: optStr(b.model) ?? null, inputTokens, cachedTokens, outputTokens, reasoningTokens, status: callStatus });
    return c.json({
      runId, recorded: true, inserted: r.inserted, attributionId: r.row.id, companyId, agentId: r.row.agent_id, initiativeId: r.row.initiative_id,
      rubMinor: num(r.row.rub_minor), currency: 'RUB', inputTokens: num(r.row.input_tokens), outputTokens: num(r.row.output_tokens),
    }, r.inserted ? 201 : 200);
  });
}
