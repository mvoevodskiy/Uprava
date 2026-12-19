/**
 * Autonomous cycle (ROADMAP 3.3): HeartbeatScheduler wakes active agents on their configured interval.
 *
 * Guarantees:
 *  - only agents with status 'active' and heartbeat_enabled are woken by the schedule;
 *  - overlap protection: if the agent already has a queued/running run (manual or heartbeat), the tick is skipped
 *    and next_heartbeat_at moves one interval forward (no parallel runs, no audit spam: one skip record per due slot);
 *  - Kill Switch / pause: paused and terminated agents are never started (manual trigger answers 409);
 *  - runtime refusals (budget_exceeded, unavailable, ...) are recorded in the audit log and never break the loop.
 */
import { randomUUID } from 'node:crypto';
import * as D from '@uprava/db';
import { DomainError } from '@uprava/db';
import type { Deps } from './context';
import { runSkill } from './skill-routes';
import { logEvent } from './metrics';

export const HEARTBEAT_MIN_INTERVAL_S = 15;
export const HEARTBEAT_MAX_INTERVAL_S = 7 * 24 * 3600;
export const HEARTBEAT_INITIATIVE_TITLE = 'Heartbeat';
export const DEFAULT_HEARTBEAT_PROMPT =
  'Heartbeat: review your open tasks and company goals, continue the highest-priority work within your authority, and report the result briefly.';

export interface HeartbeatAgentRow extends D.AgentRow {
  heartbeat_enabled: boolean;
  heartbeat_interval_seconds: number;
  heartbeat_prompt: string | null;
  heartbeat_timezone?: string | null;
  last_heartbeat_at: Date | null;
  next_heartbeat_at: Date | null;
  heartbeat_last_run_id: string | null;
  heartbeat_last_result: string | null;
}

export type HeartbeatOutcome =
  | { agentId: string; result: 'started'; runId: string; status: string }
  | { agentId: string; result: 'skipped'; reason: 'overlap' | 'agent_not_active'; activeRunId?: string }
  | { agentId: string; result: 'failed'; reason: string; budgetExceeded: boolean };

export interface HeartbeatPatch {
  heartbeatEnabled?: boolean;
  heartbeatIntervalSeconds?: number;
  heartbeatPrompt?: string | null;
  heartbeatTimezone?: string | null;
}

export interface HeartbeatActor { kind: 'owner' | 'system'; id: string }

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

/** Public heartbeat view returned by the agents API. */
export function heartbeatView(a: HeartbeatAgentRow) {
  return {
    heartbeatEnabled: a.heartbeat_enabled === true,
    heartbeatIntervalSeconds: Number(a.heartbeat_interval_seconds ?? 3600),
    heartbeatPrompt: a.heartbeat_prompt ?? null,
    heartbeatTimezone: a.heartbeat_timezone ?? null,
    lastHeartbeatAt: iso(a.last_heartbeat_at),
    nextHeartbeatAt: iso(a.next_heartbeat_at),
    heartbeatLastRunId: a.heartbeat_last_run_id ?? null,
    heartbeatLastResult: a.heartbeat_last_result ?? null,
  };
}

export function parseHeartbeatPatch(b: Record<string, unknown>): HeartbeatPatch {
  const p: HeartbeatPatch = {};
  if (b.heartbeatEnabled !== undefined) {
    if (typeof b.heartbeatEnabled !== 'boolean') throw new DomainError('validation', 422, { field: 'heartbeatEnabled' });
    p.heartbeatEnabled = b.heartbeatEnabled;
  }
  if (b.heartbeatIntervalSeconds !== undefined) {
    const v = b.heartbeatIntervalSeconds;
    if (!Number.isSafeInteger(v) || (v as number) < HEARTBEAT_MIN_INTERVAL_S || (v as number) > HEARTBEAT_MAX_INTERVAL_S) {
      throw new DomainError('validation', 422, { field: 'heartbeatIntervalSeconds', min: HEARTBEAT_MIN_INTERVAL_S, max: HEARTBEAT_MAX_INTERVAL_S });
    }
    p.heartbeatIntervalSeconds = v as number;
  }
  if (b.heartbeatPrompt !== undefined) {
    if (b.heartbeatPrompt !== null && (typeof b.heartbeatPrompt !== 'string' || b.heartbeatPrompt.length > 4000)) {
      throw new DomainError('validation', 422, { field: 'heartbeatPrompt' });
    }
    p.heartbeatPrompt = typeof b.heartbeatPrompt === 'string' && b.heartbeatPrompt.trim() ? b.heartbeatPrompt.trim() : null;
  }
  if (b.heartbeatTimezone !== undefined) {
    if (b.heartbeatTimezone !== null && (typeof b.heartbeatTimezone !== 'string' || b.heartbeatTimezone.length > 64)) {
      throw new DomainError('validation', 422, { field: 'heartbeatTimezone' });
    }
    p.heartbeatTimezone = typeof b.heartbeatTimezone === 'string' && b.heartbeatTimezone.trim() ? b.heartbeatTimezone.trim() : null;
  }
  return p;
}

export const hasHeartbeatPatch = (p: HeartbeatPatch) => Object.keys(p).length > 0;

export async function getHeartbeatAgent(q: D.Queryable, id: string): Promise<HeartbeatAgentRow> {
  await D.getAgent(q, id); // 404 on unknown / malformed id
  return (await D.one<HeartbeatAgentRow>(q, 'SELECT * FROM agents WHERE id = $1', [id]))!;
}

/**
 * Updates heartbeat settings. Enabling (or changing the interval while enabled) schedules the next tick
 * one interval from now, so a freshly enabled agent does not fire instantly.
 */
export async function updateHeartbeat(q: D.Queryable, id: string, p: HeartbeatPatch, now: Date): Promise<HeartbeatAgentRow> {
  const cur = await getHeartbeatAgent(q, id);
  if (cur.status === 'terminated' && p.heartbeatEnabled) throw new DomainError('agent.terminated', 409, { id });
  const enabled = p.heartbeatEnabled ?? cur.heartbeat_enabled;
  const interval = p.heartbeatIntervalSeconds ?? cur.heartbeat_interval_seconds;
  const prompt = p.heartbeatPrompt === undefined ? cur.heartbeat_prompt : p.heartbeatPrompt;
  const tz = p.heartbeatTimezone === undefined ? (cur.heartbeat_timezone ?? null) : p.heartbeatTimezone;
  const reschedule = enabled && (!cur.heartbeat_enabled || interval !== cur.heartbeat_interval_seconds || !cur.next_heartbeat_at);
  const next = !enabled ? null : reschedule ? new Date(now.getTime() + interval * 1000) : cur.next_heartbeat_at;
  return (await D.one<HeartbeatAgentRow>(q, `UPDATE agents SET heartbeat_enabled = $2, heartbeat_interval_seconds = $3, heartbeat_prompt = $4,
      next_heartbeat_at = $5, heartbeat_timezone = $6 WHERE id = $1 RETURNING *`, [id, enabled, interval, prompt, next, tz]))!;
}

export class HeartbeatScheduler {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running: Promise<HeartbeatOutcome[]> | undefined;

  constructor(private readonly deps: Deps, private readonly now: () => Date = () => new Date()) {}

  /** Starts the periodic loop. */
  start(intervalMs: number): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((e) => logEvent('error', 'heartbeat_tick_failed', { error: e instanceof Error ? e.message.slice(0, 300) : String(e) }));
    }, Math.max(1000, intervalMs));
    this.timer.unref();
    logEvent('info', 'heartbeat_scheduler_started', { intervalMs });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  get active(): boolean { return !!this.timer; }

  /** One scheduler pass. Concurrent calls share the in-flight pass. Never throws for per-agent failures. */
  tick(): Promise<HeartbeatOutcome[]> {
    if (this.running) return this.running;
    this.running = this.runTick().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async runTick(): Promise<HeartbeatOutcome[]> {
    const { db } = this.deps;
    const at = this.now();
    // Terminated agents are disabled for good; paused ones keep their schedule but are not selected.
    await db.query(`UPDATE agents SET heartbeat_enabled = false, next_heartbeat_at = NULL WHERE status = 'terminated' AND heartbeat_enabled`);
    const due = await db.query<HeartbeatAgentRow>(`SELECT * FROM agents
      WHERE heartbeat_enabled AND status = 'active' AND next_heartbeat_at IS NOT NULL AND next_heartbeat_at <= $1
      ORDER BY next_heartbeat_at LIMIT 50`, [at]);
    const out: HeartbeatOutcome[] = [];
    for (const a of due) {
      try {
        out.push(await this.fire(a, 'schedule', { kind: 'system', id: 'heartbeat-scheduler' }));
      } catch (e) {
        const reason = e instanceof Error ? e.message.slice(0, 300) : String(e);
        logEvent('warn', 'heartbeat_agent_failed', { agentId: a.id, error: reason });
        // move the slot forward so a persistently failing agent does not retry on every tick
        await db.query('UPDATE agents SET next_heartbeat_at = $2 WHERE id = $1',
          [a.id, new Date(at.getTime() + Math.max(HEARTBEAT_MIN_INTERVAL_S, Number(a.heartbeat_interval_seconds) || 3600) * 1000)]).catch(() => undefined);
        out.push({ agentId: a.id, result: 'failed', reason, budgetExceeded: false });
      }
    }
    return out;
  }

  /** Manual owner trigger: same guards as the schedule, ignores heartbeat_enabled and the due time. */
  async triggerManually(agentId: string, actor: HeartbeatActor): Promise<HeartbeatOutcome> {
    const a = await getHeartbeatAgent(this.deps.db, agentId);
    if (a.status !== 'active') throw new DomainError('agent.not_active', 409, { id: agentId, status: a.status });
    return this.fire(a, 'manual', actor);
  }

  private async fire(agent: HeartbeatAgentRow, trigger: 'schedule' | 'manual', actor: HeartbeatActor): Promise<HeartbeatOutcome> {
    const { db, exec } = this.deps;
    const at = this.now();
    const interval = Math.max(HEARTBEAT_MIN_INTERVAL_S, Number(agent.heartbeat_interval_seconds) || 3600);
    const nextAt = new Date(at.getTime() + interval * 1000);
    const auditBase = { actorKind: actor.kind, actorId: actor.id, objectType: 'agent', objectId: agent.id, companyId: agent.company_id } as const;

    // Re-read status right before starting (Kill Switch may have landed between selection and now).
    const fresh = await getHeartbeatAgent(db, agent.id);
    if (fresh.status !== 'active') {
      if (trigger === 'schedule') await db.query('UPDATE agents SET next_heartbeat_at = $2 WHERE id = $1', [agent.id, nextAt]);
      return { agentId: agent.id, result: 'skipped', reason: 'agent_not_active' };
    }

    // Overlap protection: any queued/running run of this agent.
    const activeRunId = await this.findActiveRun(agent.id);
    if (activeRunId) {
      await db.query(`UPDATE agents SET next_heartbeat_at = CASE WHEN $3 THEN $2::timestamptz ELSE next_heartbeat_at END,
          heartbeat_last_result = 'skipped_overlap' WHERE id = $1`, [agent.id, nextAt, trigger === 'schedule']);
      if (trigger === 'schedule') {
        await D.appendAudit(db, { ...auditBase, action: 'agent.heartbeat.skipped', decision: 'deny',
          payload: { trigger: 'heartbeat', reason: 'overlap', activeRunId } });
      }
      return { agentId: agent.id, result: 'skipped', reason: 'overlap', activeRunId };
    }

    try {
      const company = await D.getCompany(db, agent.company_id);
      const companyRef = company.exec_company_id ?? await exec.company.ensure({ idempotencyKey: `company:${company.id}`, slug: company.slug, name: company.name });
      if (!company.exec_company_id) await D.updateCompany(db, company.id, { execCompanyId: companyRef });
      const skill = await runSkill(db, agent.id);
      const spec = {
        companyRef: companyRef as never, roleKey: agent.role_key, displayName: agent.display_name, documentVersionId: skill.documentVersionId, documentContentHash: skill.documentContentHash,
        binding: { level: 'holding' as const, provider: 'claude_code' as const, login: { kind: 'cli_subscription' as const } }, isTemporary: agent.is_temporary,
      };
      const execAgentId = agent.exec_agent_id ?? await exec.agent.hire({ idempotencyKey: `hire:${agent.id}`, spec });
      if (!agent.exec_agent_id) await D.updateAgent(db, agent.id, { execAgentId });

      let ini = await D.one<{ id: string }>(db, 'SELECT id FROM initiatives WHERE company_id = $1 AND title = $2 ORDER BY created_at LIMIT 1',
        [agent.company_id, HEARTBEAT_INITIATIVE_TITLE]);
      if (!ini) {
        ini = await D.one<{ id: string }>(db, `INSERT INTO initiatives(company_id, type, title) VALUES ($1, 'INTERNAL_CAPABILITY', $2) RETURNING id`,
          [agent.company_id, HEARTBEAT_INITIATIVE_TITLE]);
      }

      const handle = await exec.run.start({
        idempotencyKey: `heartbeat:${agent.id}:${randomUUID()}`, agent: { ...spec, execAgentId: execAgentId as never }, initiativeId: ini!.id,
        prompt: agent.heartbeat_prompt?.trim() || DEFAULT_HEARTBEAT_PROMPT,
        ...skill.request,
        toolPolicy: { allowedTools: [], deniedTools: ['payment.create_invoice', 'coding.merge.execute'], network: 'model_only', maxReviewRounds: await D.getSetting<number>(db, 'review.rounds'), databaseAccess: false },
        wallClockLimitSeconds: await D.getSetting<number>(db, 'run.wallclock'),
      });

      await db.query(`UPDATE agents SET last_heartbeat_at = $2, heartbeat_last_run_id = $3, heartbeat_last_result = 'started',
          next_heartbeat_at = CASE WHEN heartbeat_enabled THEN $4::timestamptz ELSE next_heartbeat_at END WHERE id = $1`,
        [agent.id, at, String(handle.runId), nextAt]);
      await D.appendAudit(db, { ...auditBase, action: 'run.start', objectType: 'run', objectId: String(handle.runId), decision: 'executed',
        payload: { agentId: agent.id, initiativeId: ini!.id, deduplicated: handle.deduplicated, trigger: trigger === 'schedule' ? 'heartbeat' : 'heartbeat_manual', prompt: agent.heartbeat_prompt?.trim() || DEFAULT_HEARTBEAT_PROMPT, ...skill.audit } });
      await D.appendAudit(db, { ...auditBase, action: 'agent.heartbeat.triggered', decision: 'executed',
        payload: { trigger, runId: String(handle.runId), status: handle.status, nextHeartbeatAt: nextAt.toISOString() } });
      return { agentId: agent.id, result: 'started', runId: String(handle.runId), status: handle.status };
    } catch (e) {
      const reason = e instanceof Error ? e.message.slice(0, 300) : String(e);
      const budgetExceeded = /budget/i.test(reason) || (e as { code?: string }).code === 'budget_exceeded';
      await db.query(`UPDATE agents SET last_heartbeat_at = $2, heartbeat_last_result = $3,
          next_heartbeat_at = CASE WHEN heartbeat_enabled THEN $4::timestamptz ELSE next_heartbeat_at END WHERE id = $1`,
        [agent.id, at, budgetExceeded ? 'rejected_budget' : 'failed', nextAt]);
      await D.appendAudit(db, { ...auditBase, action: budgetExceeded ? 'agent.heartbeat.rejected' : 'agent.heartbeat.failed', decision: budgetExceeded ? 'deny' : 'failed',
        payload: { trigger, reason, budgetExceeded } });
      return { agentId: agent.id, result: 'failed', reason, budgetExceeded };
    }
  }

  /** Latest runs of the agent (from run.start audit records); returns the id of one still queued/running. */
  private async findActiveRun(agentId: string): Promise<string | undefined> {
    const rows = await this.deps.db.query<{ object_id: string }>(`SELECT object_id FROM audit_log
      WHERE action = 'run.start' AND object_type = 'run' AND payload->>'agentId' = $1 ORDER BY id DESC LIMIT 10`, [agentId]);
    for (const r of rows) {
      const h = await this.deps.exec.run.get(r.object_id as never).catch(() => undefined);
      if (h && (h.status === 'queued' || h.status === 'running')) return r.object_id;
    }
    return undefined;
  }
}
