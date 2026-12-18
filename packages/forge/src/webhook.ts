/**
 * Incoming forge webhooks: verification (fail closed) and normalisation to one event shape.
 *  - GitLab: signing token (HMAC-SHA256, headers webhook-id / webhook-timestamp / webhook-signature «v1,<base64>»,
 *    GitLab 19.0+) preferred; secret token in X-Gitlab-Token as fallback.
 *  - GitFlic: secret in the Gitflic-Webhook-Secret header (no signature exists), plus an optional source-IP allowlist.
 * Both: optional CIDR allowlist for the sender address. All comparisons are constant-time.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { BlockList, isIP } from 'node:net';
import { gitflicPipelineStatus } from './gitflic';
import { gitlabPipelineStatus } from './gitlab';
import type { ForgeKind, PipelineStatus } from './types';

export type WebhookRejectReason = 'no_secret_configured' | 'ip_not_allowed' | 'missing_token' | 'bad_token' | 'bad_signature' | 'stale_timestamp' | 'bad_allowlist';
export type WebhookVerdict = { valid: true; method: 'hmac' | 'token'; deliveryId: string } | { valid: false; reason: WebhookRejectReason };

export interface WebhookVerifyInput {
  kind: ForgeKind;
  /** Header names in lower case. */
  headers: Record<string, string | undefined>;
  rawBody: string;
  /** GitLab X-Gitlab-Token / GitFlic Gitflic-Webhook-Secret value. */
  secret?: string | null;
  /** GitLab signing token (whsec_<base64>). */
  signingKey?: string | null;
  remoteIp?: string | null;
  /** CIDRs or single addresses; empty = no IP restriction. */
  allowlist?: readonly string[];
  now: Date;
  /** Max age of webhook-timestamp, seconds. */
  toleranceS?: number;
}

const eq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** Parses CIDR / single-address entries; returns null when an entry is malformed. */
export function buildAllowlist(entries: readonly string[]): BlockList | null {
  const bl = new BlockList();
  for (const raw of entries) {
    const e = raw.trim(); if (!e) continue;
    const [addr, bits] = e.split('/');
    const fam = isIP(addr ?? '');
    if (!fam) return null;
    const type = fam === 6 ? 'ipv6' : 'ipv4';
    if (bits === undefined) bl.addAddress(addr!, type);
    else { const n = Number(bits); if (!Number.isInteger(n) || n < 0 || n > (fam === 6 ? 128 : 32)) return null; bl.addSubnet(addr!, n, type); }
  }
  return bl;
}

export function ipAllowed(ip: string | null | undefined, entries: readonly string[]): boolean | null {
  const list = entries.filter((e) => e.trim());
  if (!list.length) return true;
  const bl = buildAllowlist(list);
  if (!bl) return null;
  if (!ip) return false;
  const v = ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
  const fam = isIP(v);
  return fam ? bl.check(v, fam === 6 ? 'ipv6' : 'ipv4') : false;
}

/** Standard-webhooks style signature used by GitLab signing tokens. */
export function gitlabSignature(signingKey: string, id: string, ts: string, body: string): string {
  const key = signingKey.startsWith('whsec_') ? Buffer.from(signingKey.slice(6), 'base64') : Buffer.from(signingKey, 'utf8');
  return 'v1,' + createHmac('sha256', key).update(id + '.' + ts + '.' + body).digest('base64');
}

export function verifyForgeWebhook(i: WebhookVerifyInput): WebhookVerdict {
  const h = i.headers;
  const allowed = ipAllowed(i.remoteIp, i.allowlist ?? []);
  if (allowed === null) return { valid: false, reason: 'bad_allowlist' };
  if (!allowed) return { valid: false, reason: 'ip_not_allowed' };
  const bodyId = 'sha256:' + createHash('sha256').update(i.rawBody).digest('hex');
  if (i.kind === 'gitlab') {
    const deliveryId = h['webhook-id'] || h['x-gitlab-webhook-uuid'] || h['x-gitlab-event-uuid'] || h['idempotency-key'] || bodyId;
    if (i.signingKey) {
      const id = h['webhook-id'], ts = h['webhook-timestamp'], sig = h['webhook-signature'];
      if (!id || !ts || !sig) return { valid: false, reason: 'missing_token' };
      const tsN = Number(ts);
      if (!Number.isFinite(tsN) || Math.abs(i.now.getTime() / 1000 - tsN) > (i.toleranceS ?? 300)) return { valid: false, reason: 'stale_timestamp' };
      const expected = gitlabSignature(i.signingKey, id, ts, i.rawBody);
      return sig.split(' ').some((s) => eq(s.trim(), expected)) ? { valid: true, method: 'hmac', deliveryId } : { valid: false, reason: 'bad_signature' };
    }
    if (!i.secret) return { valid: false, reason: 'no_secret_configured' };
    const tok = h['x-gitlab-token'];
    if (!tok) return { valid: false, reason: 'missing_token' };
    return eq(tok, i.secret) ? { valid: true, method: 'token', deliveryId } : { valid: false, reason: 'bad_token' };
  }
  if (!i.secret) return { valid: false, reason: 'no_secret_configured' };
  const tok = h['gitflic-webhook-secret'];
  if (!tok) return { valid: false, reason: 'missing_token' };
  return eq(tok, i.secret) ? { valid: true, method: 'token', deliveryId: bodyId } : { valid: false, reason: 'bad_token' };
}

export type MrAction = 'opened' | 'updated' | 'approved' | 'unapproved' | 'merged' | 'closed' | 'reopened' | 'other';
export type ForgeEvent =
  | { kind: 'merge_request'; action: MrAction; projectPath: string | null; iid: number | null; headSha: string | null; sourceBranch: string | null; targetBranch: string | null }
  | { kind: 'pipeline'; status: PipelineStatus; projectPath: string | null; pipelineId: string | null; sha: string | null; ref: string | null; mrIid: number | null }
  | { kind: 'push'; projectPath: string | null; ref: string | null; after: string | null }
  | { kind: 'test'; projectPath: string | null }
  | { kind: 'other'; projectPath: string | null; name: string };

const s = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null);
const n = (v: unknown): number | null => { const x = Number(v); return v != null && v !== '' && Number.isSafeInteger(x) ? x : null; };
const o = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {});

const GITLAB_MR_ACTION: Record<string, MrAction> = { open: 'opened', update: 'updated', approved: 'approved', approval: 'approved', unapproved: 'unapproved', unapproval: 'unapproved', merge: 'merged', close: 'closed', reopen: 'reopened' };

export function normalizeGitlabEvent(eventHeader: string | undefined, payload: unknown): ForgeEvent {
  const p = o(payload);
  const kind = s(p.object_kind) ?? '';
  const projectPath = s(o(p.project).path_with_namespace);
  const a = o(p.object_attributes);
  if (kind === 'merge_request') {
    return { kind: 'merge_request', action: GITLAB_MR_ACTION[s(a.action) ?? ''] ?? 'other', projectPath, iid: n(a.iid), headSha: s(o(a.last_commit).id), sourceBranch: s(a.source_branch), targetBranch: s(a.target_branch) };
  }
  if (kind === 'pipeline') {
    return { kind: 'pipeline', status: gitlabPipelineStatus(a.status), projectPath, pipelineId: s(a.id), sha: s(a.sha), ref: s(a.ref), mrIid: n(o(p.merge_request).iid) };
  }
  if (kind === 'push') return { kind: 'push', projectPath, ref: s(p.ref), after: s(p.after) };
  return { kind: 'other', projectPath, name: kind || eventHeader || 'unknown' };
}

const GITFLIC_MR_ACTION: Record<string, MrAction> = { MERGE_REQUEST_CREATE: 'opened', MERGE_REQUEST_UPDATE: 'updated', MERGE_REQUEST_ACCEPT: 'approved', MERGE_REQUEST_CLOSE: 'closed', MERGE_REQUEST_CANCEL: 'closed', MERGE: 'merged' };
const GITFLIC_PIPE: Record<string, PipelineStatus> = { PIPELINE_NEW: 'created', PIPELINE_SUCCESS: 'success', PIPELINE_FAIL: 'failed', PIPELINE_WARNING: 'warning' };

export function normalizeGitflicEvent(payload: unknown): ForgeEvent {
  const p = o(payload);
  const action = s(p.action) ?? '';
  const pr = o(p.project);
  const projectPath = s(pr.owner_alias) && s(pr.alias) ? pr.owner_alias + '/' + pr.alias : null;
  if (action === 'TEST_WEBHOOK') return { kind: 'test', projectPath };
  if (action in GITFLIC_MR_ACTION) {
    const m = o(p.merge_request);
    return { kind: 'merge_request', action: GITFLIC_MR_ACTION[action]!, projectPath, iid: n(m.local_id), headSha: s(m.source_commit), sourceBranch: s(m.source_branch), targetBranch: s(m.target_branch) };
  }
  if (action in GITFLIC_PIPE) {
    const pl = o(p.pipeline);
    const ref = s(pl.ref);
    return { kind: 'pipeline', status: GITFLIC_PIPE[action] ?? gitflicPipelineStatus(pl.status), projectPath, pipelineId: s(pl.local_id) ?? s(pl.id), sha: s(pl.commit_id) ?? s(o(pl.commit).id), ref: ref?.replace(/^refs\/heads\//, '') ?? null, mrIid: null };
  }
  if (action === 'BRANCH_UPDATE' || action === 'BRANCH_CREATE' || action === 'PUSH') {
    const b = o(p.branch);
    const push = o(p.push);
    const rawRef = s(push.ref) ?? s(b.title) ?? s(b.name) ?? s(p.ref);
    return { kind: 'push', projectPath, ref: rawRef?.replace(/^refs\/heads\//, '') ?? null, after: s(push.after) ?? s(b.hash) ?? s(p.after) ?? s(o(p.commit).id) };
  }
  return { kind: 'other', projectPath, name: action || 'unknown' };
}

export function normalizeForgeEvent(kind: ForgeKind, headers: Record<string, string | undefined>, payload: unknown): ForgeEvent {
  return kind === 'gitlab' ? normalizeGitlabEvent(headers['x-gitlab-event'], payload) : normalizeGitflicEvent(payload);
}
