import { describe, expect, it } from 'vitest';
import { evaluateMergeGate, touchesProtected, gitlabSignature, ipAllowed, normalizeGitflicEvent, normalizeGitlabEvent, verifyForgeWebhook, type MergeRequest, type PipelineInfo } from '../src';

const SHA = 'c'.repeat(40);
const mr = (o: Partial<MergeRequest> = {}): MergeRequest => ({ iid: 1, id: '1', title: 't', description: '', state: 'opened', draft: false, sourceBranch: 'f', targetBranch: 'main', headSha: SHA, author: null, webUrl: null, hasConflicts: false, mergeable: true, createdAt: null, updatedAt: null, mergeCommitSha: null, ...o });
const pipe = (o: Partial<PipelineInfo> = {}): PipelineInfo => ({ id: '9', status: 'success', sha: SHA, ref: 'f', webUrl: null, finishedAt: null, ...o });

describe('merge gate (Uprava-side, both forges)', () => {
  it('passes only an open, non-draft, conflict-free MR with a green pipeline on the head SHA', () => {
    expect(evaluateMergeGate(mr(), pipe(), { requirePipeline: true })).toEqual({ pass: true, reasons: [], headSha: SHA, pipelineStatus: 'success', testsGreen: true });
    expect(evaluateMergeGate(mr({ state: 'merged', mergeable: false }), pipe(), { requirePipeline: true }).reasons).toEqual(['mr_not_open']);
    expect(evaluateMergeGate(mr({ draft: true }), pipe(), { requirePipeline: true }).reasons).toEqual(['mr_draft']);
    expect(evaluateMergeGate(mr({ hasConflicts: true, mergeable: false }), pipe(), { requirePipeline: true }).reasons).toEqual(['mr_conflicts']);
    expect(evaluateMergeGate(mr({ mergeable: false }), pipe(), { requirePipeline: true }).reasons).toEqual(['forge_not_mergeable']);
    expect(evaluateMergeGate(mr({ headSha: null }), pipe({ sha: null }), { requirePipeline: true }).reasons).toContain('no_head_sha');
  });
  it('pipeline states: missing, running, failed, warning, canceled, other SHA', () => {
    const r = (p: Partial<PipelineInfo>) => evaluateMergeGate(mr(), pipe(p), { requirePipeline: true }).reasons;
    expect(r({ status: 'none', sha: null, id: null })).toEqual(['pipeline_missing']);
    expect(r({ status: 'running' })).toEqual(['pipeline_running']);
    expect(r({ status: 'pending' })).toEqual(['pipeline_running']);
    expect(r({ status: 'failed' })).toEqual(['pipeline_failed']);
    expect(r({ status: 'warning' })).toEqual(['pipeline_failed']);
    expect(r({ status: 'canceled' })).toEqual(['pipeline_failed']);
    expect(r({ sha: 'd'.repeat(40) })).toEqual(['pipeline_sha_mismatch']);
    expect(evaluateMergeGate(mr(), pipe({ status: 'none', sha: null }), { requirePipeline: false })).toMatchObject({ pass: true, testsGreen: false });
  });
  it('approved SHA and target branch allowlist', () => {
    expect(evaluateMergeGate(mr(), pipe(), { requirePipeline: true, approvedSha: SHA }).pass).toBe(true);
    expect(evaluateMergeGate(mr(), pipe(), { requirePipeline: true, approvedSha: 'e'.repeat(40) }).reasons).toEqual(['approved_sha_mismatch']);
    expect(evaluateMergeGate(mr(), pipe(), { requirePipeline: true, targetBranches: ['release'] }).reasons).toEqual(['target_not_allowed']);
  });
});

describe('protected paths', () => {
  it('matches dir prefixes, /** suffixes, globs and exact files', () => {
    const files = ['db/migrations/007_forge.sql', 'opa/policies/authz.rego', 'src/a.ts', 'deploy/core/Caddyfile', 'README.md', 'src/deep/x.rego'];
    expect(touchesProtected(files, ['db/migrations/'])).toEqual(['db/migrations/007_forge.sql']);
    expect(touchesProtected(files, ['opa/**'])).toEqual(['opa/policies/authz.rego']);
    expect(touchesProtected(files, ['**/*.rego'])).toEqual(['opa/policies/authz.rego', 'src/deep/x.rego']);
    expect(touchesProtected(files, ['deploy'])).toEqual(['deploy/core/Caddyfile']);
    expect(touchesProtected(files, ['README.md', ' '])).toEqual(['README.md']);
    expect(touchesProtected(files, [])).toEqual([]);
  });
});

describe('webhook verification', () => {
  const now = new Date('2026-12-17T12:00:00Z');
  const ts = String(Math.floor(now.getTime() / 1000));
  const key = 'whsec_' + Buffer.from('signing-key-32-bytes-long-000000').toString('base64');
  const body = JSON.stringify({ object_kind: 'merge_request' });

  it('GitLab signing token: valid HMAC, wrong HMAC, stale timestamp, missing headers', () => {
    const sig = gitlabSignature(key, 'msg-1', ts, body);
    expect(verifyForgeWebhook({ kind: 'gitlab', headers: { 'webhook-id': 'msg-1', 'webhook-timestamp': ts, 'webhook-signature': 'v1,AAAA ' + sig }, rawBody: body, signingKey: key, now })).toEqual({ valid: true, method: 'hmac', deliveryId: 'msg-1' });
    expect(verifyForgeWebhook({ kind: 'gitlab', headers: { 'webhook-id': 'msg-1', 'webhook-timestamp': ts, 'webhook-signature': sig }, rawBody: body + ' ', signingKey: key, now })).toEqual({ valid: false, reason: 'bad_signature' });
    expect(verifyForgeWebhook({ kind: 'gitlab', headers: { 'webhook-id': 'msg-1', 'webhook-timestamp': String(Number(ts) - 3600), 'webhook-signature': sig }, rawBody: body, signingKey: key, now, toleranceS: 300 })).toEqual({ valid: false, reason: 'stale_timestamp' });
    // with a signing key configured, a plain X-Gitlab-Token is not enough
    expect(verifyForgeWebhook({ kind: 'gitlab', headers: { 'x-gitlab-token': 's3' }, rawBody: body, signingKey: key, secret: 's3', now })).toEqual({ valid: false, reason: 'missing_token' });
  });
  it('GitLab secret token and GitFlic secret header; fail closed without a secret', () => {
    expect(verifyForgeWebhook({ kind: 'gitlab', headers: { 'x-gitlab-token': 's3', 'x-gitlab-event-uuid': 'u-1' }, rawBody: body, secret: 's3', now })).toEqual({ valid: true, method: 'token', deliveryId: 'u-1' });
    expect(verifyForgeWebhook({ kind: 'gitlab', headers: { 'x-gitlab-token': 's4' }, rawBody: body, secret: 's3', now })).toEqual({ valid: false, reason: 'bad_token' });
    expect(verifyForgeWebhook({ kind: 'gitlab', headers: {}, rawBody: body, now })).toEqual({ valid: false, reason: 'no_secret_configured' });
    const good = verifyForgeWebhook({ kind: 'gitflic', headers: { 'gitflic-webhook-secret': 'gf' }, rawBody: body, secret: 'gf', now });
    expect(good).toMatchObject({ valid: true, method: 'token' });
    expect(good.valid && good.deliveryId.startsWith('sha256:')).toBe(true);
    expect(verifyForgeWebhook({ kind: 'gitflic', headers: {}, rawBody: body, secret: 'gf', now })).toEqual({ valid: false, reason: 'missing_token' });
    expect(verifyForgeWebhook({ kind: 'gitflic', headers: { 'gitflic-webhook-secret': 'gf' }, rawBody: body, now })).toEqual({ valid: false, reason: 'no_secret_configured' });
  });
  it('source IP allowlist (IPv4/IPv6 CIDR, mapped addresses, malformed list)', () => {
    expect(ipAllowed('10.0.5.7', ['10.0.0.0/16'])).toBe(true);
    expect(ipAllowed('::ffff:10.0.5.7', ['10.0.0.0/16'])).toBe(true);
    expect(ipAllowed('10.1.0.1', ['10.0.0.0/16'])).toBe(false);
    expect(ipAllowed('2001:db8::1', ['2001:db8::/32'])).toBe(true);
    expect(ipAllowed(null, ['10.0.0.0/8'])).toBe(false);
    expect(ipAllowed('1.2.3.4', [])).toBe(true);
    expect(ipAllowed('1.2.3.4', ['10.0.0.0/33'])).toBeNull();
    expect(verifyForgeWebhook({ kind: 'gitflic', headers: { 'gitflic-webhook-secret': 'gf' }, rawBody: body, secret: 'gf', remoteIp: '8.8.8.8', allowlist: ['192.168.33.0/24'], now })).toEqual({ valid: false, reason: 'ip_not_allowed' });
    expect(verifyForgeWebhook({ kind: 'gitflic', headers: { 'gitflic-webhook-secret': 'gf' }, rawBody: body, secret: 'gf', remoteIp: '192.168.33.215', allowlist: ['192.168.33.0/24'], now }).valid).toBe(true);
  });
});

describe('event normalisation', () => {
  it('GitLab merge request, pipeline and push hooks', () => {
    expect(normalizeGitlabEvent('Merge Request Hook', { object_kind: 'merge_request', project: { path_with_namespace: 'akvilon/crm' }, object_attributes: { iid: 7, action: 'update', last_commit: { id: SHA }, source_branch: 'f', target_branch: 'main' } }))
      .toEqual({ kind: 'merge_request', action: 'updated', projectPath: 'akvilon/crm', iid: 7, headSha: SHA, sourceBranch: 'f', targetBranch: 'main' });
    expect(normalizeGitlabEvent('Pipeline Hook', { object_kind: 'pipeline', project: { path_with_namespace: 'a/b' }, object_attributes: { id: 31, status: 'success', sha: SHA, ref: 'f' }, merge_request: { iid: 7 } }))
      .toEqual({ kind: 'pipeline', status: 'success', projectPath: 'a/b', pipelineId: '31', sha: SHA, ref: 'f', mrIid: 7 });
    expect(normalizeGitlabEvent('Push Hook', { object_kind: 'push', ref: 'refs/heads/main', after: SHA, project: { path_with_namespace: 'a/b' } })).toEqual({ kind: 'push', projectPath: 'a/b', ref: 'refs/heads/main', after: SHA });
    expect(normalizeGitlabEvent('Note Hook', { object_kind: 'note' })).toMatchObject({ kind: 'other', name: 'note' });
  });
  it('GitFlic MR, pipeline, test and branch events', () => {
    const project = { owner_alias: 'mvoevodskiy', alias: 'uprava' };
    expect(normalizeGitflicEvent({ action: 'MERGE_REQUEST_CREATE', project, merge_request: { local_id: '3', source_commit: SHA, source_branch: 'f', target_branch: 'main' } }))
      .toEqual({ kind: 'merge_request', action: 'opened', projectPath: 'mvoevodskiy/uprava', iid: 3, headSha: SHA, sourceBranch: 'f', targetBranch: 'main' });
    expect(normalizeGitflicEvent({ action: 'MERGE', project, merge_request: { local_id: 3 } })).toMatchObject({ kind: 'merge_request', action: 'merged' });
    expect(normalizeGitflicEvent({ action: 'PIPELINE_FAIL', project, pipeline: { local_id: 2, commit_id: SHA, ref: 'refs/heads/develop' } }))
      .toEqual({ kind: 'pipeline', status: 'failed', projectPath: 'mvoevodskiy/uprava', pipelineId: '2', sha: SHA, ref: 'develop', mrIid: null });
    expect(normalizeGitflicEvent({ action: 'BRANCH_UPDATE', project, push: { before: 'a'.repeat(40), after: SHA, ref: 'refs/heads/feat/smoke' } }))
      .toEqual({ kind: 'push', projectPath: 'mvoevodskiy/uprava', ref: 'feat/smoke', after: SHA });
    expect(normalizeGitflicEvent({ action: 'TEST_WEBHOOK', project_id: 'x' })).toEqual({ kind: 'test', projectPath: null });
    expect(normalizeGitflicEvent({ action: 'ISSUE_CREATE', project })).toMatchObject({ kind: 'other', name: 'ISSUE_CREATE' });
  });
});
