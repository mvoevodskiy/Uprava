/**
 * GitLab REST v4 adapter (CE / Self-Hosted; also gitlab.com). Auth: PRIVATE-TOKEN (personal, project or group access token,
 * scope «api»). Merges are pinned with the server-side sha guard, so a push after the gate check makes GitLab answer 409.
 */
import { ForgeClient, asBool, asStr, checkIid, checkPath, isDraftTitle, isObj, type ClientOptions } from './client';
import { ForgeError, type CreateMrInput, type ForgeHosting, type ForgeIdentity, type ForgePort, type ForgeProject, type ListMrOptions, type ListOptions, type MergeInput, type MergeRequest, type MrState, type Page, type PipelineInfo, type PipelineStatus } from './types';

/** API root for a GitLab base URL: https://host[:port][/prefix] → …/api/v4 (an explicit …/api/v4 is kept). */
export function gitlabApiUrl(baseUrl: string): string {
  const b = baseUrl.replace(/\/+$/, '');
  return /\/api\/v4$/.test(b) ? b : b + '/api/v4';
}

const PIPE: Record<string, PipelineStatus> = {
  success: 'success', failed: 'failed', running: 'running', pending: 'pending', created: 'created', canceled: 'canceled', canceling: 'canceled',
  skipped: 'skipped', manual: 'manual', scheduled: 'pending', preparing: 'pending', waiting_for_resource: 'pending', waiting_for_callback: 'pending',
};
export const gitlabPipelineStatus = (s: unknown): PipelineStatus => (typeof s === 'string' ? PIPE[s] ?? 'unknown' : 'unknown');

/** detailed_merge_status → mergeable; transient states → null (unknown yet). */
const MERGEABLE_PENDING = new Set(['checking', 'unchecked', 'preparing', 'approvals_syncing', 'ci_still_running', 'ci_must_pass']);
function gitlabMergeable(m: Record<string, any>): boolean | null {
  const d = asStr(m.detailed_merge_status);
  if (d) return d === 'mergeable' ? true : MERGEABLE_PENDING.has(d) ? null : false;
  const s = asStr(m.merge_status);
  return s === 'can_be_merged' ? true : s === 'cannot_be_merged' ? false : null;
}

function mapProject(p: Record<string, any>): ForgeProject {
  const v = asStr(p.visibility);
  return {
    id: String(p.id), path: String(p.path_with_namespace ?? ''), name: String(p.name ?? p.path ?? ''),
    defaultBranch: asStr(p.default_branch), webUrl: asStr(p.web_url), sshUrl: asStr(p.ssh_url_to_repo), httpUrl: asStr(p.http_url_to_repo),
    visibility: v === 'private' || v === 'internal' || v === 'public' ? v : null,
  };
}

export function mapGitlabMr(m: Record<string, any>): MergeRequest {
  const st = asStr(m.state);
  const state: MrState = st === 'merged' ? 'merged' : st === 'closed' ? 'closed' : st === 'locked' ? 'locked' : 'opened';
  const title = String(m.title ?? '');
  return {
    iid: Number(m.iid), id: String(m.id ?? m.iid), title, description: String(m.description ?? ''), state,
    draft: asBool(m.draft) ?? asBool(m.work_in_progress) ?? isDraftTitle(title),
    sourceBranch: String(m.source_branch ?? ''), targetBranch: String(m.target_branch ?? ''),
    headSha: asStr(m.sha) ?? asStr(m.diff_refs?.head_sha), author: asStr(m.author?.username), webUrl: asStr(m.web_url),
    hasConflicts: asBool(m.has_conflicts), mergeable: state === 'opened' ? gitlabMergeable(m) : false,
    createdAt: asStr(m.created_at), updatedAt: asStr(m.updated_at), mergeCommitSha: asStr(m.merge_commit_sha) ?? asStr(m.squash_commit_sha),
  };
}

function mapPipeline(p: Record<string, any> | null | undefined): PipelineInfo {
  if (!p) return { id: null, status: 'none', sha: null, ref: null, webUrl: null, finishedAt: null };
  return { id: asStr(p.id), status: gitlabPipelineStatus(p.status), sha: asStr(p.sha), ref: asStr(p.ref), webUrl: asStr(p.web_url), finishedAt: asStr(p.finished_at) };
}

const nextPage = (h: Record<string, string>): number | null => { const n = Number(h['x-next-page']); return Number.isSafeInteger(n) && n > 0 ? n : null; };

export class GitLabAdapter implements ForgePort {
  readonly kind = 'gitlab' as const;
  readonly hosting: ForgeHosting = 'gitlab_self_hosted';
  private readonly c: ForgeClient;
  constructor(o: ClientOptions) { this.c = new ForgeClient('gitlab', o, (t) => ['private-token', t]); }
  get apiUrl() { return this.c.apiUrl; }
  private pid(path: string) { return '/projects/' + encodeURIComponent(checkPath(path)); }

  async whoami(): Promise<ForgeIdentity> {
    const { data } = await this.c.request<Record<string, any>>('GET', '/user');
    return { username: String(data?.username ?? ''), name: asStr(data?.name) };
  }

  async listProjects(o: ListOptions = {}): Promise<Page<ForgeProject>> {
    const { data, res } = await this.c.request<unknown[]>('GET', '/projects', { query: { membership: true, archived: false, order_by: 'last_activity_at', per_page: clamp(o.perPage), page: o.page ?? 1, search: o.search } });
    return { items: (Array.isArray(data) ? data : []).filter(isObj).map(mapProject), nextPage: nextPage(res.headers) };
  }

  async getProject(path: string): Promise<ForgeProject> {
    const { data } = await this.c.request<Record<string, any>>('GET', this.pid(path));
    if (!isObj(data)) throw new ForgeError('forge.bad_response', 'project expected');
    return mapProject(data);
  }

  async listMergeRequests(path: string, o: ListMrOptions = {}): Promise<Page<MergeRequest>> {
    const { data, res } = await this.c.request<unknown[]>('GET', this.pid(path) + '/merge_requests', { query: { state: o.state ?? 'opened', order_by: 'updated_at', per_page: clamp(o.perPage), page: o.page ?? 1 } });
    return { items: (Array.isArray(data) ? data : []).filter(isObj).map(mapGitlabMr), nextPage: nextPage(res.headers) };
  }

  async getMergeRequest(path: string, iid: number): Promise<MergeRequest> {
    const mr = await this.rawMr(path, iid);
    return mapGitlabMr(mr);
  }
  private async rawMr(path: string, iid: number): Promise<Record<string, any>> {
    const { data } = await this.c.request<Record<string, any>>('GET', this.pid(path) + '/merge_requests/' + checkIid(iid));
    if (!isObj(data)) throw new ForgeError('forge.bad_response', 'merge request expected');
    return data;
  }

  async createMergeRequest(path: string, i: CreateMrInput): Promise<MergeRequest> {
    if (!i.sourceBranch || !i.targetBranch || !i.title.trim()) throw new ForgeError('forge.validation', 'sourceBranch, targetBranch and title are required');
    const title = i.draft && !isDraftTitle(i.title) ? 'Draft: ' + i.title : i.title;
    const { data } = await this.c.request<Record<string, any>>('POST', this.pid(path) + '/merge_requests', { body: {
      source_branch: i.sourceBranch, target_branch: i.targetBranch, title, description: i.description ?? '',
      remove_source_branch: i.removeSourceBranch ?? false, squash: i.squash ?? false,
    } });
    if (!isObj(data)) throw new ForgeError('forge.bad_response', 'merge request expected');
    return mapGitlabMr(data);
  }

  /** head_pipeline of the MR when it matches the head SHA, else the newest MR pipeline for that SHA. */
  async getMergeRequestPipeline(path: string, mr: MergeRequest): Promise<PipelineInfo> {
    if (!mr.headSha) return mapPipeline(null);
    const raw = await this.rawMr(path, mr.iid);
    if (isObj(raw.head_pipeline) && raw.head_pipeline.sha === mr.headSha) return mapPipeline(raw.head_pipeline);
    const { data } = await this.c.request<unknown[]>('GET', this.pid(path) + '/merge_requests/' + checkIid(mr.iid) + '/pipelines', { query: { per_page: 20 } });
    const hit = (Array.isArray(data) ? data : []).filter(isObj).find((p) => p.sha === mr.headSha);
    return mapPipeline(hit);
  }

  /** /diffs (GitLab 15.7+), paged; old and new paths both count (renames out of a protected dir are changes too). */
  async listChangedPaths(path: string, iid: number): Promise<{ paths: string[]; complete: boolean }> {
    const out = new Set<string>();
    let page: number | null = 1; let pages = 0;
    while (page && pages < 20) {
      const r: { data: unknown[]; res: { headers: Record<string, string> } } = await this.c.request<unknown[]>('GET', this.pid(path) + '/merge_requests/' + checkIid(iid) + '/diffs', { query: { per_page: 100, page } });
      for (const d of (Array.isArray(r.data) ? r.data : []).filter(isObj)) { if (d.old_path) out.add(String(d.old_path)); if (d.new_path) out.add(String(d.new_path)); }
      page = nextPage(r.res.headers); pages++;
    }
    return { paths: [...out].sort(), complete: !page };
  }

  async mergeMergeRequest(path: string, iid: number, i: MergeInput): Promise<MergeRequest> {
    if (!/^[0-9a-f]{7,64}$/i.test(i.expectedSha ?? '')) throw new ForgeError('forge.validation', 'expectedSha is required');
    try {
      const { data } = await this.c.request<Record<string, any>>('PUT', this.pid(path) + '/merge_requests/' + checkIid(iid) + '/merge', { body: {
        sha: i.expectedSha, squash: i.squash ?? false, should_remove_source_branch: i.removeSourceBranch ?? false,
        ...(i.commitMessage ? { merge_commit_message: i.commitMessage } : {}),
      } });
      if (!isObj(data)) throw new ForgeError('forge.bad_response', 'merge request expected');
      return mapGitlabMr(data);
    } catch (e) {
      // GitLab: 409 = head changed (sha guard), 405/406/422 = not mergeable (draft, conflicts, closed, pipeline policy).
      if (e instanceof ForgeError && e.opts.status === 409) throw new ForgeError('forge.sha_mismatch', e.message, { status: 409 });
      if (e instanceof ForgeError && (e.opts.status === 405 || e.opts.status === 406 || e.opts.status === 422)) throw new ForgeError('forge.not_mergeable', e.message, { status: e.opts.status });
      throw e;
    }
  }
}

const clamp = (n: number | undefined) => Math.min(100, Math.max(1, n ?? 50));
