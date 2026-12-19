/**
 * Company artifacts (files in the runner workspace) and their reviews.
 *  GET  /api/v1/companies/:cid/artifacts                  workspace tree + latest review verdict per path
 *  GET  /api/v1/companies/:cid/artifacts/content?path=    file content + review history
 *  POST /api/v1/companies/:cid/artifacts/review           { path, verdict, comment, assignedAgentId?, wake? }
 *       verdict revision_requested -> creates an internal task assigned to the chosen agent (and wakes it unless wake=false)
 */
import type { Hono } from 'hono';
import * as D from '@uprava/db';
import { DomainError } from '@uprava/db';
import type { Deps, Env } from './context';
import { audit, body, optStr, str } from './routes';
import {
  actorTaskKind, iso, loadCompany, loadCompanyAgent, requireManagerRole, runnerWorkspaceFile, runnerWorkspaceTree, startAgentRun,
} from './management-common';

const VERDICTS = ['comment', 'approved', 'revision_requested'] as const;

function reviewView(r: D.ArtifactReviewRow & { reviewer_name?: string | null }) {
  return {
    id: r.id, path: r.file_path, verdict: r.verdict, comment: r.comment, reviewerId: r.reviewer_id, reviewerName: r.reviewer_name ?? null,
    linkedTaskId: r.linked_task_id, createdAt: iso(r.created_at),
  };
}

export function taskView(t: D.CompanyTaskRow & { assigned_agent_name?: string | null; assigned_agent_role?: string | null }) {
  return {
    id: t.id, companyId: t.company_id, initiativeId: t.initiative_id, title: t.title, description: t.description, stage: t.stage, status: t.status,
    createdByKind: t.created_by_kind, createdById: t.created_by_id, assignedAgentId: t.assigned_agent_id,
    assignedAgentName: t.assigned_agent_name ?? null, assignedAgentRole: t.assigned_agent_role ?? null,
    artifactPaths: t.artifact_paths ?? [], acceptanceCriteria: t.acceptance_criteria, reviewNotes: t.review_notes,
    handoffCount: Number(t.handoff_count), maxHandoffs: D.MAX_TASK_HANDOFFS, createdAt: iso(t.created_at), updatedAt: iso(t.updated_at),
  };
}

function cleanPath(v: unknown): string {
  const p = str(v, 'path').trim().replace(/^\.\//, '');
  if (!p || p.startsWith('/') || p.includes('\0') || p.split('/').includes('..')) throw new DomainError('artifact.invalid_path', 400, { path: p });
  return p;
}

/** Picks the agent to fix a revision: explicit choice, else the designer for design files, else ceo, else first active agent. */
async function revisionAssignee(deps: Deps, companyId: string, chosen: string | undefined, path: string): Promise<D.AgentRow | null> {
  if (chosen) return loadCompanyAgent(deps, companyId, chosen);
  const staff = (await D.listAgents(deps.db, companyId)).filter((a) => a.status === 'active');
  const design = /\.(png|jpe?g|svg|webp|fig|css|html)$/i.test(path) || /design|макет|дизайн/i.test(path);
  return (design ? staff.find((a) => /design/.test(a.role_key)) : undefined) ?? staff.find((a) => a.role_key === 'ceo') ?? staff[0] ?? null;
}

export function registerArtifactRoutes(app: Hono<Env>, deps: Deps): void {
  const { db } = deps;

  app.get('/api/v1/companies/:cid/artifacts', async (c) => {
    const co = await loadCompany(deps, c.get('actor'), c.req.param('cid'));
    const tree = await runnerWorkspaceTree(deps, co.exec_company_id);
    const latest = new Map((await D.latestArtifactReviews(db, co.id)).map((r) => [r.file_path, r]));
    const counts = new Map((await db.query<{ file_path: string; n: number }>('SELECT file_path, count(*)::int AS n FROM artifact_reviews WHERE company_id = $1 GROUP BY file_path', [co.id])).map((x) => [x.file_path, Number(x.n)]));
    const seen = new Set<string>();
    const items = tree.items.map((f) => {
      seen.add(f.path);
      const r = latest.get(f.path);
      return { path: f.path, size: f.size, mtime: f.mtime, missing: false, latestReview: r ? reviewView(r) : null, reviewCount: counts.get(f.path) ?? 0 };
    });
    // Reviewed files that disappeared from the workspace stay visible with their review history.
    for (const [path, r] of latest) if (!seen.has(path)) items.push({ path, size: 0, mtime: '', missing: true, latestReview: reviewView(r), reviewCount: counts.get(path) ?? 0 });
    const productUrl = (co as { product_url?: string | null }).product_url ?? null;
    return c.json({ companyId: co.id, productUrl, available: tree.available, reason: tree.reason ?? null, truncated: tree.truncated, items });
  });

  app.get('/api/v1/companies/:cid/artifacts/content', async (c) => {
    const co = await loadCompany(deps, c.get('actor'), c.req.param('cid'));
    const path = cleanPath(c.req.query('path'));
    const reviews = await D.listArtifactReviews(db, co.id, path);
    let file: { path: string; content: string; size: number; mtime: string } | null = null;
    let error: string | null = null;
    try { file = await runnerWorkspaceFile(deps, co.exec_company_id, path); }
    catch (e) {
      if (e instanceof DomainError && (e.status === 404 || e.code === 'runner.company_not_linked' || e.code === 'runner.not_configured')) error = e.code;
      else throw e;
    }
    if (!file && !reviews.length) throw new DomainError(error === 'artifact.not_found' ? 'artifact.not_found' : (error ?? 'artifact.not_found'), error === 'runner.company_not_linked' ? 409 : error === 'runner.not_configured' ? 503 : 404, { path });
    return c.json({
      companyId: co.id, path, available: !!file, reason: file ? null : error,
      content: file?.content ?? null, size: file?.size ?? null, mtime: file?.mtime ?? null,
      reviews: reviews.map(reviewView), latestReview: reviews[0] ? reviewView(reviews[0]) : null,
    });
  });

  app.post('/api/v1/companies/:cid/artifacts/review', async (c) => {
    const a = c.get('actor');
    const co = await loadCompany(deps, a, c.req.param('cid'));
    requireManagerRole(a);
    const b = await body(c);
    const path = cleanPath(b.path);
    const verdict = str(b.verdict, 'verdict');
    if (!(VERDICTS as readonly string[]).includes(verdict)) throw new DomainError('validation', 422, { field: 'verdict', allowed: VERDICTS });
    const comment = (optStr(b.comment) ?? '').trim();
    if (verdict !== 'approved' && !comment) throw new DomainError('validation', 422, { field: 'comment', message: 'comment is required unless verdict is approved' });

    let task: D.CompanyTaskRow | null = null;
    let assignee: D.AgentRow | null = null;
    if (verdict === 'revision_requested') {
      assignee = await revisionAssignee(deps, co.id, optStr(b.assignedAgentId), path);
      task = await D.createCompanyTask(db, {
        companyId: co.id, title: `Доработка артефакта: ${path}`, description: comment || 'Требуется доработка',
        stage: assignee && /design/.test(assignee.role_key) ? 'design' : 'development', status: 'changes_requested',
        assignedAgentId: assignee?.id ?? null, artifactPaths: [path], actor: { kind: actorTaskKind(a), id: a.id },
      });
    }
    const review = await D.insertArtifactReview(db, {
      companyId: co.id, filePath: path, reviewerId: a.personId ?? null, verdict: verdict as D.ArtifactReviewRow['verdict'],
      comment: comment || 'Принято', linkedTaskId: task?.id ?? null,
    });
    let run: { runId: string; status: string } | null = null;
    let wakeError: string | null = null;
    if (task && assignee && b.wake !== false && assignee.status === 'active') {
      try {
        run = await startAgentRun(deps, {
          agent: assignee, company: co, trigger: 'artifact_revision',
          prompt: `Человек из управляющей команды вернул артефакт «${path}» на доработку.\nЗамечания:\n${comment}\n\nВнутренняя задача: ${task.id} «${task.title}». Изучи артефакт, исправь замечания, обнови задачу (update_internal_task) и передай результат дальше по внутреннему процессу (handoff_task).`,
          actorKind: a.kind === 'owner' ? 'owner' : 'observer', actorId: a.id, extra: { taskId: task.id, path },
        });
      } catch (e) {
        wakeError = e instanceof DomainError ? e.code : e instanceof Error ? e.message.slice(0, 200) : String(e);
      }
    }
    await audit(db, a, 'artifact.review', 'artifact', path, { companyId: co.id, payload: { verdict, reviewId: review.id, taskId: task?.id ?? null, assignedAgentId: assignee?.id ?? null, runId: run?.runId ?? null } });
    return c.json({ review: reviewView(review), task: task ? taskView(task) : null, run, wakeError }, 201);
  });
}
