/**
 * Unified forge port (decision 2026-12-17): GitFlic (cloud + Self-Hosted) and GitLab (CE / Self-Hosted) behind one interface.
 * Neither GitFlic Free nor GitLab CE enforces required MR approvals or a green-pipeline merge gate on the server,
 * so Uprava evaluates the gate itself (see gate.ts) and merges only with the exact head SHA it checked.
 */

/** Forge family; per-installation hosting values map onto it (see forgeKindOf). */
export type ForgeKind = 'gitflic' | 'gitlab';
/** Hosting values the adapters serve (legacy aliases gitflic / gitlab resolve to gitflic_cloud / gitlab_self_hosted). */
export type ForgeHosting = 'gitflic_cloud' | 'gitflic_self_hosted' | 'gitlab_self_hosted';

export interface ForgeProject {
  /** Forge-native id (GitLab numeric id as string, GitFlic UUID). */
  id: string;
  /** owner/name (GitLab: path_with_namespace; GitFlic: ownerAlias/projectAlias). */
  path: string;
  name: string;
  defaultBranch: string | null;
  webUrl: string | null;
  sshUrl: string | null;
  httpUrl: string | null;
  visibility: 'private' | 'internal' | 'public' | null;
}

export type MrState = 'opened' | 'merged' | 'closed' | 'locked';

export interface MergeRequest {
  /** Project-local number (GitLab iid, GitFlic localId). */
  iid: number;
  id: string;
  title: string;
  description: string;
  state: MrState;
  draft: boolean;
  sourceBranch: string;
  targetBranch: string;
  /** Head commit of the source branch; the merge is pinned to it. */
  headSha: string | null;
  author: string | null;
  webUrl: string | null;
  /** null = the forge has not computed it yet. */
  hasConflicts: boolean | null;
  /** Forge-side opinion (GitLab detailed_merge_status, GitFlic canMerge); null = still checking / unknown. */
  mergeable: boolean | null;
  createdAt: string | null;
  updatedAt: string | null;
  mergeCommitSha: string | null;
}

export type PipelineStatus =
  | 'success' | 'failed' | 'running' | 'pending' | 'created' | 'canceled' | 'skipped' | 'manual' | 'warning' | 'none' | 'unknown';
export const PIPELINE_STATUSES: readonly PipelineStatus[] = ['success', 'failed', 'running', 'pending', 'created', 'canceled', 'skipped', 'manual', 'warning', 'none', 'unknown'];

export interface PipelineInfo {
  /** null when there is no pipeline for the head commit. */
  id: string | null;
  status: PipelineStatus;
  sha: string | null;
  ref: string | null;
  webUrl: string | null;
  finishedAt: string | null;
}

export interface Page<T> { items: T[]; nextPage: number | null }
export interface ListOptions { page?: number; perPage?: number; search?: string }
export interface ListMrOptions { state?: 'opened' | 'merged' | 'closed' | 'all'; page?: number; perPage?: number }

export interface CreateMrInput {
  sourceBranch: string;
  targetBranch: string;
  title: string;
  description?: string;
  removeSourceBranch?: boolean;
  squash?: boolean;
  /** GitLab: «Draft:» prefix; GitFlic has no draft flag, the same prefix is used and recognised. */
  draft?: boolean;
}

export interface MergeInput {
  /** The head SHA that passed the gate (and, when needed, that the owner approved). Required. */
  expectedSha: string;
  squash?: boolean;
  removeSourceBranch?: boolean;
  commitMessage?: string;
}

export interface ForgeIdentity { username: string; name: string | null }

export interface ForgePort {
  readonly kind: ForgeKind;
  readonly hosting: ForgeHosting;
  /** Normalised REST API root actually used (for diagnostics; never contains credentials). */
  readonly apiUrl: string;
  whoami(): Promise<ForgeIdentity>;
  listProjects(o?: ListOptions): Promise<Page<ForgeProject>>;
  getProject(path: string): Promise<ForgeProject>;
  listMergeRequests(path: string, o?: ListMrOptions): Promise<Page<MergeRequest>>;
  getMergeRequest(path: string, iid: number): Promise<MergeRequest>;
  createMergeRequest(path: string, input: CreateMrInput): Promise<MergeRequest>;
  /** CI status of the MR head commit (status «none» when no pipeline ran for that exact SHA). */
  getMergeRequestPipeline(path: string, mr: MergeRequest): Promise<PipelineInfo>;
  /** Files touched by the MR (for protected-path checks). complete=false when the forge truncated the list. */
  listChangedPaths(path: string, iid: number): Promise<{ paths: string[]; complete: boolean }>;
  /** Merges only if the head is still expectedSha (GitLab: server-side sha guard; GitFlic: re-read right before the call). */
  mergeMergeRequest(path: string, iid: number, input: MergeInput): Promise<MergeRequest>;
}

export type ForgeErrorCode =
  | 'forge.not_configured' | 'forge.unsupported' | 'forge.auth' | 'forge.forbidden' | 'forge.not_found' | 'forge.conflict'
  | 'forge.validation' | 'forge.rate_limited' | 'forge.unavailable' | 'forge.timeout' | 'forge.network' | 'forge.bad_response'
  | 'forge.sha_mismatch' | 'forge.not_mergeable' | 'forge.gate_failed';

export class ForgeError extends Error {
  constructor(readonly code: ForgeErrorCode, message: string, readonly opts: { status?: number; retryable?: boolean; details?: Record<string, unknown> } = {}) {
    super(message);
    this.name = 'ForgeError';
  }
}

/** Observer for every HTTP call (audit). Never receives tokens or bodies. */
export interface ForgeCallEvent { forge: ForgeKind; method: string; path: string; status: number | null; success: boolean; durationMs: number; errorCode?: ForgeErrorCode }
export type ForgeCallObserver = (e: ForgeCallEvent) => void | Promise<void>;
