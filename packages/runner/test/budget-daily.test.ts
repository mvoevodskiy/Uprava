import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRunnerApp, RunnerStore, type RunExecutor } from '../src';

/** Executor that records cost immediately and finishes the run synchronously. */
function costingExecutor(costCents: number, started: string[]): RunExecutor {
  return {
    start(run, cb) {
      started.push(run.id);
      cb.onStarted();
      if (costCents > 0) cb.onEvent('cost', `cost=${costCents}c`, { costCents });
      cb.onFinished('done');
    },
    cancel() { return false; },
  };
}

const AUTH = { authorization: 'Bearer runner-secret', 'content-type': 'application/json' };

describe('@uprava/runner daily budget limit', () => {
  const tempDirs: string[] = [];
  afterEach(() => { while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true }); });
  const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'uprava-daily-')); tempDirs.push(d); return d; };

  async function setup(opts: { cost: number; defaultDaily?: number | null }) {
    const dir = tmp();
    let clock = new Date('2026-12-18T10:00:00Z');
    const store = new RunnerStore(join(dir, 'work'), join(dir, 'state.json'), {
      defaultDailyBudgetCents: opts.defaultDaily ?? null,
      now: () => clock,
    });
    const started: string[] = [];
    const app = createRunnerApp({ store, executor: costingExecutor(opts.cost, started), apiToken: 'runner-secret' });
    const company = store.createCompany('Alpha', '');
    const agent = store.hireAgent({ companyId: company.id, name: 'CTO', role: 'cto', title: 'CTO', reportsTo: null, capabilities: '' });
    const post = (path: string, body: unknown = {}) => app.request(path, { method: 'POST', headers: AUTH, body: JSON.stringify(body) });
    const patch = (path: string, body: unknown) => app.request(path, { method: 'PATCH', headers: AUTH, body: JSON.stringify(body) });
    return { store, app, company, agent, post, patch, started, setClock: (iso: string) => { clock = new Date(iso); }, dir };
  }

  it('blocks new runs when the company daily budget is exhausted and allows them again on the next UTC day', async () => {
    const t = await setup({ cost: 30 });
    expect((await t.patch(`/api/companies/${t.company.id}/budgets`, { budgetDailyCents: 50, budgetMonthlyCents: 100000 })).status).toBe(200);

    expect((await t.post(`/api/companies/${t.company.id}/runs`, { agentId: t.agent.id })).status).toBe(202); // spent 30
    expect((await t.post(`/api/agents/${t.agent.id}/wakeup`)).status).toBe(202); // spent 60 >= 50
    expect(t.store.getCompany(t.company.id)!.spentByDay['2026-12-18']).toBe(60);

    const blocked = await t.post(`/api/companies/${t.company.id}/runs`, { agentId: t.agent.id });
    expect(blocked.status).toBe(402);
    const body = await blocked.json() as Record<string, unknown>;
    expect(body).toMatchObject({ error: 'budget_exceeded', period: 'daily', scope: 'company', limitCents: 50, spentCents: 60, periodKey: '2026-12-18' });

    const blockedWakeup = await t.post(`/api/agents/${t.agent.id}/wakeup`);
    expect(blockedWakeup.status).toBe(402);
    expect(t.started).toHaveLength(2);

    // Later the same UTC day: still blocked
    t.setClock('2026-12-18T23:59:59Z');
    expect((await t.post(`/api/companies/${t.company.id}/runs`, { agentId: t.agent.id })).status).toBe(402);

    // Next UTC day: daily counter resets
    t.setClock('2026-12-19T00:00:01Z');
    expect((await t.post(`/api/companies/${t.company.id}/runs`, { agentId: t.agent.id })).status).toBe(202);
    expect(t.started).toHaveLength(3);
    const c = t.store.getCompany(t.company.id)!;
    expect(c.spentByDay['2026-12-19']).toBe(30);
    expect(c.spentByMonth['2026-12']).toBe(90);
  });

  it('enforces the agent daily budget and reports scope=agent', async () => {
    const t = await setup({ cost: 10 });
    expect((await t.patch(`/api/agents/${t.agent.id}/budgets`, { budgetDailyCents: 10 })).status).toBe(200);
    expect((await t.post(`/api/agents/${t.agent.id}/wakeup`)).status).toBe(202);
    const blocked = await t.post(`/api/companies/${t.company.id}/runs`, { agentId: t.agent.id });
    expect(blocked.status).toBe(402);
    expect(await blocked.json()).toMatchObject({ error: 'budget_exceeded', period: 'daily', scope: 'agent' });
    t.setClock('2026-12-19T01:00:00Z');
    expect((await t.post(`/api/agents/${t.agent.id}/wakeup`)).status).toBe(202);
  });

  it('applies RUNNER_DEFAULT_DAILY_BUDGET_CENTS when no per-entity daily budget is set, and monthly limit still blocks across days', async () => {
    const t = await setup({ cost: 20, defaultDaily: 25 });
    expect((await t.post(`/api/agents/${t.agent.id}/wakeup`)).status).toBe(202);
    expect((await t.post(`/api/agents/${t.agent.id}/wakeup`)).status).toBe(202);
    const daily = await t.post(`/api/agents/${t.agent.id}/wakeup`);
    expect(daily.status).toBe(402);
    expect(await daily.json()).toMatchObject({ period: 'daily', limitCents: 25 });

    await t.patch(`/api/companies/${t.company.id}/budgets`, { budgetMonthlyCents: 40 });
    t.setClock('2026-12-19T05:00:00Z');
    const monthly = await t.post(`/api/agents/${t.agent.id}/wakeup`);
    expect(monthly.status).toBe(402);
    expect(await monthly.json()).toMatchObject({ error: 'budget_exceeded', period: 'monthly', scope: 'company', periodKey: '2026-12' });

    // Next month resets the monthly counter
    t.setClock('2027-01-01T00:00:00Z');
    expect((await t.post(`/api/agents/${t.agent.id}/wakeup`)).status).toBe(202);
  });

  it('persists daily/monthly buckets across restarts and migrates legacy lifetime spend', async () => {
    const t = await setup({ cost: 15 });
    await t.patch(`/api/companies/${t.company.id}/budgets`, { budgetDailyCents: 15 });
    expect((await t.post(`/api/agents/${t.agent.id}/wakeup`)).status).toBe(202);

    const reloaded = new RunnerStore(join(t.dir, 'work2'), join(t.dir, 'state.json'), { now: () => new Date('2026-12-18T12:00:00Z') });
    expect(reloaded.checkBudget(reloaded.getCompany(t.company.id)!, reloaded.getAgent(t.agent.id)!)).toMatchObject({ period: 'daily' });

    // Legacy state file without period buckets
    const legacyFile = join(t.dir, 'legacy.json');
    writeFileSync(legacyFile, JSON.stringify({
      companies: { cmp_old: { id: 'cmp_old', name: 'Old', description: '', budgetMonthlyCents: 100, spentCents: 100, createdAt: '2026-12-01T00:00:00Z' } },
      agents: { agt_old: { id: 'agt_old', companyId: 'cmp_old', name: 'A', role: 'r', title: 't', reportsTo: null, capabilities: '', status: 'active', budgetMonthlyCents: null, spentCents: 100, skills: [], createdAt: '2026-12-01T00:00:00Z' } },
    }));
    const legacy = new RunnerStore(join(t.dir, 'work3'), legacyFile, { now: () => new Date('2026-12-18T12:00:00Z') });
    expect(legacy.checkBudget(legacy.getCompany('cmp_old')!, legacy.getAgent('agt_old')!)).toMatchObject({ period: 'monthly', scope: 'company' });
  });

  it('rejects runs for an agent of another company and validates budget payloads', async () => {
    const t = await setup({ cost: 0 });
    const other = t.store.createCompany('Beta', '');
    expect((await t.post(`/api/companies/${other.id}/runs`, { agentId: t.agent.id })).status).toBe(404);
    expect((await t.post(`/api/companies/${t.company.id}/runs`, {})).status).toBe(400);
    expect((await t.patch(`/api/companies/${t.company.id}/budgets`, { budgetDailyCents: -1 })).status).toBe(400);
    const status = await t.app.request(`/api/companies/${t.company.id}/budgets`, { headers: AUTH });
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ budget: { day: '2026-12-18', month: '2026-12' } });
  });
});
