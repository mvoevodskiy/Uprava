import { beforeAll, describe, expect, it } from 'vitest';
import { makeHarness, type Harness } from './harness';
import { MemoryMailer } from '../src/mailer';

const tokenFrom = (text: string, route: string) => decodeURIComponent(new RegExp(`#/${route}\\?token=([A-Za-z0-9_\\-%]+)`).exec(text)![1]!);

let h: Harness; let mail: MemoryMailer; let owner: string;
const tokens: Record<string, string> = {};
let companyA: string; let companyB: string; let agentA: string; let agentB: string; let iniA: string;

async function join(email: string, role: string, companyIds?: string[]) {
  const r = await h.call('POST', '/api/v1/team/invitations', { token: owner, body: { email, role, fullName: 'Тест ' + role, ...(companyIds ? { companyIds } : {}) } });
  expect(r.status).toBe(201);
  const letter = [...mail.sent].reverse().find((m) => m.to === email && m.text.includes('#/invite?token='));
  const acc = await h.call('POST', '/api/v1/auth/invite/accept', { body: { token: tokenFrom(letter!.text, 'invite'), password: `${role}-pass-123` } });
  expect(acc.status).toBe(200);
  return acc.json.token as string;
}

beforeAll(async () => {
  mail = new MemoryMailer();
  h = await makeHarness({ mailer: mail, publicUrl: 'https://uprava.example.ru' });
  owner = await h.ownerWeb();
  await h.db.query(`UPDATE people SET email = 'owner@example.ru' WHERE id = $1`, [h.ownerId]);
  companyA = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'alpha', name: 'Альфа', monthlyBudgetMinor: 100_000_00 } })).json.id;
  companyB = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'beta', name: 'Бета', monthlyBudgetMinor: 100_000_00 } })).json.id;
  tokens.directorA = await join('dir-a@example.ru', 'director', [companyA]);
  tokens.accountant = await join('acc@example.ru', 'accountant');
  tokens.auditorA = await join('aud-a@example.ru', 'auditor', [companyA]);
  agentA = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: companyA, roleKey: 'cto', displayName: 'CTO Альфа' } })).json.id;
  agentB = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: companyB, roleKey: 'cto', displayName: 'CTO Бета' } })).json.id;
  iniA = (await h.call('POST', '/api/v1/initiatives', { token: owner, body: { companyId: companyA, type: 'CLIENT_DELIVERY', title: 'Модуль' } })).json.id;
});

describe('soft pause / resume of an agent', () => {
  it('director pauses an agent in its scope; paused agent refuses new runs with 409; resume restores it', async () => {
    const p = await h.call('POST', `/api/v1/agents/${agentA}/pause`, { token: tokens.directorA, body: { reason: 'проверка' } });
    expect(p.status).toBe(200);
    expect(p.json.status).toBe('paused');
    const again = await h.call('POST', `/api/v1/agents/${agentA}/pause`, { token: owner, body: {} });
    expect(again.status).toBe(200);
    const run = await h.call('POST', '/api/v1/runs', { token: owner, body: { agentId: agentA, initiativeId: iniA, prompt: 'задача' } });
    expect(run.status).toBe(409);
    expect(run.json.error.code).toBe('agent.not_active');
    const audit = await h.call('GET', '/api/v1/audit?limit=200', { token: owner });
    expect(audit.json.items.some((x: any) => x.action === 'agent.pause' && x.object_id === agentA)).toBe(true);

    const res = await h.call('POST', `/api/v1/agents/${agentA}/resume`, { token: tokens.directorA, body: {} });
    expect(res.status).toBe(200);
    expect(res.json.status).toBe('active');
    const run2 = await h.call('POST', '/api/v1/runs', { token: owner, body: { agentId: agentA, initiativeId: iniA, prompt: 'задача' } });
    expect([200, 201, 202]).toContain(run2.status);
    const audit2 = await h.call('GET', '/api/v1/audit?limit=200', { token: owner });
    expect(audit2.json.items.some((x: any) => x.action === 'agent.resume' && x.object_id === agentA)).toBe(true);
  });

  it('director cannot pause an agent outside its company scope; accountant and auditor cannot pause', async () => {
    const out = await h.call('POST', `/api/v1/agents/${agentB}/pause`, { token: tokens.directorA, body: {} });
    expect([403, 404]).toContain(out.status);
    expect((await h.call('GET', `/api/v1/agents/${agentB}`, { token: owner })).json.status).toBe('active');
    expect((await h.call('POST', `/api/v1/agents/${agentA}/pause`, { token: tokens.accountant, body: {} })).status).toBe(403);
    expect((await h.call('POST', `/api/v1/agents/${agentA}/pause`, { token: tokens.auditorA, body: {} })).status).toBe(403);
    expect((await h.call('POST', `/api/v1/agents/${agentA}/resume`, { token: tokens.auditorA, body: {} })).status).toBe(403);
  });

  it('scoped auditor can read the audit log and runs', async () => {
    expect((await h.call('GET', '/api/v1/audit?limit=10', { token: tokens.auditorA })).status).toBe(200);
    const runs = await h.call('GET', '/api/v1/runs', { token: tokens.auditorA });
    expect(runs.status).toBe(200);
    expect(runs.json.items.length).toBeGreaterThan(0);
    expect(runs.json.items[0]).toHaveProperty('usage');
  });
});

describe('treasury LLM costs', () => {
  it('owner, accountant, director and auditor see per-company breakdown and totals (from cost_attributions after backfill)', async () => {
    const bf = await h.call('POST', '/api/v1/treasury/llm-costs/backfill', { token: owner, body: {} });
    expect(bf.status).toBe(200);
    expect(bf.json.inserted).toBeGreaterThan(0);
    for (const tok of [owner, tokens.accountant]) {
      const r = await h.call('GET', '/api/v1/treasury/llm-costs', { token: tok });
      expect(r.status).toBe(200);
      expect(r.json.total.runs).toBeGreaterThan(0);
      const alpha = r.json.items.find((x: any) => x.companyId === companyA);
      expect(alpha).toBeTruthy();
      expect(alpha.companyName).toBe('Альфа');
      expect(alpha).toHaveProperty('inputTokens');
      expect(alpha).toHaveProperty('outputTokens');
      expect(r.json.total.inputTokens).toBe(r.json.items.reduce((n: number, x: any) => n + x.inputTokens, 0));
    }
    const d = await h.call('GET', '/api/v1/treasury/llm-costs', { token: tokens.directorA });
    expect(d.status).toBe(200);
    expect(d.json.items.every((x: any) => x.companyId === companyA)).toBe(true);
    const au = await h.call('GET', '/api/v1/treasury/llm-costs', { token: tokens.auditorA });
    expect(au.status).toBe(200);
    expect(au.json.items.every((x: any) => x.companyId === companyA)).toBe(true);
  });
});
