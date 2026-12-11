import { describe, expect, it } from 'vitest';
import { MockExecutionAdapter, ExecutionPortError, type AgentSpec, type RunRequest, type ExecutionPort } from '../src/index';

async function setup() {
  const port: ExecutionPort = new MockExecutionAdapter({ sessions: { s1: { personRef: 'p1', displayName: 'Михаил' } } });
  const co = await port.company.ensure({ idempotencyKey: 'co-a', slug: 'a', name: 'Компания A' });
  const spec: AgentSpec = {
    companyRef: co, roleKey: 'cto', displayName: 'CTO', documentVersionId: 'dv1', documentContentHash: 'h1',
    binding: { level: 'holding', provider: 'claude_code', login: { kind: 'cli_subscription' } }, isTemporary: false,
  };
  const agentId = await port.agent.hire({ idempotencyKey: 'hire-cto', spec });
  return { port, co, spec, agentId };
}

const req = (spec: AgentSpec, key = 'run-1'): RunRequest => ({
  idempotencyKey: key, agent: spec, initiativeId: 'ini-1', prompt: 'do it', wallClockLimitSeconds: 1800,
  toolPolicy: { allowedTools: ['coding.execute'], deniedTools: ['payment.create_invoice'], network: 'model_only', maxReviewRounds: 3, databaseAccess: false },
});

describe('MockExecutionAdapter', () => {
  it('company.ensure is idempotent by slug', async () => {
    const { port, co } = await setup();
    expect(await port.company.ensure({ idempotencyKey: 'other', slug: 'a', name: 'x' })).toBe(co);
  });

  it('run produces ordered events including a cost event', async () => {
    const { port, spec } = await setup();
    const h = await port.run.start(req(spec));
    expect(h.status).toBe('finished');
    const ev = await port.run.events(h.runId);
    expect(ev.map((e) => e.type)).toEqual(['RunQueued', 'RunStarted', 'Transcript', 'CostEvent', 'RunFinished']);
    expect(ev.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect((await port.run.events(h.runId, 3)).map((e) => e.seq)).toEqual([4, 5]);
  });

  it('same idempotency key → no second run; other payload → conflict', async () => {
    const { port, spec } = await setup();
    const a = await port.run.start(req(spec));
    const b = await port.run.start(req(spec));
    expect(b.runId).toBe(a.runId);
    expect(b.deduplicated).toBe(true);
    await expect(port.run.start({ ...req(spec), prompt: 'other' })).rejects.toMatchObject({ code: 'idempotency_conflict' });
  });

  it('rejects a tool policy that both allows and denies a tool', async () => {
    const { port, spec } = await setup();
    const r = req(spec, 'run-2');
    await expect(port.run.start({ ...r, toolPolicy: { ...r.toolPolicy, allowedTools: ['payment.create_invoice'] } }))
      .rejects.toBeInstanceOf(ExecutionPortError);
  });

  it('skill copy changes only on deploy of an accepted version', async () => {
    const { agentId } = await setup().then(async (s) => {
      await s.port.skill.deploy({ idempotencyKey: 'dep-1', agentId: s.agentId, documentVersionId: 'dv2', contentHash: 'h2' });
      expect((s.port as MockExecutionAdapter).skillOf(s.agentId)).toBe('h2');
      return s;
    });
    expect(agentId).toMatch(/^ag_/);
  });

  it('agent tree and pause; identity.whoami', async () => {
    const { port, co, agentId } = await setup();
    await port.agent.setStatus({ idempotencyKey: 'p1', agentId, status: 'paused' });
    expect(await port.agent.tree(co)).toEqual([{ agentId, roleKey: 'cto', reportsTo: undefined, status: 'paused' }]);
    expect(await port.identity.whoami('s1')).toEqual({ personRef: 'p1', displayName: 'Михаил' });
    expect(await port.identity.whoami('nope')).toBeNull();
  });
});
