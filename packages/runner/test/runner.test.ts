import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PaperclipExecutionAdapter, ExecutionPortError } from '@uprava/execution-port';
import { createRunnerApp, RunnerStore, type RunCallbacks, type RunExecutor, type RunnerRun } from '../src';

function createFakeExecutor() {
  const running = new Map<string, { run: RunnerRun; cb: RunCallbacks }>();
  const cancelled: string[] = [];
  const executor: RunExecutor = {
    start(run, cb) {
      running.set(run.id, { run, cb });
      cb.onStarted();
      cb.onEvent('transcript', `started in ${run.workDir}`);
    },
    cancel(runId) {
      if (!running.has(runId)) return false;
      running.delete(runId);
      cancelled.push(runId);
      return true;
    },
  };
  return { executor, running, cancelled };
}

describe('@uprava/runner <-> PaperclipExecutionAdapter', () => {
  const temps: string[] = [];
  afterEach(() => {
    while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
  });

  function setup(apiToken = 'secret-runner-token') {
    const dir = mkdtempSync(join(tmpdir(), 'uprava-runner-test-'));
    temps.push(dir);
    const store = new RunnerStore(join(dir, 'work'), join(dir, 'state.json'));
    const fake = createFakeExecutor();
    const app = createRunnerApp({ store, executor: fake.executor, apiToken });
    const appFetch: typeof fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      return Promise.resolve(app.request(url, init));
    };
    const adapter = new PaperclipExecutionAdapter({
      baseUrl: 'http://runner.local',
      apiToken,
      companyPrefix: 'uprava:',
      fetch: appFetch,
    });
    return { dir, store, fake, app, adapter, appFetch };
  }

  it('completes full lifecycle: health, company, hire, budget, skill, issue, run, dedupe, events, kill-switch', async () => {
    const { store, fake, adapter } = setup();

    expect(await adapter.health()).toEqual({ ok: true });

    const c1 = await adapter.company.ensure({ idempotencyKey: 'c1', slug: 'alpha', name: 'Alpha' });
    const c1Again = await adapter.company.ensure({ idempotencyKey: 'c1', slug: 'alpha', name: 'Alpha' });
    expect(c1Again).toBe(c1);

    const agentId = await adapter.agent.hire({
      idempotencyKey: 'h1',
      spec: {
        companyRef: c1,
        roleKey: 'cto',
        displayName: 'CTO Alpha',
        documentVersionId: 'doc-1',
        documentContentHash: 'sha256:abc',
        isTemporary: false, binding: { provider: 'claude_code', level: 'holding', login: { kind: 'api_key', secretRef: 'vault://llm/openai' } },
      },
    });
    const tree = await adapter.agent.tree(c1);
    expect(tree).toHaveLength(1);
    expect(tree[0]).toMatchObject({ agentId, roleKey: 'cto', status: 'active' });

    await adapter.budget.set({ idempotencyKey: 'b1', scope: { companyRef: c1 }, usdCents: 5000 });
    await adapter.skill.deploy({ idempotencyKey: 's1', agentId, documentVersionId: 'doc-1', contentHash: 'sha256:abc' });

    const issueId = await adapter.issue.create({ idempotencyKey: 'i1', companyRef: c1, title: 'Ship MVP', body: 'Build v1', assignee: agentId });
    await adapter.issue.comment({ idempotencyKey: 'ic1', issueId, body: 'Starting work' });
    await adapter.issue.cancel({ idempotencyKey: 'ix1', issueId });

    const toolPolicy = { allowedTools: ['shell'], deniedTools: [], databaseAccess: false as const, network: 'none' as const, maxReviewRounds: 2 };
    const handle = await adapter.run.start({
      idempotencyKey: 'r1',
      initiativeId: 'init-1',
      issueId,
      prompt: 'Execute task',
      wallClockLimitSeconds: 60,
      toolPolicy,
      agent: {
        companyRef: c1,
        execAgentId: agentId,
        roleKey: 'cto',
        displayName: 'CTO Alpha',
        documentVersionId: 'doc-1',
        documentContentHash: 'sha256:abc',
        isTemporary: false, binding: { provider: 'claude_code', level: 'holding', login: { kind: 'api_key', secretRef: 'vault://llm/openai' } },
      },
    });
    expect(handle.deduplicated).toBe(false);

    // Isolated per-company directory created on disk
    const storedRun = store.getRun(handle.runId)!;
    expect(storedRun.workDir).toContain(`/${c1}/${handle.runId}`);
    expect(existsSync(storedRun.workDir)).toBe(true);

    // Idempotent replay does not start a second run
    const replay = await adapter.run.start({
      idempotencyKey: 'r1',
      initiativeId: 'init-1',
      issueId,
      prompt: 'Execute task',
      wallClockLimitSeconds: 60,
      toolPolicy,
      agent: {
        companyRef: c1,
        execAgentId: agentId,
        roleKey: 'cto',
        displayName: 'CTO Alpha',
        documentVersionId: 'doc-1',
        documentContentHash: 'sha256:abc',
        isTemporary: false, binding: { provider: 'claude_code', level: 'holding', login: { kind: 'api_key', secretRef: 'vault://llm/openai' } },
      },
    });
    expect(replay.runId).toBe(handle.runId);
    expect(replay.deduplicated).toBe(true);

    // Events returned in order
    const events = await adapter.run.events(handle.runId, 0);
    expect(events.map((e) => e.type)).toEqual(['RunQueued', 'RunStarted', 'Transcript']);

    // Real Kill Switch cancels live executor process
    await adapter.run.cancel({ idempotencyKey: 'k1', runId: handle.runId });
    expect(fake.cancelled).toContain(handle.runId);
    expect((await adapter.run.get(handle.runId)).status).toBe('cancelled');
  });

  it('enforces Bearer auth, budget exhaustion, and terminate-kills-active-runs', async () => {
    const { store, fake, appFetch, adapter } = setup('top-secret');

    const badAdapter = new PaperclipExecutionAdapter({ baseUrl: 'http://runner.local', apiToken: 'wrong', fetch: appFetch });
    await expect(badAdapter.company.ensure({ idempotencyKey: 'x', slug: 's', name: 'S' })).rejects.toBeInstanceOf(ExecutionPortError);

    const c1 = await adapter.company.ensure({ idempotencyKey: 'c2', slug: 'beta', name: 'Beta' });
    const agentId = await adapter.agent.hire({
      idempotencyKey: 'h2',
      spec: {
        companyRef: c1, roleKey: 'engineer', displayName: 'Dev Beta', documentVersionId: 'd2', documentContentHash: 'h2',
        isTemporary: false, binding: { provider: 'claude_code', level: 'holding', login: { kind: 'api_key', secretRef: 'vault://llm/openai' } },
      },
    });
    await adapter.budget.set({ idempotencyKey: 'b2', scope: { companyRef: c1 }, usdCents: 0 });

    const toolPolicy = { allowedTools: ['shell'], deniedTools: [], databaseAccess: false as const, network: 'none' as const, maxReviewRounds: 1 };
    await expect(adapter.run.start({
      idempotencyKey: 'r-over',
      initiativeId: 'init-2',
      prompt: 'Spend',
      wallClockLimitSeconds: 30,
      toolPolicy,
      agent: {
        companyRef: c1, execAgentId: agentId, roleKey: 'engineer', displayName: 'Dev Beta', documentVersionId: 'd2', documentContentHash: 'h2',
        isTemporary: false, binding: { provider: 'claude_code', level: 'holding', login: { kind: 'api_key', secretRef: 'vault://llm/openai' } },
      },
    })).rejects.toMatchObject({ code: 'invalid_state' });

    // Raise budget, start run, then terminate agent -> must kill active run
    await adapter.budget.set({ idempotencyKey: 'b3', scope: { companyRef: c1 }, usdCents: 1000 });
    const handle = await adapter.run.start({
      idempotencyKey: 'r-live',
      initiativeId: 'init-3',
      prompt: 'Work',
      wallClockLimitSeconds: 30,
      toolPolicy,
      agent: {
        companyRef: c1, execAgentId: agentId, roleKey: 'engineer', displayName: 'Dev Beta', documentVersionId: 'd2', documentContentHash: 'h2',
        isTemporary: false, binding: { provider: 'claude_code', level: 'holding', login: { kind: 'api_key', secretRef: 'vault://llm/openai' } },
      },
    });
    await adapter.agent.setStatus({ idempotencyKey: 'term1', agentId, status: 'terminated' });
    expect(fake.cancelled).toContain(handle.runId);
    expect(store.getRun(handle.runId)?.status).toBe('cancelled');
  });
});
