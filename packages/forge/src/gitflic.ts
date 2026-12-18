/**
 * GitFlic REST adapter (cloud gitflic.ru and GitFlic Self-Hosted, incl. the Free edition).
 * API root: https://api.gitflic.ru (cloud) or https://host[:port]/rest-api (self-hosted). Auth: «Authorization: token <access token>».
 * Pagination is zero-based (page, size) with a «page» object. GitFlic has no server-side sha guard on merge, so the adapter
 * re-reads the MR right before the merge call and refuses if the source head moved; Uprava's gate runs before that.
 */
import { ForgeClient, asBool, asStr, checkIid, checkPath, isDraftTitle, isObj, type ClientOptions } from './client';
import { ForgeError, type CreateMrInput, type ForgeHosting, type ForgeIdentity, type ForgePort, type ForgeProject, type ListMrOptions, type ListOptions, type MergeInput, type MergeRequest, type MrState, type Page, type PipelineInfo, type PipelineStatus } from './types';

export const GITFLIC_CLOUD_API = 'https://api.gitflic.ru';
export const GITFLIC_CLOUD_WEB = 'https://gitflic.ru';

/** API root for a GitFlic installation: cloud → api.gitflic.ru; self-hosted base → …/rest-api (explicit …/rest-api kept). */
export function gitflicApiUrl(hosting: 'gitflic_cloud' | 'gitflic_self_hosted', baseUrl?: string | null): string {
  if (hosting === 'gitflic_cloud' && !baseUrl) return GITFLIC_CLOUD_API;
  if (!baseUrl) throw new ForgeError('forge.not_configured', 'GitFlic Self-Hosted needs a base URL');
  const b = baseUrl.replace(/\/+$/, '');
  return /\/rest-api$/.test(b) ? b : b + '/rest-api';
}

const PIPE: Record<string, PipelineStatus> = {
  SUCCESS: 'success', FAILED: 'failed', RUNNING: 'running', PENDING: 'pending', WAITING_FOR_RESOURCE: 'pending', CREATED: 'created',
  CANCELED: 'canceled', CANCELLED: 'canceled', SKIPPED: 'skipped', MANUAL: 'manual', WARNING: 'warning',
};
export const gitflicPipelineStatus = (s: unknown): PipelineStatus => (typeof s === 'string' ? PIPE[s.toUpperCase()] ?? 'unknown' : 'unknown');

export function gitflicMrState(s: unknown): MrState {
  const id = String(isObj(s) ? s.id : s ?? '').toUpperCase();
  if (id === 'MERGED') return 'merged';
  if (id === 'CLOSED' || id === 'CANCELED' || id === 'CANCELLED') return 'closed';
  if (id === 'FAILED') return 'locked';
  return 'opened';
}

const embedded = (d: unknown, key: string): Record<string, any>[] => {
  const list = isObj(d) && isObj(d._embedded) ? d._embedded[key] : Array.isArray(d) ? d : [];
  return (Array.isArray(list) ? list : []).filter(isObj);
};
const nextPage = (d: unknown): number | null => {
  const p = isObj(d) && isObj(d.page) ? d.page : null;
  if (!p) return null;
  const n = Number(p.number), total = Number(p.totalPages);
  return Number.isFinite(n) && Number.isFinite(total) && n + 1 < total ? n + 1 : null;
};
const splitPath = (path: string): [string, string] => {
  const parts = checkPath(path).split('/');
  if (parts.length !== 2) throw new ForgeError('forge.validation', 'GitFlic project path is ownerAlias/projectAlias');
  return [parts[0]!, parts[1]!];
};

export class GitFlicAdapter implements ForgePort {
  readonly kind = 'gitflic' as const;
  private readonly c: ForgeClient;
  /** Web root for links (cloud: gitflic.ru; self-hosted: the base URL). */
  private readonly web: string;
  constructor(readonly hosting: ForgeHosting & ('gitflic_cloud' | 'gitflic_self_hosted'), o: ClientOptions & { webUrl?: string }) {
    this.c = new ForgeClient('gitflic', o, (t) => ['authorization', 'token ' + t]);
    this.web = (o.webUrl ?? (hosting === 'gitflic_cloud' ? GITFLIC_CLOUD_WEB : this.c.apiUrl.replace(/\/rest-api$/, ''))).replace(/\/+$/, '');
  }
  get apiUrl() { return this.c.apiUrl; }
  private proj(path: string) { const [o, p] = splitPath(path); return '/project/' + encodeURIComponent(o) + '/' + encodeURIComponent(p); }

  private mapProject(p: Record<string, any>): ForgeProject {
    const owner = asStr(p.owner?.alias) ?? asStr(p.ownerAlias) ?? '';
    const alias = asStr(p.alias) ?? '';
    return {
      id: String(p.id ?? ''), path: owner + '/' + alias, name: String(p.title ?? alias), defaultBranch: asStr(p.defaultBranch) ?? asStr(p.workBranch),
      webUrl: owner && alias ? this.web + '/project/' + owner + '/' + alias : null, sshUrl: asStr(p.sshTransportUrl), httpUrl: asStr(p.httpTransportUrl),
      visibility: typeof p.private === 'boolean' ? (p.private ? 'private' : 'public') : null,
    };
  }

  private mapMr(path: string, m: Record<string, any>): MergeRequest {
    const title = String(m.title ?? '');
    const state = gitflicMrState(m.status);
    const iid = Number(m.localId);
    const canMerge = asBool(m.canMerge);
    return {
      iid, id: String(m.id ?? iid), title, description: String(m.description ?? ''), state, draft: isDraftTitle(title),
      sourceBranch: String(m.sourceBranch?.id ?? m.sourceBranch?.title ?? ''), targetBranch: String(m.targetBranch?.id ?? m.targetBranch?.title ?? ''),
      headSha: asStr(m.sourceBranch?.hash), author: asStr(m.createdBy?.username) ?? asStr(m.userAlias),
      webUrl: Number.isFinite(iid) ? this.web + '/project/' + path + '/merge-request/' + iid : null,
      hasConflicts: asBool(m.hasConflicts) === true || asBool(m.hasLockConflicts) === true ? true : asBool(m.hasConflicts),
      mergeable: state === 'opened' ? canMerge : false,
      createdAt: asStr(m.createdAt), updatedAt: asStr(m.updatedAt), mergeCommitSha: asStr(m.mergeCommit?.hash) ?? asStr(m.mergeCommit?.id),
    };
  }

  async whoami(): Promise<ForgeIdentity> {
    const { data } = await this.c.request<Record<string, any>>('GET', '/user/me');
    return { username: String(data?.username ?? data?.alias ?? ''), name: asStr(data?.fullName) ?? asStr(data?.name) };
  }

  async listProjects(o: ListOptions = {}): Promise<Page<ForgeProject>> {
    const { data } = await this.c.request('GET', '/project/my', { query: { q: o.search, page: Math.max(0, (o.page ?? 1) - 1), size: clamp(o.perPage) } });
    const np = nextPage(data);
    return { items: embedded(data, 'projectList').map((p) => this.mapProject(p)), nextPage: np === null ? null : np + 1 };
  }

  async getProject(path: string): Promise<ForgeProject> {
    const { data } = await this.c.request<Record<string, any>>('GET', this.proj(path));
    if (!isObj(data)) throw new ForgeError('forge.bad_response', 'project expected');
    return this.mapProject(data);
  }

  async listMergeRequests(path: string, o: ListMrOptions = {}): Promise<Page<MergeRequest>> {
    const { data } = await this.c.request('GET', this.proj(path) + '/merge-request/list', { query: { page: Math.max(0, (o.page ?? 1) - 1), size: clamp(o.perPage) } });
    const want = o.state ?? 'opened';
    const items = embedded(data, 'mergeRequestModelList').map((m) => this.mapMr(path, m)).filter((m) => want === 'all' || m.state === want || (want === 'closed' && m.state === 'locked'));
    const np = nextPage(data);
    return { items, nextPage: np === null ? null : np + 1 };
  }

  async getMergeRequest(path: string, iid: number): Promise<MergeRequest> {
    const { data } = await this.c.request<Record<string, any>>('GET', this.proj(path) + '/merge-request/' + checkIid(iid));
    if (!isObj(data)) throw new ForgeError('forge.bad_response', 'merge request expected');
    return this.mapMr(path, data);
  }

  async createMergeRequest(path: string, i: CreateMrInput): Promise<MergeRequest> {
    if (!i.sourceBranch || !i.targetBranch || !i.title.trim()) throw new ForgeError('forge.validation', 'sourceBranch, targetBranch and title are required');
    const project = await this.getProject(path);
    const title = i.draft && !isDraftTitle(i.title) ? 'Draft: ' + i.title : i.title;
    const { data } = await this.c.request<Record<string, any>>('POST', this.proj(path) + '/merge-request', { body: {
      title, description: i.description?.trim() ? i.description : title, sourceBranch: { id: i.sourceBranch }, targetBranch: { id: i.targetBranch },
      sourceProject: { id: project.id }, targetProject: { id: project.id }, squashCommit: i.squash ?? false, removeSourceBranch: i.removeSourceBranch ?? false,
      assignedUsers: [], reviewers: [], labels: [],
    } });
    if (!isObj(data)) throw new ForgeError('forge.bad_response', 'merge request expected');
    return this.mapMr(path, data);
  }

  /** Newest pipeline of the source branch whose commitId is the MR head (GitFlic lists pipelines per branch, newest first). */
  async getMergeRequestPipeline(path: string, mr: MergeRequest): Promise<PipelineInfo> {
    const none: PipelineInfo = { id: null, status: 'none', sha: null, ref: null, webUrl: null, finishedAt: null };
    if (!mr.headSha) return none;
    const { data } = await this.c.request('GET', this.proj(path) + '/cicd/pipeline', { query: { branch: mr.sourceBranch, page: 0, size: 20 } });
    const hit = embedded(data, 'restPipelineModelList')
      .filter((p) => p.commitId === mr.headSha)
      .sort((a, b) => Number(b.localId ?? 0) - Number(a.localId ?? 0))[0];
    if (!hit) return none;
    return {
      id: asStr(hit.localId) ?? asStr(hit.id), status: gitflicPipelineStatus(hit.status), sha: asStr(hit.commitId), ref: asStr(hit.ref),
      webUrl: hit.localId != null ? this.web + '/project/' + path + '/ci-cd/pipeline/' + hit.localId : null, finishedAt: asStr(hit.finishedAt),
    };
  }

  /** /merge-request/{localId}/changes; the shape is read tolerantly (list of diffs with old/new path fields). */
  async listChangedPaths(path: string, iid: number): Promise<{ paths: string[]; complete: boolean }> {
    const { data } = await this.c.request('GET', this.proj(path) + '/merge-request/' + checkIid(iid) + '/changes');
    const out = new Set<string>();
    const visit = (v: unknown, depth: number): void => {
      if (depth > 4) return;
      if (Array.isArray(v)) { for (const x of v) visit(x, depth + 1); return; }
      if (!isObj(v)) return;
      let hit = false;
      for (const k of ['oldPath', 'newPath', 'old_path', 'new_path', 'filePath', 'path']) if (typeof v[k] === 'string' && v[k]) { out.add(v[k]); hit = true; }
      if (!hit) for (const x of Object.values(v)) if (x && typeof x === 'object') visit(x, depth + 1);
    };
    visit(data, 0);
    return { paths: [...out].filter((p) => p !== '/dev/null').sort(), complete: true };
  }

  async mergeMergeRequest(path: string, iid: number, i: MergeInput): Promise<MergeRequest> {
    if (!/^[0-9a-f]{7,64}$/i.test(i.expectedSha ?? '')) throw new ForgeError('forge.validation', 'expectedSha is required');
    const cur = await this.getMergeRequest(path, iid);
    if (cur.state !== 'opened') throw new ForgeError('forge.not_mergeable', 'merge request is not open', { details: { state: cur.state } });
    if (!cur.headSha || cur.headSha.toLowerCase() !== i.expectedSha.toLowerCase()) throw new ForgeError('forge.sha_mismatch', 'source branch head moved since the gate check', { details: { headSha: cur.headSha } });
    try {
      const { data } = await this.c.request<Record<string, any>>('POST', this.proj(path) + '/merge-request/' + checkIid(iid) + '/merge', { body: {
        ...(i.commitMessage ? { commitMessage: i.commitMessage } : {}), ...(i.squash && i.commitMessage ? { squashCommitMessage: i.commitMessage } : {}),
      } });
      return isObj(data) ? this.mapMr(path, data) : await this.getMergeRequest(path, iid);
    } catch (e) {
      if (e instanceof ForgeError && (e.opts.status === 400 || e.opts.status === 405 || e.opts.status === 406 || e.opts.status === 422)) throw new ForgeError('forge.not_mergeable', e.message, { status: e.opts.status });
      throw e;
    }
  }
}

const clamp = (n: number | undefined) => Math.min(100, Math.max(1, n ?? 50));
