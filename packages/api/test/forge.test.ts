/** Forge integration through the API: config per repo (GitFlic + GitLab), gate, OPA/card-gated merge, webhooks. */
import { beforeAll, describe, expect, it } from 'vitest';
import { gitlabSignature, type HttpRequest, type HttpResponse } from '@uprava/forge';
import { makeHarness, type Harness } from './harness';

const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const NEW_HEAD = 'b'.repeat(40);
const SIGNING = 'whsec_' + Buffer.from('gitlab-signing-key-for-tests-32b').toString('base64');

/** Mutable fake forge state shared by the GitLab and GitFlic routes. */
const S = { glHead: HEAD, glPipeline: 'success', glMerged: false, gfHead: HEAD, gfPipeline: 'RUNNING', gfMerged: false, calls: [] as HttpRequest[] };
const reply = (status: number, json: unknown, headers: Record<string, string> = {}): HttpResponse => ({ status, headers, body: JSON.stringify(json) });

async function transport(r: HttpRequest): Promise<HttpResponse> {
  S.calls.push(r);
  const p = r.url.pathname;
  if (r.url.host === 'gitlab.corp.local:8443') {
    if (r.headers['private-token'] !== 'gl-token') return reply(401, { message: '401 Unauthorized' });
    if (p === '/api/v4/user') return reply(200, { username: 'uprava-bot', name: 'Uprava' });
    if (p === '/api/v4/projects/akvilon%2Fcrm') return reply(200, { id: 42, path_with_namespace: 'akvilon/crm', name: 'crm', default_branch: 'main' });
    const mr = { id: 900, iid: 7, title: 'CRM feature', state: S.glMerged ? 'merged' : 'opened', draft: false, source_branch: 'feat', target_branch: 'main', sha: S.glHead, has_conflicts: false, detailed_merge_status: S.glMerged ? 'not_open' : 'mergeable', merge_commit_sha: S.glMerged ? 'c'.repeat(40) : null,
      head_pipeline: { id: 77, sha: S.glHead, status: S.glPipeline, ref: 'feat' } };
    if (p === '/api/v4/projects/akvilon%2Fcrm/merge_requests' && r.method === 'GET') return reply(200, [mr]);
    if (p === '/api/v4/projects/akvilon%2Fcrm/merge_requests' && r.method === 'POST') return reply(201, { ...mr, iid: 8, title: JSON.parse(r.body!).title });
    if (p === '/api/v4/projects/akvilon%2Fcrm/merge_requests/7') return reply(200, mr);
    if (p === '/api/v4/projects/akvilon%2Fcrm/merge_requests/7/diffs') return reply(200, [{ old_path: 'src/app.ts', new_path: 'src/app.ts' }]);
    if (p === '/api/v4/projects/akvilon%2Fcrm/merge_requests/7/merge') {
      if (JSON.parse(r.body!).sha !== S.glHead) return reply(409, { message: 'SHA does not match HEAD of source branch' });
      S.glMerged = true; return reply(200, { ...mr, state: 'merged', merge_commit_sha: 'c'.repeat(40) });
    }
  }
  if (r.url.host === 'git.vega.local:8443') {
    if (r.headers.authorization !== 'token gf-token') return reply(401, { message: 'Unauthorized' });
    if (p === '/rest-api/user/me') return reply(200, { username: 'uprava-bot', fullName: 'Uprava' });
    if (p === '/rest-api/project/sever/app') return reply(200, { id: 'p-uuid', alias: 'app', title: 'app', owner: { alias: 'sever' }, defaultBranch: 'master' });
    const mr = { id: 'mr-uuid', localId: 3, title: 'App feature', sourceBranch: { id: 'feat', hash: S.gfHead }, targetBranch: { id: 'master' }, status: { id: S.gfMerged ? 'MERGED' : 'OPENED' }, canMerge: !S.gfMerged, hasConflicts: false };
    if (p === '/rest-api/project/sever/app/merge-request/list') return reply(200, { _embedded: { mergeRequestModelList: [mr] }, page: { number: 0, totalPages: 1 } });
    if (p === '/rest-api/project/sever/app/merge-request/3') return reply(200, mr);
    if (p === '/rest-api/project/sever/app/merge-request/3/changes') return reply(200, { changes: [{ oldPath: 'db/migrations/009.sql', newPath: 'db/migrations/009.sql' }] });
    if (p === '/rest-api/project/sever/app/cicd/pipeline') return reply(200, { _embedded: { restPipelineModelList: [{ localId: 12, status: S.gfPipeline, commitId: S.gfHead }] }, page: { number: 0, totalPages: 1 } });
    if (p === '/rest-api/project/sever/app/merge-request/3/merge') { S.gfMerged = true; return reply(200, { ...mr, status: { id: 'MERGED' }, mergeCommit: { hash: 'd'.repeat(40) } }); }
  }
  return reply(404, { message: 'not found' });
}

let h: Harness; let owner: string; let companyId: string; let otherCompany: string; let gl: string; let gf: string;
const cardUrl = (id: string, op: string) => '/api/v1/cards/' + id + '/' + op;
async function approve(card: any) {
  await h.call('POST', cardUrl(card.id, 'confirm'), { token: owner });
  return h.call('POST', cardUrl(card.id, 'decide'), { token: owner, body: { decision: 'approve', paramsHash: card.params_hash } });
}

beforeAll(async () => {
  h = await makeHarness({ forgeTransport: transport, forgeEnv: { GL_TOKEN: 'gl-token', GF_TOKEN: 'gf-token', GL_HOOK: 'gl-hook-secret', GL_SIGNING: SIGNING, GF_HOOK: 'gf-hook-secret', UPRAVA_TRUST_PROXY: '1' } });
  h.secrets.set('vault://forge/ca', Buffer.from('-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----'));
  owner = await h.ownerWeb();
  companyId = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'akvilon', name: 'Аквилон', role: 'operating', monthlyBudgetMinor: 100_000_00 } })).json.id;
  otherCompany = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'drugaya', name: 'Другая', role: 'operating', monthlyBudgetMinor: 100_000_00 } })).json.id;
  const a = await h.call('POST', '/api/v1/repos', { token: owner, body: { companyId, name: 'crm', hosting: 'gitlab_self_hosted', baseUrl: 'https://gitlab.corp.local:8443', sshUrl: 'ssh://git@gitlab.corp.local:2222/akvilon/crm.git',
    projectPath: 'akvilon/crm', tokenRef: 'env:GL_TOKEN', webhookSecretRef: 'env:GL_HOOK', webhookSigningRef: 'env:GL_SIGNING', caRef: 'vault://forge/ca', mergeTargets: ['main'] } });
  expect(a.status).toBe(201);
  gl = a.json.id;
  const b = await h.call('POST', '/api/v1/repos', { token: owner, body: { companyId, name: 'app', hosting: 'gitflic_self_hosted', baseUrl: 'https://git.vega.local:8443', sshUrl: 'ssh://git@git.vega.local:2222/sever/app.git',
    projectPath: 'sever/app', tokenRef: 'env:GF_TOKEN', webhookSecretRef: 'env:GF_HOOK', webhookAllowlist: '192.168.33.0/24, 10.0.0.5' } });
  expect(b.status).toBe(201);
  gf = b.json.id;
  await h.db.query("UPDATE uprava.repositories SET protected_paths = '{db/migrations/}' WHERE id = $1", [gf]);
});

describe('forge config per repository', () => {
  it('shows resolved API roots, refs and which secrets resolve — never the values', async () => {
    const v = (await h.call('GET', '/api/v1/repos/' + gl + '/forge', { token: owner })).json;
    expect(v).toMatchObject({ kind: 'gitlab', apiUrl: 'https://gitlab.corp.local:8443/api/v4', projectPath: 'akvilon/crm', tokenRef: 'env:GL_TOKEN', mergeTargets: ['main'],
      secretsResolve: { token: true, webhookSecret: true, webhookSigning: true, ca: true }, capabilities: { mergeShaGuard: 'server' } });
    const f = (await h.call('GET', '/api/v1/repos/' + gf + '/forge', { token: owner })).json;
    expect(f).toMatchObject({ kind: 'gitflic', apiUrl: 'https://git.vega.local:8443/rest-api', webhookAllowlist: ['192.168.33.0/24', '10.0.0.5'], capabilities: { mergeShaGuard: 'precheck' } });
    expect(JSON.stringify([v, f])).not.toMatch(/gl-token|gf-token|hook-secret/);
    const list = (await h.call('GET', '/api/v1/forges', { token: owner })).json.items;
    expect(list.map((x: any) => x.hosting)).toEqual(['gitflic_cloud', 'gitflic_self_hosted', 'gitlab_self_hosted']);
  });

  it('validates project path, secret references, signing token (GitLab only) and allowlist', async () => {
    const bad = async (body: Record<string, unknown>, id = gf) => (await h.call('PATCH', '/api/v1/repos/' + id + '/forge', { token: owner, body })).json.error?.code;
    expect(await bad({ projectPath: 'a/b/c' })).toBe('repo.invalid_project_path');
    expect(await bad({ projectPath: '../x' })).toBe('repo.invalid_project_path');
    expect(await bad({ tokenRef: 'glpat-AbCdEfGh1234567890xyz' })).toMatch(/^repo\.(raw_secret|invalid_secret_ref)$/);
    expect(await bad({ webhookSigningRef: 'env:GL_SIGNING' })).toBe('repo.signing_gitlab_only');
    expect(await bad({ webhookAllowlist: ['10.0.0.0/40'] })).toBe('repo.invalid_allowlist');
    expect(await bad({ apiUrl: 'https://user:pw@git.vega.local' })).toBe('repo.invalid_api_url');
    const fixed = await h.call('PATCH', '/api/v1/repos/' + gl + '/forge', { token: owner, body: { apiUrl: 'https://gitlab.corp.local:8443/api/v4/' } });
    expect(fixed.json.apiUrl).toBe('https://gitlab.corp.local:8443/api/v4');
  });

  it('connectivity check for both forges, and errors map to codes', async () => {
    const a = await h.call('POST', '/api/v1/repos/' + gl + '/forge/check', { token: owner });
    expect(a.json).toMatchObject({ connected: true, forge: 'gitlab', identity: { username: 'uprava-bot' }, project: { id: '42', path: 'akvilon/crm' } });
    expect(S.calls.at(-1)!.tls?.ca).toContain('BEGIN CERTIFICATE');
    const b = await h.call('POST', '/api/v1/repos/' + gf + '/forge/check', { token: owner });
    expect(b.json).toMatchObject({ connected: true, forge: 'gitflic', identity: { username: 'uprava-bot' }, project: { path: 'sever/app' } });
    await h.call('PATCH', '/api/v1/repos/' + gf + '/forge', { token: owner, body: { tokenRef: 'env:MISSING' } });
    const nc = await h.call('POST', '/api/v1/repos/' + gf + '/forge/check', { token: owner });
    expect([nc.status, nc.json.error.code]).toEqual([503, 'forge.not_configured']);
    await h.call('PATCH', '/api/v1/repos/' + gf + '/forge', { token: owner, body: { tokenRef: 'env:GL_TOKEN' } });
    const auth = await h.call('POST', '/api/v1/repos/' + gf + '/forge/check', { token: owner });
    expect([auth.status, auth.json.error.code]).toEqual([502, 'forge.auth']);
    await h.call('PATCH', '/api/v1/repos/' + gf + '/forge', { token: owner, body: { tokenRef: 'env:GF_TOKEN' } });
  });

  it('access: observer reads without refs and cannot merge; an agent of another company sees nothing', async () => {
    const obs = await h.observer([companyId]);
    const v = await h.call('GET', '/api/v1/repos/' + gl + '/forge', { token: obs });
    expect(v.status).toBe(200);
    expect(v.json.tokenRef).toBeUndefined();
    expect((await h.call('POST', '/api/v1/repos/' + gl + '/merge-requests/7/merge', { token: obs })).status).toBe(403);
    const agentId = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: otherCompany, roleKey: 'cto', displayName: 'CTO' } })).json.id;
    const at = (await h.call('POST', '/api/v1/agents/' + agentId + '/token', { token: owner })).json.token;
    expect((await h.call('GET', '/api/v1/repos/' + gl + '/merge-requests', { token: at })).status).toBe(404);
  });
});

describe('merge requests and the Uprava merge gate', () => {
  it('lists, reads and creates MRs on GitLab and GitFlic', async () => {
    const l1 = (await h.call('GET', '/api/v1/repos/' + gl + '/merge-requests', { token: owner })).json;
    expect(l1.items.map((m: any) => m.iid)).toEqual([7]);
    const l2 = (await h.call('GET', '/api/v1/repos/' + gf + '/merge-requests', { token: owner })).json;
    expect(l2.items.map((m: any) => [m.iid, m.headSha])).toEqual([[3, HEAD]]);
    const c = await h.call('POST', '/api/v1/repos/' + gl + '/merge-requests', { token: owner, body: { sourceBranch: 'feat2', title: 'Second', draft: true } });
    expect([c.status, c.json.iid, c.json.title]).toEqual([201, 8, 'Draft: Second']);
    expect(JSON.parse(S.calls.at(-1)!.body!).target_branch).toBe('main');
  });

  it('GitFlic: running pipeline blocks the merge (409 forge.gate_failed); protected paths are reported', async () => {
    const d = (await h.call('GET', '/api/v1/repos/' + gf + '/merge-requests/3', { token: owner })).json;
    expect(d.gate).toMatchObject({ pass: false, reasons: ['pipeline_running'] });
    expect(d.protectedTouched).toEqual(['db/migrations/009.sql']);
    const m = await h.call('POST', '/api/v1/repos/' + gf + '/merge-requests/3/merge', { token: owner });
    expect([m.status, m.json.error.code, m.json.error.details.reasons]).toEqual([409, 'forge.gate_failed', ['pipeline_running']]);
    expect(S.calls.some((c) => c.url.pathname.endsWith('/merge'))).toBe(false);
  });

  it('GitFlic: green pipeline → OPA needs an owner card → approval merges the approved SHA', async () => {
    S.gfPipeline = 'SUCCESS';
    const m = await h.call('POST', '/api/v1/repos/' + gf + '/merge-requests/3/merge', { token: owner });
    expect(m.status).toBe(202);
    expect(m.json.decision).toBe('card');
    expect(m.json.card.params).toMatchObject({ class: 'merge.main', headSha: HEAD, mrIid: 3, protectedPathsTouched: ['db/migrations/009.sql'] });
    const again = await h.call('POST', '/api/v1/repos/' + gf + '/merge-requests/3/merge', { token: owner });
    expect(again.json).toMatchObject({ decision: 'existing', merge: { id: m.json.merge.id, status: 'awaiting_card' } });
    const ap = await approve(m.json.card);
    expect(ap.status).toBe(200);
    expect(ap.json).toMatchObject({ merged: true, forgeMerge: { status: 'merged', merge_commit_sha: 'd'.repeat(40) } });
    expect(S.gfMerged).toBe(true);
  });

  it('GitLab: a push after the card was created blocks the merge (approved SHA mismatch)', async () => {
    const m = await h.call('POST', '/api/v1/repos/' + gl + '/merge-requests/7/merge', { token: owner });
    expect(m.json.decision).toBe('card');
    S.glHead = NEW_HEAD; // new commit lands, its pipeline is green too
    const ap = await approve(m.json.card);
    expect(ap.json).toMatchObject({ merged: false, forgeMerge: { status: 'failed', error_code: 'forge.gate_failed' } });
    expect(S.glMerged).toBe(false);
    // a fresh request for the new head gets its own card; approving it merges with the server-side sha guard
    const m2 = await h.call('POST', '/api/v1/repos/' + gl + '/merge-requests/7/merge', { token: owner });
    expect(m2.json.card.params.headSha).toBe(NEW_HEAD);
    const ap2 = await approve(m2.json.card);
    expect(ap2.json).toMatchObject({ merged: true, forgeMerge: { status: 'merged' } });
    expect(JSON.parse(S.calls.filter((c) => c.url.pathname.endsWith('/7/merge')).at(-1)!.body!).sha).toBe(NEW_HEAD);
    const hist = (await h.call('GET', '/api/v1/repos/' + gl + '/merges', { token: owner })).json.items;
    expect(hist.map((x: any) => x.status).sort()).toEqual(['failed', 'merged']);
  });

  it('rejecting a merge card marks the merge rejected', async () => {
    S.glMerged = false; S.glHead = 'e'.repeat(40);
    const m = await h.call('POST', '/api/v1/repos/' + gl + '/merge-requests/7/merge', { token: owner });
    const rj = await h.call('POST', cardUrl(m.json.card.id, 'decide'), { token: owner, body: { decision: 'reject' } });
    expect(rj.status).toBe(200);
    const hist = (await h.call('GET', '/api/v1/repos/' + gl + '/merges', { token: owner })).json.items;
    expect(hist.find((x: any) => x.head_sha === 'e'.repeat(40)).status).toBe('rejected');
  });
});

describe('forge webhooks', () => {
  const glBody = JSON.stringify({ object_kind: 'pipeline', project: { path_with_namespace: 'akvilon/crm' }, object_attributes: { id: 78, status: 'success', sha: HEAD, ref: 'feat' }, merge_request: { iid: 7 } });
  const hook = (id: string, body: string, headers: Record<string, string>) => h.call('POST', '/api/v1/forge/webhooks/' + id, { raw: body, headers: { 'content-type': 'application/json', ...headers } });

  it('GitLab: HMAC signing token accepted once, duplicates deduped, forged or stale rejected', async () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = gitlabSignature(SIGNING, 'msg-1', ts, glBody);
    const a = await hook(gl, glBody, { 'x-gitlab-event': 'Pipeline Hook', 'webhook-id': 'msg-1', 'webhook-timestamp': ts, 'webhook-signature': sig });
    expect([a.status, a.json.event]).toEqual([202, { kind: 'pipeline', status: 'success', projectPath: 'akvilon/crm', pipelineId: '78', sha: HEAD, ref: 'feat', mrIid: 7 }]);
    const dup = await hook(gl, glBody, { 'webhook-id': 'msg-1', 'webhook-timestamp': ts, 'webhook-signature': sig });
    expect([dup.status, dup.json.duplicate]).toEqual([200, true]);
    const forged = await hook(gl, glBody.replace('success', 'failed'), { 'webhook-id': 'msg-2', 'webhook-timestamp': ts, 'webhook-signature': sig });
    expect([forged.status, forged.json.error.code]).toEqual([401, 'forge.webhook_unauthorized']);
    const old = String(Number(ts) - 7200);
    const stale = await hook(gl, glBody, { 'webhook-id': 'msg-3', 'webhook-timestamp': old, 'webhook-signature': gitlabSignature(SIGNING, 'msg-3', old, glBody) });
    expect(stale.status).toBe(401);
    // a plain X-Gitlab-Token is not accepted while a signing token is configured
    expect((await hook(gl, glBody, { 'x-gitlab-token': 'gl-hook-secret' })).status).toBe(401);
    const deliveries = (await h.call('GET', '/api/v1/repos/' + gl + '/forge/deliveries', { token: owner })).json.items;
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({ delivery_id: 'msg-1', auth_method: 'hmac', event_kind: 'pipeline' });
  });

  it('GitLab: X-Gitlab-Token when no signing token is configured; project mismatch rejected', async () => {
    await h.call('PATCH', '/api/v1/repos/' + gl + '/forge', { token: owner, body: { webhookSigningRef: null } });
    const a = await hook(gl, glBody, { 'x-gitlab-token': 'gl-hook-secret', 'x-gitlab-event-uuid': 'uuid-1' });
    expect(a.status).toBe(202);
    expect((await hook(gl, glBody, { 'x-gitlab-token': 'wrong' })).status).toBe(401);
    const other = glBody.replace('akvilon/crm', 'evil/repo');
    expect((await hook(gl, other, { 'x-gitlab-token': 'gl-hook-secret', 'x-gitlab-event-uuid': 'uuid-2' })).json.error.code).toBe('forge.webhook_project_mismatch');
  });

  it('GitFlic: secret header + source IP allowlist (X-Forwarded-For behind the trusted proxy)', async () => {
    const body = JSON.stringify({ action: 'MERGE_REQUEST_UPDATE', project: { owner_alias: 'sever', alias: 'app' }, merge_request: { local_id: '3', source_commit: HEAD, source_branch: 'feat', target_branch: 'master' } });
    const a = await hook(gf, body, { 'gitflic-webhook-secret': 'gf-hook-secret', 'x-forwarded-for': '192.168.33.215' });
    expect([a.status, a.json.event.kind, a.json.event.iid]).toEqual([202, 'merge_request', 3]);
    expect((await hook(gf, body, { 'gitflic-webhook-secret': 'gf-hook-secret', 'x-forwarded-for': '203.0.113.9' })).status).toBe(401);
    expect((await hook(gf, body, { 'gitflic-webhook-secret': 'nope', 'x-forwarded-for': '10.0.0.5' })).status).toBe(401);
    expect((await hook(gf, body, { 'x-forwarded-for': '10.0.0.5' })).status).toBe(401);
    const rejects = await h.db.query<{ n: number }>("SELECT count(*)::int AS n FROM uprava.audit_log WHERE action = 'forge.webhook.reject'");
    expect(rejects[0]!.n).toBeGreaterThanOrEqual(6);
    expect((await hook('00000000-0000-0000-0000-000000000000', body, {})).status).toBe(404);
  });
});
