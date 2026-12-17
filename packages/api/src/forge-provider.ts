import { metricsFor } from './metrics';
/**
 * Builds the ForgePort for a repository row on every use (config edits apply without a restart) and runs gated merges.
 * Secrets are looked up by reference at call time: env:NAME → environment, anything else → the secret store.
 * Write calls to a forge (create MR, merge) are written to the audit log; tokens and bodies never are.
 */
import { createForgePort, evaluateMergeGate, forgeHostingOf, touchesProtected, ForgeError, type ForgeCallEvent, type ForgePort, type GateResult, type HttpTransport, type MergeRequest, type PipelineInfo } from '@uprava/forge';
import * as D from '@uprava/db';
import type { Db, Queryable } from '@uprava/db';
import type { SecretStore } from './context';

export interface ForgeCheck { mr: MergeRequest; pipeline: PipelineInfo; gate: GateResult; changedPaths: string[]; protectedTouched: string[]; changedComplete: boolean }

export interface ForgeProvider {
  port(repo: D.RepoForgeRow, q?: Queryable): Promise<ForgePort>;
  resolve(ref: string | null): string | undefined;
  secretsPresent(repo: D.RepoForgeRow): { token: boolean; webhookSecret: boolean; webhookSigning: boolean; ca: boolean };
  /** MR + head pipeline + changed paths → Uprava gate. approvedSha pins a card-approved head. */
  check(repo: D.RepoForgeRow, iid: number, o?: { approvedSha?: string | null; q?: Queryable }): Promise<ForgeCheck>;
  /** Re-checks the gate for the approved SHA and merges with that SHA only. Never throws for forge errors: the row records them. */
  dispatchMerge(mergeId: string, actor: { kind: string; id: string }): Promise<{ merge: D.ForgeMergeRow; merged: boolean }>;
  /** X-Forwarded-For is trusted only when UPRAVA_TRUST_PROXY=1 (Caddy in front, deploy/). */
  readonly trustProxy: boolean;
}

export function createForgeProvider(o: { db: Db; env: Record<string, string | undefined>; secrets: SecretStore; transport?: HttpTransport }): ForgeProvider {
  const resolve = (ref: string | null): string | undefined => (!ref ? undefined : ref.startsWith('env:') ? o.env[ref.slice(4)] : o.secrets.get(ref)?.toString('utf8'));
  const onCall = async (e: ForgeCallEvent) => {
    if (e.method === 'GET') return;
    await D.appendAudit(o.db, { actorKind: 'system', actorId: 'forge', action: 'forge.call', objectType: 'forge_call', objectId: null, decision: e.success ? 'executed' : 'failed', channel: 'system', payload: { ...e } });
  };
  const port = async (repo: D.RepoForgeRow, q: Queryable = o.db): Promise<ForgePort> => {
    if (!forgeHostingOf(repo.hosting)) throw new ForgeError('forge.unsupported', 'no forge adapter for ' + repo.hosting);
    const timeoutS = await D.getSetting<number>(q, 'forge.http.timeout');
    return createForgePort({ hosting: repo.hosting, baseUrl: repo.forge_base_url, apiUrl: repo.forge_api_url, projectPath: repo.forge_project_path, tokenRef: repo.forge_token_ref, caRef: repo.forge_ca_ref },
      { resolveSecret: (r) => resolve(r), timeoutMs: Math.max(1, timeoutS) * 1000, transport: o.transport, onCall });
  };
  const projectPath = (repo: D.RepoForgeRow) => { if (!repo.forge_project_path) throw new ForgeError('forge.not_configured', 'repository has no forge project path'); return repo.forge_project_path; };

  async function check(repo: D.RepoForgeRow, iid: number, x: { approvedSha?: string | null; q?: Queryable } = {}): Promise<ForgeCheck> {
    const q = x.q ?? o.db;
    const f = await port(repo, q); const path = projectPath(repo);
    const mr = await f.getMergeRequest(path, iid);
    const [pipeline, changed] = await Promise.all([f.getMergeRequestPipeline(path, mr), f.listChangedPaths(path, iid).catch(() => ({ paths: [] as string[], complete: false }))]);
    const requirePipeline = await D.getSetting<boolean>(q, 'forge.merge.require_pipeline', { companyId: repo.company_id });
    const gate = evaluateMergeGate(mr, pipeline, { requirePipeline, approvedSha: x.approvedSha ?? null, targetBranches: repo.forge_merge_targets });
    return { mr, pipeline, gate, changedPaths: changed.paths, changedComplete: changed.complete, protectedTouched: touchesProtected(changed.paths, repo.protected_paths) };
  }

  async function dispatchMerge(mergeId: string, actor: { kind: string; id: string }) {
    const m = await D.getForgeMerge(o.db, mergeId);
    const provider = (await D.getRepositoryForge(o.db, m.repository_id).catch(() => null))?.hosting ?? 'unknown';
    const count = (result: string) => metricsFor(o.db).forgeEvents.inc({ provider, kind: 'merge', result });
    if (m.status === 'merged') { count('already_merged'); return { merge: m, merged: false }; }
    if (m.status !== 'approved') throw new D.DomainError('forge.merge_not_approved', 409, { status: m.status });
    const repo = await D.getRepositoryForge(o.db, m.repository_id);
    const audit = (decision: 'executed' | 'failed', payload: Record<string, unknown>) => D.appendAudit(o.db, { actorKind: actor.kind === 'agent' ? 'agent' : actor.kind === 'owner' ? 'owner' : 'system', actorId: actor.id, action: 'forge.merge', objectType: 'forge_merge', objectId: m.id, companyId: m.company_id, decision, channel: 'system', payload });
    try {
      const c = await check(repo, m.mr_iid, { approvedSha: m.head_sha });
      if (!c.gate.pass) {
        const r = await D.setForgeMergeStatus(o.db, m.id, { status: 'failed', errorCode: 'forge.gate_failed', gate: c.gate });
        await audit('failed', { mrIid: m.mr_iid, headSha: m.head_sha, reasons: c.gate.reasons });
        { count('failed'); return { merge: r, merged: false }; }
      }
      const f = await port(repo);
      const squash = await D.getSetting<boolean>(o.db, 'forge.merge.squash', { companyId: m.company_id });
      const removeSourceBranch = await D.getSetting<boolean>(o.db, 'forge.merge.remove_source_branch', { companyId: m.company_id });
      const done = await f.mergeMergeRequest(projectPath(repo), m.mr_iid, { expectedSha: m.head_sha, squash, removeSourceBranch });
      const r = await D.setForgeMergeStatus(o.db, m.id, { status: 'merged', mergeCommitSha: done.mergeCommitSha, errorCode: null });
      await audit('executed', { mrIid: m.mr_iid, headSha: m.head_sha, mergeCommitSha: done.mergeCommitSha, forge: f.kind });
      count('merged'); return { merge: r, merged: true };
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      const r = await D.setForgeMergeStatus(o.db, m.id, { status: e.opts.retryable ? 'approved' : 'failed', errorCode: e.code });
      await audit('failed', { mrIid: m.mr_iid, headSha: m.head_sha, errorCode: e.code, status: e.opts.status ?? null });
      { count('failed'); return { merge: r, merged: false }; }
    }
  }

  return {
    port, resolve, check, dispatchMerge, trustProxy: o.env.UPRAVA_TRUST_PROXY === '1',
    secretsPresent: (r) => ({ token: !!resolve(r.forge_token_ref), webhookSecret: !!resolve(r.forge_webhook_secret_ref), webhookSigning: !!resolve(r.forge_webhook_signing_ref), ca: !!resolve(r.forge_ca_ref) }),
  };
}
