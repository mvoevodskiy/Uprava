import { describe, expect, it } from 'vitest';
import { GitLabAdapter, gitlabApiUrl, createForgePort, evaluateMergeGate, ForgeError, HttpTransportError } from '../src';
import { fakeTransport } from './fake';

const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const mrJson = (over: Record<string, unknown> = {}) => ({
  id: 901, iid: 7, title: 'Feature', description: 'd', state: 'opened', draft: false, source_branch: 'feat', target_branch: 'main', sha: HEAD,
  author: { username: 'agent-cto' }, web_url: 'https://gitlab.corp.local:8443/akvilon/crm/-/merge_requests/7', has_conflicts: false,
  detailed_merge_status: 'mergeable', created_at: '2026-12-17T10:00:00Z', updated_at: '2026-12-17T11:00:00Z', merge_commit_sha: null, ...over,
});
const base = 'https://gitlab.corp.local:8443/gitlab';
const mk = (routes: Parameters<typeof fakeTransport>[0], token: string | null = 'glpat-test') => {
  const f = fakeTransport(routes);
  const events: unknown[] = [];
  const a = new GitLabAdapter({ apiUrl: gitlabApiUrl(base), token: () => token ?? undefined, transport: f.transport, onCall: (e) => { events.push(e); }, tls: () => ({ ca: 'PEM-CA' }) });
  return { a, ...f, events };
};

describe('GitLab adapter', () => {
  it('derives the API root from a self-hosted base URL with port and path prefix', () => {
    expect(gitlabApiUrl('https://gitlab.corp.local:8443/gitlab/')).toBe('https://gitlab.corp.local:8443/gitlab/api/v4');
    expect(gitlabApiUrl('https://g.local/api/v4')).toBe('https://g.local/api/v4');
  });

  it('gets a project by encoded path with PRIVATE-TOKEN and the custom CA', async () => {
    const { a, calls, events } = mk([{ method: 'GET', path: /\/projects\/akvilon%2Fcrm$/, reply: () => ({ json: { id: 42, path_with_namespace: 'akvilon/crm', name: 'crm', default_branch: 'main', web_url: 'w', ssh_url_to_repo: 'ssh://git@gitlab.corp.local:2222/akvilon/crm.git', http_url_to_repo: 'h', visibility: 'private' } }) }]);
    const p = await a.getProject('akvilon/crm');
    expect(p).toMatchObject({ id: '42', path: 'akvilon/crm', defaultBranch: 'main', visibility: 'private', sshUrl: 'ssh://git@gitlab.corp.local:2222/akvilon/crm.git' });
    expect(calls[0]!.url.toString()).toBe('https://gitlab.corp.local:8443/gitlab/api/v4/projects/akvilon%2Fcrm');
    expect(calls[0]!.headers['private-token']).toBe('glpat-test');
    expect(calls[0]!.tls?.ca).toBe('PEM-CA');
    expect(JSON.stringify(events)).not.toContain('glpat-test');
  });

  it('lists projects and merge requests with pagination from x-next-page', async () => {
    const { a, calls } = mk([
      { method: 'GET', path: /\/projects$/, reply: () => ({ json: [{ id: 1, path_with_namespace: 'g/a', name: 'a' }], headers: { 'x-next-page': '2' } }) },
      { method: 'GET', path: /\/merge_requests$/, reply: () => ({ json: [mrJson(), mrJson({ iid: 8, draft: true })], headers: { 'x-next-page': '' } }) },
    ]);
    const ps = await a.listProjects({ search: 'a', perPage: 500 });
    expect(ps.nextPage).toBe(2);
    expect(calls[0]!.url.searchParams.get('per_page')).toBe('100');
    expect(calls[0]!.url.searchParams.get('membership')).toBe('true');
    const mrs = await a.listMergeRequests('g/a');
    expect(mrs.items.map((m) => [m.iid, m.draft])).toEqual([[7, false], [8, true]]);
    expect(mrs.nextPage).toBeNull();
    expect(calls[1]!.url.searchParams.get('state')).toBe('opened');
  });

  it('maps MR fields and mergeability states', async () => {
    const { a } = mk([{ method: 'GET', path: /\/merge_requests\/(\d+)$/, reply: (_r, m) => ({ json: m[1] === '7' ? mrJson() : mrJson({ iid: 9, detailed_merge_status: 'checking', has_conflicts: null, work_in_progress: true, draft: undefined }) }) }]);
    const mr = await a.getMergeRequest('akvilon/crm', 7);
    expect(mr).toMatchObject({ iid: 7, state: 'opened', headSha: HEAD, mergeable: true, hasConflicts: false, author: 'agent-cto', sourceBranch: 'feat', targetBranch: 'main' });
    const pending = await a.getMergeRequest('akvilon/crm', 9);
    expect(pending).toMatchObject({ mergeable: null, hasConflicts: null, draft: true });
  });

  it('creates a MR (draft prefix) and maps 409 «already exists» to forge.conflict', async () => {
    let n = 0;
    const { a, calls } = mk([{ method: 'POST', path: /\/merge_requests$/, reply: (r) => (n++ === 0 ? { status: 201, json: mrJson({ title: JSON.parse(r.body!).title }) } : { status: 409, json: { message: ['Another open merge request already exists for this source branch: !7'] } }) }]);
    const mr = await a.createMergeRequest('akvilon/crm', { sourceBranch: 'feat', targetBranch: 'main', title: 'Feature', draft: true, removeSourceBranch: true });
    expect(mr.title).toBe('Draft: Feature');
    expect(JSON.parse(calls[0]!.body!)).toMatchObject({ source_branch: 'feat', target_branch: 'main', remove_source_branch: true });
    await expect(a.createMergeRequest('akvilon/crm', { sourceBranch: 'feat', targetBranch: 'main', title: 'Feature' })).rejects.toMatchObject({ code: 'forge.conflict', opts: { status: 409 } });
  });

  it('pipeline: head_pipeline for the exact head SHA, else the MR pipelines list, else none', async () => {
    const mr = { ...(await mk([{ method: 'GET', path: /\/merge_requests\/7$/, reply: () => ({ json: mrJson() }) }]).a.getMergeRequest('g/a', 7)) };
    const one = mk([{ method: 'GET', path: /\/merge_requests\/7$/, reply: () => ({ json: mrJson({ head_pipeline: { id: 55, sha: HEAD, status: 'success', ref: 'feat', web_url: 'p55' } }) }) }]);
    expect(await one.a.getMergeRequestPipeline('g/a', mr)).toMatchObject({ id: '55', status: 'success', sha: HEAD });
    const two = mk([
      { method: 'GET', path: /\/merge_requests\/7$/, reply: () => ({ json: mrJson({ head_pipeline: { id: 54, sha: 'old', status: 'success' } }) }) },
      { method: 'GET', path: /\/merge_requests\/7\/pipelines$/, reply: () => ({ json: [{ id: 56, sha: HEAD, status: 'running' }, { id: 54, sha: 'old', status: 'success' }] }) },
    ]);
    expect(await two.a.getMergeRequestPipeline('g/a', mr)).toMatchObject({ id: '56', status: 'running' });
    const none = mk([
      { method: 'GET', path: /\/merge_requests\/7$/, reply: () => ({ json: mrJson({ head_pipeline: null }) }) },
      { method: 'GET', path: /\/merge_requests\/7\/pipelines$/, reply: () => ({ json: [] }) },
    ]);
    expect((await none.a.getMergeRequestPipeline('g/a', mr)).status).toBe('none');
  });

  it('merge pins the SHA server-side; 409 → forge.sha_mismatch, 405/406 → forge.not_mergeable', async () => {
    let status = 200;
    const { a, calls } = mk([{ method: 'PUT', path: /\/merge_requests\/7\/merge$/, reply: () => (status === 200 ? { json: mrJson({ state: 'merged', merge_commit_sha: 'f'.repeat(40) }) } : { status, json: { message: 'nope' } }) }]);
    const m = await a.mergeMergeRequest('g/a', 7, { expectedSha: HEAD, squash: true, removeSourceBranch: true, commitMessage: 'Merge !7' });
    expect(m).toMatchObject({ state: 'merged', mergeable: false, mergeCommitSha: 'f'.repeat(40) });
    expect(JSON.parse(calls[0]!.body!)).toEqual({ sha: HEAD, squash: true, should_remove_source_branch: true, merge_commit_message: 'Merge !7' });
    status = 409; await expect(a.mergeMergeRequest('g/a', 7, { expectedSha: HEAD })).rejects.toMatchObject({ code: 'forge.sha_mismatch' });
    status = 405; await expect(a.mergeMergeRequest('g/a', 7, { expectedSha: HEAD })).rejects.toMatchObject({ code: 'forge.not_mergeable' });
    status = 406; await expect(a.mergeMergeRequest('g/a', 7, { expectedSha: HEAD })).rejects.toMatchObject({ code: 'forge.not_mergeable' });
    await expect(a.mergeMergeRequest('g/a', 7, { expectedSha: '' })).rejects.toMatchObject({ code: 'forge.validation' });
  });

  it('maps auth, rate limit, server, timeout and network errors; no token → not_configured', async () => {
    for (const [status, code] of [[401, 'forge.auth'], [403, 'forge.forbidden'], [404, 'forge.not_found'], [429, 'forge.rate_limited'], [502, 'forge.unavailable']] as const) {
      const { a } = mk([{ method: 'GET', path: /\/user$/, reply: () => ({ status, json: { message: 'x' } }) }]);
      await expect(a.whoami()).rejects.toMatchObject({ code, opts: { status } });
    }
    const timeout = new GitLabAdapter({ apiUrl: gitlabApiUrl(base), token: () => 't', transport: async () => { throw new HttpTransportError('timeout', 'slow'); } });
    await expect(timeout.whoami()).rejects.toMatchObject({ code: 'forge.timeout', opts: { retryable: true } });
    const net = new GitLabAdapter({ apiUrl: gitlabApiUrl(base), token: () => 't', transport: async () => { throw new HttpTransportError('network', 'ECONNREFUSED'); } });
    await expect(net.whoami()).rejects.toMatchObject({ code: 'forge.network' });
    const { a, calls } = mk([], null);
    await expect(a.whoami()).rejects.toBeInstanceOf(ForgeError);
    await expect(a.whoami()).rejects.toMatchObject({ code: 'forge.not_configured' });
    expect(calls).toHaveLength(0);
    const bad = mk([{ method: 'GET', path: /\/user$/, reply: () => ({ body: '<html>' }) }]);
    await expect(bad.a.whoami()).rejects.toMatchObject({ code: 'forge.bad_response' });
  });

  it('changed paths: paged /diffs, old and new paths', async () => {
    const { a, calls } = mk([{ method: 'GET', path: /\/merge_requests\/7\/diffs$/, reply: (r) => (r.url.searchParams.get('page') === '1'
      ? { json: [{ old_path: 'a.ts', new_path: 'a.ts' }, { old_path: 'db/old.sql', new_path: 'src/moved.sql' }], headers: { 'x-next-page': '2' } }
      : { json: [{ old_path: 'z.md', new_path: 'z.md' }], headers: { 'x-next-page': '' } }) }]);
    expect(await a.listChangedPaths('g/a', 7)).toEqual({ paths: ['a.ts', 'db/old.sql', 'src/moved.sql', 'z.md'], complete: true });
    expect(calls).toHaveLength(2);
  });

  it('rejects bad project paths and MR numbers before calling the forge', async () => {
    const { a, calls } = mk([]);
    await expect(a.getProject('../etc')).rejects.toMatchObject({ code: 'forge.validation' });
    await expect(a.getMergeRequest('g/a', 0)).rejects.toMatchObject({ code: 'forge.validation' });
    expect(calls).toHaveLength(0);
    expect(() => new GitLabAdapter({ apiUrl: 'https://u:p@g.local/api/v4', token: () => 't' })).toThrow(/credentials/);
  });

  it('end-to-end gate with createForgePort: green pipeline passes, a newer push fails', async () => {
    const f = fakeTransport([
      { method: 'GET', path: /\/merge_requests\/7$/, reply: () => ({ json: mrJson({ head_pipeline: { id: 60, sha: HEAD, status: 'success' } }) }) },
    ]);
    const port = createForgePort({ hosting: 'gitlab', baseUrl: base, apiUrl: null, projectPath: 'akvilon/crm', tokenRef: 'vault://gl', caRef: null }, { resolveSecret: (r) => (r === 'vault://gl' ? 'tok' : undefined), transport: f.transport });
    expect(port.kind).toBe('gitlab');
    const mr = await port.getMergeRequest('akvilon/crm', 7);
    const pipe = await port.getMergeRequestPipeline('akvilon/crm', mr);
    expect(evaluateMergeGate(mr, pipe, { requirePipeline: true })).toMatchObject({ pass: true, testsGreen: true });
    expect(evaluateMergeGate({ ...mr, headSha: 'b'.repeat(40) }, pipe, { requirePipeline: true }).reasons).toContain('pipeline_sha_mismatch');
  });
});
