/**
 * Company management (migration 015): chats between people and agent employees, artifact reviews,
 * and the internal company task pipeline with handoffs between employees.
 */
import { json, one, type Queryable } from './client';
import { DomainError, guarded } from './errors';

export const TASK_STAGES = ['design', 'development', 'internal_qa', 'director_review', 'ready_for_acceptance', 'done'] as const;
export type TaskStage = (typeof TASK_STAGES)[number];
export const TASK_STATUSES = ['open', 'in_progress', 'in_review', 'changes_requested', 'approved', 'blocked'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
/** Maximum number of handoffs of one task; protects the company from endless back-and-forth loops. */
export const MAX_TASK_HANDOFFS = 12;

export interface CompanyChatRow { id: string; company_id: string; agent_id: string; title: string; created_by: string | null; created_at: Date; updated_at: Date }
export interface ChatMessageRow { id: string; chat_id: string; sender_kind: 'person' | 'agent' | 'system'; sender_id: string; body: string; run_id: string | null; metadata: Record<string, unknown>; created_at: Date }
export interface ArtifactReviewRow { id: string; company_id: string; file_path: string; reviewer_id: string | null; verdict: 'comment' | 'approved' | 'revision_requested'; comment: string; linked_task_id: string | null; created_at: Date }
export interface CompanyTaskRow {
  id: string; company_id: string; initiative_id: string | null; title: string; description: string; stage: TaskStage; status: TaskStatus;
  created_by_kind: string; created_by_id: string; assigned_agent_id: string | null; artifact_paths: string[]; acceptance_criteria: string;
  review_notes: string; handoff_count: number; created_at: Date; updated_at: Date;
}
export interface CompanyTaskEventRow {
  id: string; task_id: string; actor_kind: string; actor_id: string; event_type: string; from_stage: string | null; to_stage: string | null;
  from_agent_id: string | null; to_agent_id: string | null; note: string; run_id?: string | null; created_at: Date;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

// ── chats ──
export async function getOrCreateCompanyChat(q: Queryable, companyId: string, agentId: string, createdBy: string | null, title = ''): Promise<CompanyChatRow> {
  await q.query(`INSERT INTO company_chats(company_id, agent_id, created_by, title) VALUES ($1, $2, $3, $4) ON CONFLICT (company_id, agent_id) DO NOTHING`, [companyId, agentId, createdBy, title]);
  return (await one<CompanyChatRow>(q, 'SELECT * FROM company_chats WHERE company_id = $1 AND agent_id = $2', [companyId, agentId]))!;
}

export const listChatMessages = (q: Queryable, chatId: string, limit = 200) =>
  q.query<ChatMessageRow>(`SELECT * FROM (SELECT * FROM company_chat_messages WHERE chat_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2) m ORDER BY created_at, id`, [chatId, limit]);

export async function insertChatMessage(q: Queryable, m: { chatId: string; senderKind: ChatMessageRow['sender_kind']; senderId: string; body: string; runId?: string | null; metadata?: Record<string, unknown> }): Promise<ChatMessageRow> {
  const row = (await guarded(one<ChatMessageRow>(q, `INSERT INTO company_chat_messages(chat_id, sender_kind, sender_id, body, run_id, metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING *`,
    [m.chatId, m.senderKind, m.senderId, m.body, m.runId ?? null, json(m.metadata ?? {})])))!;
  await q.query('UPDATE company_chats SET updated_at = now() WHERE id = $1', [m.chatId]);
  return row;
}

/** Agent / system reply for a run, if it was already stored (idempotent completion of async chat runs). */
export const findChatReplyForRun = (q: Queryable, chatId: string, runId: string) =>
  one<ChatMessageRow>(q, `SELECT * FROM company_chat_messages WHERE chat_id = $1 AND run_id = $2 AND sender_kind IN ('agent','system') LIMIT 1`, [chatId, runId]);

export const listCompanyChats = (q: Queryable, companyId: string) =>
  q.query<CompanyChatRow & { message_count: number; last_message_at: Date | null }>(`SELECT c.*, (SELECT count(*)::int FROM company_chat_messages m WHERE m.chat_id = c.id) AS message_count,
     (SELECT max(created_at) FROM company_chat_messages m WHERE m.chat_id = c.id) AS last_message_at FROM company_chats c WHERE c.company_id = $1 ORDER BY c.updated_at DESC`, [companyId]);

// ── artifact reviews ──
export const listArtifactReviews = (q: Queryable, companyId: string, filePath?: string) =>
  q.query<ArtifactReviewRow & { reviewer_name: string | null }>(`SELECT r.*, p.display_name AS reviewer_name FROM artifact_reviews r LEFT JOIN people p ON p.id = r.reviewer_id
     WHERE r.company_id = $1 AND ($2::text IS NULL OR r.file_path = $2) ORDER BY r.created_at DESC, r.id DESC`, [companyId, filePath ?? null]);

/** Latest review per file path. */
export const latestArtifactReviews = (q: Queryable, companyId: string) =>
  q.query<ArtifactReviewRow>(`SELECT DISTINCT ON (file_path) * FROM artifact_reviews WHERE company_id = $1 ORDER BY file_path, created_at DESC, id DESC`, [companyId]);

export async function insertArtifactReview(q: Queryable, r: { companyId: string; filePath: string; reviewerId: string | null; verdict: ArtifactReviewRow['verdict']; comment: string; linkedTaskId?: string | null }): Promise<ArtifactReviewRow> {
  return (await guarded(one<ArtifactReviewRow>(q, `INSERT INTO artifact_reviews(company_id, file_path, reviewer_id, verdict, comment, linked_task_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [r.companyId, r.filePath, r.reviewerId, r.verdict, r.comment, r.linkedTaskId ?? null])))!;
}

// ── internal tasks ──
export interface TaskFilter { stage?: string; status?: string; assignedAgentId?: string; openOnly?: boolean }

export async function listCompanyTasks(q: Queryable, companyId: string, f: TaskFilter = {}): Promise<Array<CompanyTaskRow & { assigned_agent_name: string | null; assigned_agent_role: string | null }>> {
  return q.query(`SELECT t.*, a.display_name AS assigned_agent_name, a.role_key AS assigned_agent_role FROM company_tasks t LEFT JOIN agents a ON a.id = t.assigned_agent_id
     WHERE t.company_id = $1 AND ($2::text IS NULL OR t.stage = $2) AND ($3::text IS NULL OR t.status = $3) AND ($4::uuid IS NULL OR t.assigned_agent_id = $4)
       AND (NOT $5::boolean OR t.stage <> 'done')
     ORDER BY t.updated_at DESC, t.created_at DESC`, [companyId, f.stage ?? null, f.status ?? null, f.assignedAgentId ?? null, f.openOnly ?? false]);
}

export async function getCompanyTask(q: Queryable, companyId: string, taskId: string): Promise<CompanyTaskRow> {
  const r = isUuid(taskId) ? await one<CompanyTaskRow>(q, 'SELECT * FROM company_tasks WHERE id = $1 AND company_id = $2', [taskId, companyId]) : undefined;
  if (!r) throw new DomainError('task.not_found', 404, { id: taskId });
  return r;
}

export const listTaskEvents = (q: Queryable, taskId: string) =>
  q.query<CompanyTaskEventRow & { from_agent_name: string | null; to_agent_name: string | null }>(`SELECT e.*, fa.display_name AS from_agent_name, ta.display_name AS to_agent_name
     FROM company_task_events e LEFT JOIN agents fa ON fa.id = e.from_agent_id LEFT JOIN agents ta ON ta.id = e.to_agent_id WHERE e.task_id = $1 ORDER BY e.created_at, e.id`, [taskId]);

export interface TaskActor { kind: string; id: string }

export async function appendTaskEvent(q: Queryable, e: { taskId: string; actor: TaskActor; eventType: string; fromStage?: string | null; toStage?: string | null; fromAgentId?: string | null; toAgentId?: string | null; note?: string; runId?: string | null }): Promise<CompanyTaskEventRow> {
  return (await one<CompanyTaskEventRow>(q, `INSERT INTO company_task_events(task_id, actor_kind, actor_id, event_type, from_stage, to_stage, from_agent_id, to_agent_id, note, run_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, [e.taskId, e.actor.kind, e.actor.id, e.eventType, e.fromStage ?? null, e.toStage ?? null, e.fromAgentId ?? null, e.toAgentId ?? null, e.note ?? '', e.runId ?? null]))!;
}

function checkStage(v: unknown): asserts v is TaskStage { if (!(TASK_STAGES as readonly unknown[]).includes(v)) throw new DomainError('validation', 422, { field: 'stage', allowed: TASK_STAGES }); }
function checkStatus(v: unknown): asserts v is TaskStatus { if (!(TASK_STATUSES as readonly unknown[]).includes(v)) throw new DomainError('validation', 422, { field: 'status', allowed: TASK_STATUSES }); }

async function checkAssignee(q: Queryable, companyId: string, agentId: string | null | undefined): Promise<void> {
  if (agentId === null || agentId === undefined) return;
  const a = isUuid(agentId) ? await one<{ company_id: string; status: string }>(q, 'SELECT company_id, status FROM agents WHERE id = $1', [agentId]) : undefined;
  if (!a || a.company_id !== companyId) throw new DomainError('task.assignee_invalid', 422, { assignedAgentId: agentId });
}

export interface NewCompanyTask {
  companyId: string; initiativeId?: string | null; title: string; description?: string; stage?: TaskStage; status?: TaskStatus;
  assignedAgentId?: string | null; artifactPaths?: string[]; acceptanceCriteria?: string; actor: TaskActor;
}

export async function createCompanyTask(q: Queryable, t: NewCompanyTask): Promise<CompanyTaskRow> {
  if (!t.title?.trim()) throw new DomainError('validation', 422, { field: 'title' });
  const stage = t.stage ?? 'design'; checkStage(stage);
  const status = t.status ?? 'open'; checkStatus(status);
  await checkAssignee(q, t.companyId, t.assignedAgentId);
  if (t.initiativeId) {
    const i = isUuid(t.initiativeId) ? await one<{ company_id: string }>(q, 'SELECT company_id FROM initiatives WHERE id = $1', [t.initiativeId]) : undefined;
    if (!i || i.company_id !== t.companyId) throw new DomainError('task.initiative_mismatch', 422, { initiativeId: t.initiativeId });
  }
  const row = (await guarded(one<CompanyTaskRow>(q, `INSERT INTO company_tasks(company_id, initiative_id, title, description, stage, status, created_by_kind, created_by_id, assigned_agent_id, artifact_paths, acceptance_criteria)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::text[],$11) RETURNING *`,
  [t.companyId, t.initiativeId ?? null, t.title.trim(), t.description ?? '', stage, status, t.actor.kind, t.actor.id, t.assignedAgentId ?? null, t.artifactPaths ?? [], t.acceptanceCriteria ?? ''])))!;
  await appendTaskEvent(q, { taskId: row.id, actor: t.actor, eventType: 'created', toStage: row.stage, toAgentId: row.assigned_agent_id, note: row.title });
  return row;
}

export interface TaskPatch {
  title?: string; description?: string; stage?: TaskStage; status?: TaskStatus; assignedAgentId?: string | null; artifactPaths?: string[];
  acceptanceCriteria?: string; reviewNotes?: string; note?: string;
}

export async function updateCompanyTask(q: Queryable, companyId: string, taskId: string, p: TaskPatch, actor: TaskActor): Promise<CompanyTaskRow> {
  const cur = await getCompanyTask(q, companyId, taskId);
  if (p.stage !== undefined) checkStage(p.stage);
  if (p.status !== undefined) checkStatus(p.status);
  if (p.title !== undefined && !p.title.trim()) throw new DomainError('validation', 422, { field: 'title' });
  if (p.assignedAgentId !== undefined) await checkAssignee(q, companyId, p.assignedAgentId);
  const row = (await guarded(one<CompanyTaskRow>(q, `UPDATE company_tasks SET title = coalesce($3, title), description = coalesce($4, description), stage = coalesce($5, stage),
      status = coalesce($6, status), assigned_agent_id = CASE WHEN $7::boolean THEN $8::uuid ELSE assigned_agent_id END,
      artifact_paths = CASE WHEN $9::boolean THEN $10::text[] ELSE artifact_paths END,
      acceptance_criteria = coalesce($11, acceptance_criteria), review_notes = coalesce($12, review_notes)
     WHERE id = $1 AND company_id = $2 RETURNING *`,
  [taskId, companyId, p.title?.trim() ?? null, p.description ?? null, p.stage ?? null, p.status ?? null,
    p.assignedAgentId !== undefined, p.assignedAgentId ?? null, p.artifactPaths !== undefined, p.artifactPaths ?? [], p.acceptanceCriteria ?? null, p.reviewNotes ?? null])))!;
  await appendTaskEvent(q, {
    taskId, actor, eventType: 'updated', fromStage: cur.stage, toStage: row.stage, fromAgentId: cur.assigned_agent_id, toAgentId: row.assigned_agent_id,
    note: p.note ?? [p.status && p.status !== cur.status ? `status ${cur.status} -> ${p.status}` : '', p.reviewNotes ? p.reviewNotes : ''].filter(Boolean).join('; '),
  });
  return row;
}

/**
 * Hands a task over to another employee of the same company: new assignee, optional new stage / status,
 * handoff_count + 1. Rejected with task.handoff_limit (409) once the task already had MAX_TASK_HANDOFFS handoffs.
 */
export async function handoffCompanyTask(q: Queryable, companyId: string, taskId: string, h: { toAgentId: string; stage?: TaskStage; status?: TaskStatus; note?: string; artifactPaths?: string[] }, actor: TaskActor): Promise<CompanyTaskRow> {
  const cur = await getCompanyTask(q, companyId, taskId);
  if (cur.stage === 'done') throw new DomainError('task.done', 409, { id: taskId });
  // A manager (owner/director) re-assigning the task to its current employee is a wake-up, not an agent-to-agent handoff:
  // it neither counts towards nor is blocked by the loop guard.
  const managerWakeup = actor.kind !== 'agent' && cur.assigned_agent_id === h.toAgentId;
  if (!managerWakeup && Number(cur.handoff_count) >= MAX_TASK_HANDOFFS) throw new DomainError('task.handoff_limit', 409, { id: taskId, handoffCount: Number(cur.handoff_count), maxHandoffs: MAX_TASK_HANDOFFS });
  if (h.stage !== undefined) checkStage(h.stage);
  if (h.status !== undefined) checkStatus(h.status);
  await checkAssignee(q, companyId, h.toAgentId);
  const row = await guarded(one<CompanyTaskRow>(q, `UPDATE company_tasks SET assigned_agent_id = $3, stage = coalesce($4, stage), status = coalesce($5, status),
      handoff_count = handoff_count + ${managerWakeup ? 0 : 1}, artifact_paths = CASE WHEN $6::boolean THEN $7::text[] ELSE artifact_paths END,
      review_notes = CASE WHEN $8::text IS NULL OR $8 = '' THEN review_notes ELSE $8 END
     WHERE id = $1 AND company_id = $2 AND handoff_count < $9 RETURNING *`,
  [taskId, companyId, h.toAgentId, h.stage ?? null, h.status ?? null, h.artifactPaths !== undefined, h.artifactPaths ?? [], h.note ?? null, managerWakeup ? 1_000_000 : MAX_TASK_HANDOFFS]));
  if (!row) throw new DomainError('task.handoff_limit', 409, { id: taskId, maxHandoffs: MAX_TASK_HANDOFFS });
  await appendTaskEvent(q, { taskId, actor, eventType: 'handoff', fromStage: cur.stage, toStage: row.stage, fromAgentId: cur.assigned_agent_id, toAgentId: row.assigned_agent_id, note: h.note ?? '' });
  return row;
}

/** Director marks a task as a release candidate for external acceptance. */
export async function submitReleaseCandidate(q: Queryable, companyId: string, taskId: string, note: string, actor: TaskActor): Promise<CompanyTaskRow> {
  const cur = await getCompanyTask(q, companyId, taskId);
  if (cur.stage === 'done') throw new DomainError('task.done', 409, { id: taskId });
  const row = (await one<CompanyTaskRow>(q, `UPDATE company_tasks SET stage = 'ready_for_acceptance', status = 'approved',
     review_notes = CASE WHEN $3::text = '' THEN review_notes ELSE $3 END WHERE id = $1 AND company_id = $2 RETURNING *`, [taskId, companyId, note]))!;
  await appendTaskEvent(q, { taskId, actor, eventType: 'submit_release', fromStage: cur.stage, toStage: row.stage, fromAgentId: cur.assigned_agent_id, toAgentId: row.assigned_agent_id, note });
  return row;
}
