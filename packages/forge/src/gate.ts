/**
 * Uprava's own merge gate (GitFlic Free and GitLab CE have no server-side required approvals / pipeline gates).
 * Pure function: the API feeds it the MR and the pipeline of its head commit, then merges with gate.headSha only.
 */
import type { MergeRequest, PipelineInfo } from './types';

export type GateReason =
  | 'mr_not_open' | 'mr_draft' | 'mr_conflicts' | 'forge_not_mergeable' | 'no_head_sha'
  | 'pipeline_missing' | 'pipeline_running' | 'pipeline_failed' | 'pipeline_sha_mismatch' | 'approved_sha_mismatch' | 'target_not_allowed';

export interface GateOptions {
  /** forge.merge.require_pipeline: a successful pipeline on the exact head SHA is required. */
  requirePipeline: boolean;
  /** Head SHA frozen in an owner-approved card; the merge is refused if the MR moved since. */
  approvedSha?: string | null;
  /** Optional allowlist of target branches (empty = any). */
  targetBranches?: readonly string[];
}

export interface GateResult {
  pass: boolean;
  reasons: GateReason[];
  headSha: string | null;
  pipelineStatus: PipelineInfo['status'];
  testsGreen: boolean;
}

const RUNNING = new Set(['running', 'pending', 'created']);

export function evaluateMergeGate(mr: MergeRequest, pipeline: PipelineInfo, o: GateOptions): GateResult {
  const reasons: GateReason[] = [];
  if (mr.state !== 'opened') reasons.push('mr_not_open');
  if (mr.draft) reasons.push('mr_draft');
  if (mr.hasConflicts === true) reasons.push('mr_conflicts');
  if (mr.mergeable === false && mr.state === 'opened' && mr.hasConflicts !== true) reasons.push('forge_not_mergeable');
  if (!mr.headSha) reasons.push('no_head_sha');
  if (o.targetBranches?.length && !o.targetBranches.includes(mr.targetBranch)) reasons.push('target_not_allowed');
  const sameSha = !!mr.headSha && !!pipeline.sha && pipeline.sha.toLowerCase() === mr.headSha.toLowerCase();
  const testsGreen = pipeline.status === 'success' && sameSha;
  if (o.requirePipeline) {
    if (pipeline.status === 'none' || pipeline.status === 'unknown') reasons.push('pipeline_missing');
    else if (pipeline.sha && mr.headSha && !sameSha) reasons.push('pipeline_sha_mismatch');
    else if (RUNNING.has(pipeline.status)) reasons.push('pipeline_running');
    else if (pipeline.status !== 'success') reasons.push('pipeline_failed');
  }
  if (o.approvedSha && (!mr.headSha || o.approvedSha.toLowerCase() !== mr.headSha.toLowerCase())) reasons.push('approved_sha_mismatch');
  return { pass: reasons.length === 0, reasons, headSha: mr.headSha, pipelineStatus: pipeline.status, testsGreen };
}

/** Protected-path patterns of a repository: «dir/», «dir/**», globs with * and **, or exact paths. */
export function touchesProtected(paths: readonly string[], patterns: readonly string[]): string[] {
  const res = patterns.filter((p) => p.trim()).map((p) => {
    const x = p.trim().replace(/^\/+/, '');
    if (x.endsWith('/')) return { re: null, prefix: x };
    if (x.endsWith('/**') && !x.slice(0, -3).includes('*')) return { re: null, prefix: x.slice(0, -2) };
    if (!x.includes('*')) return { re: null, exact: x };
    const rx = x.split('**').map((seg) => seg.split('*').map((t) => t.replace(/[.+?^$()|[\]{}\\]/g, '\\$&')).join('[^/]*')).join('.*');
    return { re: new RegExp('^' + rx + '$') };
  });
  return paths.filter((f) => res.some((r) => (r.re ? r.re.test(f) : 'prefix' in r && r.prefix ? f.startsWith(r.prefix) : 'exact' in r ? f === r.exact || f.startsWith(r.exact + '/') : false)));
}
