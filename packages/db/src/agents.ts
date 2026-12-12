import { recordOutcome, setLevel, type AutonomyEvent, type AutonomyLevel, type AutonomyState } from '@uprava/core';
import { one, type Queryable } from './client';
import { DomainError, guarded } from './errors';
import { getCompany } from './companies';
import { getSetting } from './settings';

export interface AgentRow { id: string; company_id: string; exec_agent_id: string | null; role_key: string; display_name: string; is_temporary: boolean; status: 'active' | 'paused' | 'terminated'; created_at: Date }
export interface AssignmentRow { id: string; company_id: string; action_class: string; level: AutonomyLevel; consecutive_approvals: number; consecutive_rejections: number; promoted_by_card_id: string | null; updated_at: Date }

export async function createAgent(q: Queryable, a: { companyId: string; roleKey: string; displayName: string; isTemporary?: boolean }): Promise<AgentRow> {
  await getCompany(q, a.companyId);
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(a.roleKey ?? '')) throw new DomainError('agent.invalid_role', 422, { roleKey: a.roleKey });
  return (await guarded(one<AgentRow>(q, `INSERT INTO agents(company_id, role_key, display_name, is_temporary) VALUES ($1,$2,$3,$4) RETURNING *`,
    [a.companyId, a.roleKey, a.displayName, a.isTemporary ?? false])))!;
}

export const listAgents = (q: Queryable, companyId?: string) =>
  q.query<AgentRow>('SELECT * FROM agents WHERE ($1::uuid IS NULL OR company_id = $1) ORDER BY created_at', [companyId ?? null]);

export async function getAgent(q: Queryable, id: string): Promise<AgentRow> {
  const r = await one<AgentRow>(q, 'SELECT * FROM agents WHERE id = $1', [id]).catch(() => undefined);
  if (!r) throw new DomainError('agent.not_found', 404, { id });
  return r;
}

export async function updateAgent(q: Queryable, id: string, p: { status?: AgentRow['status']; execAgentId?: string }): Promise<AgentRow> {
  const cur = await getAgent(q, id);
  if (cur.status === 'terminated' && p.status && p.status !== 'terminated') throw new DomainError('agent.terminated', 409, { id });
  return (await guarded(one<AgentRow>(q, 'UPDATE agents SET status = coalesce($2, status), exec_agent_id = coalesce($3, exec_agent_id) WHERE id = $1 RETURNING *',
    [id, p.status ?? null, p.execAgentId ?? null])))!;
}

/** Assignment per company × action class; created on first use at L1. */
export async function getAssignment(q: Queryable, companyId: string, actionClass: string): Promise<AssignmentRow> {
  await q.query(`INSERT INTO autonomy_assignments(company_id, action_class) VALUES ($1,$2) ON CONFLICT (company_id, action_class) DO NOTHING`, [companyId, actionClass]);
  return (await one<AssignmentRow>(q, 'SELECT * FROM autonomy_assignments WHERE company_id = $1 AND action_class = $2', [companyId, actionClass]))!;
}

export const listAssignments = (q: Queryable, companyId?: string) =>
  q.query<AssignmentRow>('SELECT * FROM autonomy_assignments WHERE ($1::uuid IS NULL OR company_id = $1) ORDER BY company_id, action_class', [companyId ?? null]);

const toState = (r: AssignmentRow): AutonomyState => ({
  companyId: r.company_id, actionClass: r.action_class, level: r.level, consecutiveApprovals: r.consecutive_approvals,
  consecutiveRejections: r.consecutive_rejections, promotedByCardId: r.promoted_by_card_id ?? undefined,
});

async function save(q: Queryable, s: AutonomyState): Promise<AssignmentRow> {
  return (await one<AssignmentRow>(q, `UPDATE autonomy_assignments SET level = $3, consecutive_approvals = $4, consecutive_rejections = $5, promoted_by_card_id = $6
     WHERE company_id = $1 AND action_class = $2 RETURNING *`,
  [s.companyId, s.actionClass, s.level, s.consecutiveApprovals, s.consecutiveRejections, s.promotedByCardId ?? null]))!;
}

/** Card outcome → streaks; thresholds from settings autonomy.promote.approvals (20) / autonomy.demote.rejections (3). */
export async function recordCardOutcome(q: Queryable, companyId: string, actionClass: string, outcome: 'approved' | 'rejected' | 'returned'): Promise<{ assignment: AssignmentRow; events: AutonomyEvent[] }> {
  const cur = await getAssignment(q, companyId, actionClass);
  const cfg = {
    promoteAfterApprovals: await getSetting<number>(q, 'autonomy.promote.approvals'),
    demoteAfterRejections: await getSetting<number>(q, 'autonomy.demote.rejections'),
  };
  const { state, events } = recordOutcome(toState(cur), outcome, cfg);
  return { assignment: await save(q, state), events };
}

/** Raising (incl. L3) only with an approved owner card; lowering is immediate. */
export async function setAutonomyLevel(q: Queryable, companyId: string, actionClass: string, level: AutonomyLevel, ownerId: string, cardId?: string): Promise<AssignmentRow> {
  const cur = await getAssignment(q, companyId, actionClass);
  let card;
  if (cardId) {
    const c = await one<{ id: string; status: string; decided_by: string | null }>(q, 'SELECT id, status, decided_by FROM decision_cards WHERE id = $1', [cardId]);
    if (c) card = { id: c.id, status: c.status === 'EXECUTED' ? 'APPROVED' : c.status, byOwner: c.decided_by === ownerId };
  }
  let next: AutonomyState;
  try { next = setLevel(toState(cur), level, card); } catch { throw new DomainError('autonomy.card_required', 409, { level }); }
  return save(q, next);
}
