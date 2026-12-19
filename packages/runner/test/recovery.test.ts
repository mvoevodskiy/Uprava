import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RunnerLifecycle } from '../src/lifecycle';
import { createRunnerApp } from '../src/server';
import { RunnerStore, type RunnerRun } from '../src/store';
import type { RunCallbacks, RunExecutor } from '../src/executor';

const dirs: string[] = [];
function makePaths() {
  const dir = mkdtempSync(join(tmpdir(), 'uprava-recovery-'));
  dirs.push(dir);
  return { workRoot: join(dir, 'work'), stateFile: join(dir, 'state.json') };
}

afterEach(() => {
  while (dirs.length) {
    rmSync(dirs.pop()!, { recursive: true, force: true });
  }
});

describe('Runner graceful shutdown & crash recovery', () => {
  it('automatically detects and resumes orphaned running and queued runs after crash/restart', () => {
    const { workRoot, stateFile } = makePaths();
    // Simulate first process creating runs and crashing mid-flight
    const store1 = new RunnerStore(workRoot, stateFile);
    const co = store1.createCompany('TestCo', '');
    const ag = store1.hireAgent({ companyId: co.id, name: 'Dev', role: 'developer', title: 'Dev', reportsTo: null, capabilities: '' });
    const r1 = store1.createRun(co.id, ag.id, { prompt: 'Build feature A' });
    store1.setRunStatus(r1.id, 'running');
    store1.appendEvent(r1.id, 'tool_call', 'write_file', { tool: 'write_file', phase: 'call' });
    const r2 = store1.createRun(co.id, ag.id, { prompt: 'Build feature B' });
    // r2 stays queued

    // Second process boots from the same persisted stateFile
    const store2 = new RunnerStore(workRoot, stateFile);
    const startedPrompts: Record<string, string> = {};
    const exec: RunExecutor = {
      start(run: RunnerRun, cb: RunCallbacks) {
        startedPrompts[run.id] = String(run.payload.prompt ?? '');
        cb.onStarted();
        cb.onFinished('resumed and completed');
      },
      cancel: () => false,
    };
    const lifecycle = new RunnerLifecycle(store2, exec, { maxRecoveryAttempts: 3 });
    const report = lifecycle.recoverInterruptedRuns();

    expect(report.abandoned).toEqual([]);
    expect(report.recovered.sort()).toEqual([r1.id, r2.id].sort());
    expect(store2.getRun(r1.id)?.status).toBe('succeeded');
    expect(store2.getRun(r2.id)?.status).toBe('succeeded');
    expect(store2.getRun(r1.id)?.recoveryAttempts).toBe(1);
    expect(startedPrompts[r1.id]).toContain('write_file');
    expect(startedPrompts[r1.id]).toContain('Build feature A');
    expect(store2.getRun(r1.id)?.events.some((e) => e.eventType === 'recovery_scheduled')).toBe(true);
  });

  it('abandons poison-pill runs after maxRecoveryAttempts and runs of paused/terminated agents', () => {
    const { workRoot, stateFile } = makePaths();
    const store1 = new RunnerStore(workRoot, stateFile);
    const co = store1.createCompany('TestCo', '');
    const activeAg = store1.hireAgent({ companyId: co.id, name: 'Active', role: 'developer', title: 'Dev', reportsTo: null, capabilities: '' });
    const pausedAg = store1.hireAgent({ companyId: co.id, name: 'Paused', role: 'developer', title: 'Dev', reportsTo: null, capabilities: '' });
    store1.setAgentStatus(pausedAg.id, 'paused');

    const poison = store1.createRun(co.id, activeAg.id, { prompt: 'Crash loop' });
    store1.setRunStatus(poison.id, 'running');
    store1.incrementRecoveryAttempts(poison.id);
    store1.incrementRecoveryAttempts(poison.id);

    const pausedRun = store1.createRun(co.id, pausedAg.id, { prompt: 'Should not resume' });
    store1.setRunStatus(pausedRun.id, 'running');

    const store2 = new RunnerStore(workRoot, stateFile);
    let startedCount = 0;
    const exec: RunExecutor = {
      start() { startedCount += 1; },
      cancel: () => false,
    };
    const lifecycle = new RunnerLifecycle(store2, exec, { maxRecoveryAttempts: 2 });
    const report = lifecycle.recoverInterruptedRuns();

    expect(startedCount).toBe(0);
    expect(report.recovered).toEqual([]);
    expect(report.abandoned).toHaveLength(2);
    expect(store2.getRun(poison.id)?.status).toBe('failed');
    expect(store2.getRun(pausedRun.id)?.status).toBe('failed');
  });

  it('gracefully rejects new runs during shutdown and preserves interrupted runs for auto-resume on next boot', async () => {
    const { workRoot, stateFile } = makePaths();
    const store1 = new RunnerStore(workRoot, stateFile);
    const co = store1.createCompany('TestCo', '');
    const ag = store1.hireAgent({ companyId: co.id, name: 'Dev', role: 'developer', title: 'Dev', reportsTo: null, capabilities: '' });

    const cancelledIds: string[] = [];
    const callbacks = new Map<string, RunCallbacks>();
    const exec1: RunExecutor = {
      start(run, cb) {
        callbacks.set(run.id, cb);
        cb.onStarted();
      },
      cancel(runId) {
        cancelledIds.push(runId);
        callbacks.get(runId)?.onCancelled();
        return true;
      },
    };
    const lc1 = new RunnerLifecycle(store1, exec1);
    const app = createRunnerApp({ store: store1, executor: exec1, lifecycle: lc1 });

    // Start an in-flight run
    const startRes = await app.request(`/api/agents/${ag.id}/wakeup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ payload: { prompt: 'Long job' } }),
    });
    expect(startRes.status).toBe(202);
    const { run } = (await startRes.json()) as { run: { id: string } };
    expect(store1.getRun(run.id)?.status).toBe('running');

    // Trigger graceful shutdown with short drain timeout
    const shutReport = await lc1.shutdown({ drainTimeoutMs: 20 });
    expect(shutReport.drained).toBe(false);
    expect(shutReport.interruptedRunIds).toEqual([run.id]);
    expect(cancelledIds).toEqual([run.id]);
    // Status MUST stay running (not cancelled) so next boot auto-resumes it
    expect(store1.getRun(run.id)?.status).toBe('running');
    expect(store1.getRun(run.id)?.events.some((e) => e.eventType === 'shutdown_interrupted')).toBe(true);

    // New runs while shutting down must receive 503
    const rejectRes = await app.request(`/api/agents/${ag.id}/wakeup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ payload: { prompt: 'Another job' } }),
    });
    expect(rejectRes.status).toBe(503);

    // Simulate next boot: interrupted run resumes automatically and finishes cleanly
    const store2 = new RunnerStore(workRoot, stateFile);
    const exec2: RunExecutor = {
      start(_r, cb) {
        cb.onStarted();
        cb.onFinished('finished after restart');
      },
      cancel: () => false,
    };
    const lc2 = new RunnerLifecycle(store2, exec2);
    const rec = lc2.recoverInterruptedRuns();
    expect(rec.recovered).toEqual([run.id]);
    expect(store2.getRun(run.id)?.status).toBe('succeeded');
  });
});
