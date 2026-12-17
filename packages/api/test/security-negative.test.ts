/** Negative security tests (7.2): budget bypass, payment without TOTP, SHA-unverified merge, cross-company access — every refusal is durably audited. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { HttpRequest, HttpResponse } from '@uprava/forge';
import * as D from '@uprava/db';
import { makeHarness, type Harness } from './harness';

const HEAD = 'f1e2d3c4b5a697887766554433221100aabbccdd';
const reply = (status: number, json: unknown): HttpResponse => ({ status, headers: {}, body: JSON.stringify(json) });

async function forgeTransport(r: HttpRequest): Promise<HttpResponse> {
  const p = r.url.pathname;
  if (r.url.host === 'git.sec.local:8080') {
    if (p === '/rest-api/user/me') return reply(200, { username: 'uprava-bot', fullName: 'Uprava' });
    if (p === '/rest-api/project/sec/app') return reply(200, { id: 'p-1', alias: 'app', title: 'app', owner: { alias: 'sec' }, defaultBranch: 'main' });
    const mr = {
      id: 'mr-1', localId: 1, title: 'Unverified PR',
      sourceBranch: { id: 'feat', hash: HEAD }, targetBranch: { id: 'main' },
      status: { id: 'OPENED' }, canMerge: true, hasConflicts: false,
    };
    if (p === '/rest-api/project/sec/app/merge-request/1') return reply(200, mr);
    if (p === '/rest-api/project/sec/app/merge-request/1/changes') return reply(200, { changes: [{ oldPath: 'src/index.ts', newPath: 'src/index.ts' }] });
    // Pipeline ran on a different (stale) SHA with FAILED status -> merge gate must refuse
    if (p === '/rest-api/project/sec/app/cicd/pipeline') {
      return reply(200, { _embedded: { restPipelineModelList: [{ localId: 5, status: 'FAILED', commitId: '0'.repeat(40) }] }, page: { number: 0, totalPages: 1 } });
    }
  }
  return reply(404, { message: 'not found' });
}

let h: Harness;
let owner: string;
let mini: string;
let companyA: string;
let companyB: string;
let agentAToken: string;
let agentAId: string;
let initiativeA: string;
let repoA: string;

const OUR = '40702810000000000001';
const RCP = { name: 'ООО Тест', inn: '7707083893', kpp: '770701001', bik: '044525225', account: '40702810400000000002' };

async function listAudit(action: string) {
  return h.db.query<{ id: number; action: string; decision: string; actor_kind: string; actor_id: string; object_id: string | null; company_id: string | null; payload: Record<string, unknown> }>(
    'SELECT id, action, decision, actor_kind, actor_id, object_id, company_id, payload FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 10',
    [action],
  );
}

beforeAll(async () => {
  h = await makeHarness({ forgeTransport, forgeEnv: { SEC_GF_TOKEN: 'sec-gf-token' } });
  owner = await h.ownerWeb();
  mini = await h.ownerMiniApp();

  companyA = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'sec-alpha', name: 'Альфа', role: 'operating', monthlyBudgetMinor: 100_000_00 } })).json.id;
  companyB = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'sec-beta', name: 'Бета', role: 'operating', monthlyBudgetMinor: 100_000_00 } })).json.id;
  initiativeA = (await h.call('POST', '/api/v1/initiatives', { token: owner, body: { companyId: companyA, type: 'CLIENT_DELIVERY', title: 'Security check' } })).json.id;

  // Create agent A in company A and issue a bearer token for it
  const ag = await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: companyA, roleKey: 'engineer', displayName: 'Agent Alpha' } });
  expect(ag.status).toBe(201);
  agentAId = ag.json.id;
  agentAToken = (await D.createSession(h.db, { agentId: agentAId, channel: 'system', ttlSeconds: 3600 })).token;

  // Register a GitFlic repo for company A
  const rp = await h.call('POST', '/api/v1/repos', {
    token: owner,
    body: {
      companyId: companyA, name: 'app', hosting: 'gitflic_self_hosted',
      baseUrl: 'http://git.sec.local:8080', sshUrl: 'ssh://git@git.sec.local:2222/sec/app.git',
      projectPath: 'sec/app', tokenRef: 'env:SEC_GF_TOKEN', mergeTargets: ['main'],
    },
  });
  expect(rp.status).toBe(201);
  repoA = rp.json.id;

  // Unlock switches so payment reaches the TOTP-gated decision card path
  for (const k of ['finance', 'payments', 'external_writes']) {
    const card = (await h.call('PUT', '/api/v1/switches/' + k, { token: owner, body: { blocking: false } })).json.card;
    await h.call('POST', '/api/v1/cards/' + card.id + '/confirm', { token: owner });
    const dec = await h.call('POST', '/api/v1/cards/' + card.id + '/decide', { token: owner, body: { decision: 'approve', paramsHash: card.params_hash } });
    expect(dec.status).toBe(200);
  }
}, 60_000);

describe('negative security controls and durable audit (7.2)', () => {
  it('blocks payment approval without TOTP, with invalid TOTP, and by an agent, recording each refusal in audit_log', async () => {
    // Default confirm.totp.threshold is 50_000_00 minor units (50 000 RUB); request 100 000 RUB
    const payRes = await h.call('POST', '/api/v1/bank/payments', {
      token: owner,
      body: {
        companyId: companyA, initiativeId: initiativeA, idempotencyKey: 'sec-pay-totp',
        fromAccount: OUR, recipient: RCP, purpose: 'Тест TOTP', amountMinor: 1_000_000_00,
      },
    });
    expect(payRes.status).toBe(202);
    const card = payRes.json.card;
    expect(card).toBeTruthy();

    // 1) Agent attempts to self-approve the payment card -> 403 + audited
    const agentAttempt = await h.call('POST', '/api/v1/cards/' + card.id + '/decide', {
      token: agentAToken,
      body: { decision: 'approve', paramsHash: card.params_hash },
    });
    expect(agentAttempt.status).toBe(403);
    expect(agentAttempt.json.error.code).toBe('auth.owner_only');
    const agentAudits = await listAudit('card.decide.denied');
    expect(agentAudits.some((e) => e.actor_kind === 'agent' && e.actor_id === agentAId && e.object_id === card.id && e.decision === 'deny')).toBe(true);

    // 2) Owner confirms step 1 via Mini App, then attempts to approve WITHOUT TOTP -> 403 card.totp_required + audited
    await h.call('POST', '/api/v1/cards/' + card.id + '/confirm', { token: mini });
    const noTotp = await h.call('POST', '/api/v1/cards/' + card.id + '/decide', {
      token: mini,
      body: { decision: 'approve', paramsHash: card.params_hash },
    });
    expect(noTotp.status).toBe(403);
    expect(noTotp.json.error.code).toBe('card.totp_required');

    // 3) Owner attempts to approve with an INVALID TOTP code -> 403 card.totp_required + audited
    const badTotp = await h.call('POST', '/api/v1/cards/' + card.id + '/decide', {
      token: mini,
      body: { decision: 'approve', paramsHash: card.params_hash, totp: '000000' },
    });
    expect(badTotp.status).toBe(403);
    expect(badTotp.json.error.code).toBe('card.totp_required');

    const deniedAudits = await listAudit('card.approve.denied');
    expect(deniedAudits.filter((e) => e.object_id === card.id && e.decision === 'deny').length).toBeGreaterThanOrEqual(2);
    expect(deniedAudits.some((e) => e.payload.reason === 'card.totp_required' || (Array.isArray(e.payload.reasons) && (e.payload.reasons as string[]).includes('totp_required')))).toBe(true);
    expect(deniedAudits.some((e) => e.payload.reason === 'invalid_code')).toBe(true);
    expect(h.bankMock.payments.size).toBe(0);

    // Audit hash chain remains intact after all security denials
    const verify = await h.call('GET', '/api/v1/audit/verify', { token: owner });
    expect(verify.status).toBe(200);
    expect(verify.json.count).toBeGreaterThan(0);
  });

  it('blocks SHA-unverified merge when pipeline is stale/failed and writes forge.merge.gate deny to audit_log', async () => {
    const res = await h.call('POST', '/api/v1/repos/' + repoA + '/merge-requests/1/merge', { token: agentAToken, body: {} });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe('forge.gate_failed');
    const audits = await listAudit('forge.merge.gate');
    expect(audits.some((e) => e.object_id === repoA && e.decision === 'deny' && e.actor_id === agentAId)).toBe(true);
  });

  it('blocks cross-company action attempt by an agent and writes security.cross_company_denied to audit_log', async () => {
    const res = await h.call('POST', '/api/v1/actions', {
      token: agentAToken,
      body: { class: 'expense.operational', companyId: companyB, amountMinor: 100_00, withinBudget: true },
    });
    expect(res.status).toBe(404);
    const audits = await listAudit('security.cross_company_denied');
    expect(audits.some((e) => e.actor_id === agentAId && e.object_id === companyB && e.decision === 'deny')).toBe(true);
  });

  it('persists OPA action denial in audit_log even when the endpoint returns 403', async () => {
    // Re-enable finance switch to trigger a hard OPA deny on an agent action
    const sw = await h.call('PUT', '/api/v1/switches/finance', { token: owner, body: { blocking: true } });
    expect(sw.status).toBe(200);
    const denied = await h.call('POST', '/api/v1/actions', {
      token: agentAToken,
      body: { class: 'payment.outgoing', companyId: companyA, amountMinor: 10_000_00, withinBudget: false },
    });
    expect(denied.status).toBe(403);
    expect(denied.json.error.code).toBe('opa.denied');
    const audits = await listAudit('action.payment.outgoing');
    expect(audits.some((e) => e.actor_id === agentAId && e.company_id === companyA && e.decision === 'deny')).toBe(true);
  });
});
