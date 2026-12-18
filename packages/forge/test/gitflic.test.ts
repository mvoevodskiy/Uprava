import { describe, expect, it } from 'vitest';
import { GitFlicAdapter, gitflicApiUrl, createForgePort, evaluateMergeGate, resolveApiUrl } from '../src';
import { fakeTransport } from './fake';

const HEAD = '8c9aa77d99b3c7aaaaaaaaaaaa370f4a36e0bc0a';
const PID = '4eeae220-aaaa-aaaa-aaaa-85ff50ee88c1';
const mrJson = (over: Record<string, unknown> = {}) => ({
  id: '767e5a4a-aaaa-aaaa-aaaa-f4d1fb6b5490', localId: 3, title: 'Feature', description: 'd', removeSourceBranch: false, squashCommit: false,
  sourceBranch: { id: 'feat', title: 'feat', hash: HEAD }, targetBranch: { id: 'master', title: 'master', hash: '01ba' },
  status: { id: 'OPENED', title: 'В работе' }, createdBy: { username: 'agent-cto' }, createdAt: '2026-12-17T10:00:00Z', updatedAt: '2026-12-17T11:00:00Z',
  canMerge: true, hasConflicts: false, hasLockConflicts: false, ...over,
});
const projectJson = { id: PID, title: 'Uprava', alias: 'uprava', owner: { alias: 'mvoevodskiy', type: 'USER' }, defaultBranch: 'main', private: true, sshTransportUrl: 'git@gitflic.ru:mvoevodskiy/uprava.git', httpTransportUrl: 'https://gitflic.ru/project/mvoevodskiy/uprava.git' };
const pipelines = (list: unknown[]) => ({ _embedded: { restPipelineModelList: list }, page: { size: 20, totalElements: list.length, totalPages: 1, number: 0 } });

const mk = (routes: Parameters<typeof fakeTransport>[0], hosting: 'gitflic_cloud' | 'gitflic_self_hosted' = 'gitflic_cloud', baseUrl?: string) => {
  const f = fakeTransport(routes);
  const a = new GitFlicAdapter(hosting, { apiUrl: gitflicApiUrl(hosting, baseUrl), token: () => 'gf-token', transport: f.transport, ...(baseUrl ? { webUrl: baseUrl } : {}) });
  return { a, ...f };
};

describe('GitFlic adapter', () => {
  it('API roots: cloud api.gitflic.ru, self-hosted <base>/rest-api with custom port', () => {
    expect(gitflicApiUrl('gitflic_cloud')).toBe('https://api.gitflic.ru');
    expect(gitflicApiUrl('gitflic_self_hosted', 'https://git.vega.local:8443/')).toBe('https://git.vega.local:8443/rest-api');
    expect(gitflicApiUrl('gitflic_self_hosted', 'https://git.vega.local/rest-api')).toBe('https://git.vega.local/rest-api');
    expect(() => gitflicApiUrl('gitflic_self_hosted', null)).toThrow(/base URL/);
    expect(resolveApiUrl({ hosting: 'gitflic', baseUrl: null, apiUrl: null })).toBe('https://api.gitflic.ru');
    expect(resolveApiUrl({ hosting: 'gitflic_self_hosted', baseUrl: 'https://g.local', apiUrl: 'https://api.g.local/' })).toBe('https://api.g.local');
  });

  it('uses «Authorization: token …» and maps projects', async () => {
    const { a, calls } = mk([{ method: 'GET', path: /^\/project\/mvoevodskiy\/uprava$/, reply: () => ({ json: projectJson }) }]);
    const p = await a.getProject('mvoevodskiy/uprava');
    expect(calls[0]!.headers.authorization).toBe('token gf-token');
    expect(calls[0]!.url.host).toBe('api.gitflic.ru');
    expect(p).toMatchObject({ id: PID, path: 'mvoevodskiy/uprava', defaultBranch: 'main', visibility: 'private', webUrl: 'https://gitflic.ru/project/mvoevodskiy/uprava' });
    await expect(a.getProject('a/b/c')).rejects.toMatchObject({ code: 'forge.validation' });
  });

  it('lists my projects and MRs with zero-based pagination', async () => {
    const { a, calls } = mk([
      { method: 'GET', path: /^\/project\/my$/, reply: () => ({ json: { _embedded: { projectList: [projectJson] }, page: { size: 1, totalElements: 2, totalPages: 2, number: 0 } } }) },
      { method: 'GET', path: /\/merge-request\/list$/, reply: () => ({ json: { _embedded: { mergeRequestModelList: [mrJson(), mrJson({ localId: 4, status: { id: 'MERGED' } }), mrJson({ localId: 5, status: { id: 'CANCELED' } })] }, page: { size: 50, totalElements: 3, totalPages: 1, number: 0 } } }) },
    ]);
    const ps = await a.listProjects({ page: 1, perPage: 1, search: 'upr' });
    expect(calls[0]!.url.searchParams.get('page')).toBe('0');
    expect(calls[0]!.url.searchParams.get('q')).toBe('upr');
    expect(ps.nextPage).toBe(2);
    const open = await a.listMergeRequests('mvoevodskiy/uprava');
    expect(open.items.map((m) => m.iid)).toEqual([3]);
    const all = await a.listMergeRequests('mvoevodskiy/uprava', { state: 'all' });
    expect(all.items.map((m) => [m.iid, m.state])).toEqual([[3, 'opened'], [4, 'merged'], [5, 'closed']]);
  });

  it('maps MR head SHA, conflicts (incl. locked files), draft prefix and self-hosted links', async () => {
    const { a } = mk([{ method: 'GET', path: /\/merge-request\/(\d+)$/, reply: (_r, m) => ({ json: m[1] === '3' ? mrJson() : mrJson({ localId: 6, title: 'Draft: wip', hasConflicts: false, hasLockConflicts: true, canMerge: false }) }) }], 'gitflic_self_hosted', 'https://git.vega.local:8443');
    const mr = await a.getMergeRequest('sever/app', 3);
    expect(mr).toMatchObject({ iid: 3, headSha: HEAD, sourceBranch: 'feat', targetBranch: 'master', state: 'opened', mergeable: true, hasConflicts: false, author: 'agent-cto', webUrl: 'https://git.vega.local:8443/project/sever/app/merge-request/3' });
    const d = await a.getMergeRequest('sever/app', 6);
    expect(d).toMatchObject({ draft: true, hasConflicts: true, mergeable: false });
    expect(a.apiUrl).toBe('https://git.vega.local:8443/rest-api');
  });

  it('creates a MR with project ids resolved from the project', async () => {
    const { a, calls } = mk([
      { method: 'GET', path: /^\/project\/mvoevodskiy\/uprava$/, reply: () => ({ json: projectJson }) },
      { method: 'POST', path: /\/merge-request$/, reply: () => ({ json: mrJson() }) },
    ]);
    const mr = await a.createMergeRequest('mvoevodskiy/uprava', { sourceBranch: 'feat', targetBranch: 'master', title: 'Feature', squash: true, removeSourceBranch: true });
    expect(mr.iid).toBe(3);
    expect(JSON.parse(calls[1]!.body!)).toEqual({ title: 'Feature', description: 'Feature', sourceBranch: { id: 'feat' }, targetBranch: { id: 'master' }, sourceProject: { id: PID }, targetProject: { id: PID }, squashCommit: true, removeSourceBranch: true, assignedUsers: [], reviewers: [], labels: [] });
  });

  it('pipeline for the MR head commit: newest matching pipeline of the source branch, else none', async () => {
    const mr = { ...(await mk([{ method: 'GET', path: /\/merge-request\/3$/, reply: () => ({ json: mrJson() }) }]).a.getMergeRequest('o/p', 3)) };
    const { a, calls } = mk([{ method: 'GET', path: /\/cicd\/pipeline$/, reply: () => ({ json: pipelines([
      { id: 'u3', localId: 3, status: 'FAILED', commitId: 'older' },
      { id: 'u5', localId: 5, status: 'SUCCESS', commitId: HEAD, ref: 'feat', finishedAt: '2026-12-17T11:05:00' },
      { id: 'u4', localId: 4, status: 'FAILED', commitId: HEAD },
    ]) }) }]);
    const p = await a.getMergeRequestPipeline('o/p', mr);
    expect(calls[0]!.url.searchParams.get('branch')).toBe('feat');
    expect(p).toMatchObject({ id: '5', status: 'success', sha: HEAD, webUrl: 'https://gitflic.ru/project/o/p/ci-cd/pipeline/5' });
    const none = mk([{ method: 'GET', path: /\/cicd\/pipeline$/, reply: () => ({ json: pipelines([{ localId: 1, status: 'SUCCESS', commitId: 'other' }]) }) }]);
    expect((await none.a.getMergeRequestPipeline('o/p', mr)).status).toBe('none');
    const warn = mk([{ method: 'GET', path: /\/cicd\/pipeline$/, reply: () => ({ json: pipelines([{ localId: 9, status: 'WAITING_FOR_RESOURCE', commitId: HEAD }]) }) }]);
    expect((await warn.a.getMergeRequestPipeline('o/p', mr)).status).toBe('pending');
  });

  it('merge re-reads the MR and refuses when the head moved or the MR is closed', async () => {
    let head = HEAD; let state = 'OPENED'; let mergeStatus = 200;
    const { a, calls } = mk([
      { method: 'GET', path: /\/merge-request\/3$/, reply: () => ({ json: mrJson({ sourceBranch: { id: 'feat', hash: head }, status: { id: state } }) }) },
      { method: 'POST', path: /\/merge-request\/3\/merge$/, reply: () => (mergeStatus === 200 ? { json: mrJson({ status: { id: 'MERGED' }, mergeCommit: { hash: 'm'.repeat(40) } }) } : { status: mergeStatus, json: { message: 'Merge is not possible' } }) },
    ]);
    const m = await a.mergeMergeRequest('o/p', 3, { expectedSha: HEAD, commitMessage: 'Merge !3' });
    expect(m).toMatchObject({ state: 'merged', mergeCommitSha: 'm'.repeat(40) });
    expect(JSON.parse(calls[1]!.body!)).toEqual({ commitMessage: 'Merge !3' });
    head = 'b'.repeat(40);
    await expect(a.mergeMergeRequest('o/p', 3, { expectedSha: HEAD })).rejects.toMatchObject({ code: 'forge.sha_mismatch' });
    head = HEAD; state = 'CLOSED';
    await expect(a.mergeMergeRequest('o/p', 3, { expectedSha: HEAD })).rejects.toMatchObject({ code: 'forge.not_mergeable' });
    state = 'OPENED'; mergeStatus = 400;
    await expect(a.mergeMergeRequest('o/p', 3, { expectedSha: HEAD })).rejects.toMatchObject({ code: 'forge.not_mergeable' });
    mergeStatus = 401;
    await expect(a.mergeMergeRequest('o/p', 3, { expectedSha: HEAD })).rejects.toMatchObject({ code: 'forge.auth' });
  });

  it('changed paths from /changes (tolerant to the response shape)', async () => {
    const { a } = mk([{ method: 'GET', path: /\/merge-request\/3\/changes$/, reply: () => ({ json: { diffs: [{ oldPath: '/dev/null', newPath: 'new.ts' }, { oldPath: 'opa/x.rego', newPath: 'opa/x.rego', hunks: [] }] } }) }]);
    expect(await a.listChangedPaths('o/p', 3)).toEqual({ paths: ['new.ts', 'opa/x.rego'], complete: true });
  });

  it('error mapping and gate through createForgePort (self-hosted, custom CA)', async () => {
    const f = fakeTransport([
      { method: 'GET', path: /\/rest-api\/project\/sever\/app\/merge-request\/3$/, reply: () => ({ json: mrJson() }) },
      { method: 'GET', path: /\/rest-api\/project\/sever\/app\/cicd\/pipeline$/, reply: () => ({ json: pipelines([{ localId: 2, status: 'RUNNING', commitId: HEAD }]) }) },
      { method: 'GET', path: /\/rest-api\/user\/me$/, reply: () => ({ status: 403, json: { message: 'forbidden' } }) },
    ]);
    const port = createForgePort({ hosting: 'gitflic_self_hosted', baseUrl: 'https://git.vega.local:8443', apiUrl: null, projectPath: 'sever/app', tokenRef: 'env:GF', caRef: 'vault://ca' },
      { resolveSecret: (r) => ({ 'env:GF': 'tok', 'vault://ca': 'CA-PEM' } as Record<string, string>)[r], transport: f.transport });
    const mr = await port.getMergeRequest('sever/app', 3);
    const pipe = await port.getMergeRequestPipeline('sever/app', mr);
    expect(f.calls[0]!.tls?.ca).toBe('CA-PEM');
    expect(f.calls[0]!.url.port).toBe('8443');
    expect(evaluateMergeGate(mr, pipe, { requirePipeline: true })).toMatchObject({ pass: false, reasons: ['pipeline_running'] });
    expect(evaluateMergeGate(mr, pipe, { requirePipeline: false }).pass).toBe(true);
    await expect(port.whoami()).rejects.toMatchObject({ code: 'forge.forbidden' });
    expect(() => createForgePort({ hosting: 'github', baseUrl: null, apiUrl: null, projectPath: null, tokenRef: null, caRef: null }, { resolveSecret: () => undefined })).toThrow(/no forge adapter/);
  });
});
