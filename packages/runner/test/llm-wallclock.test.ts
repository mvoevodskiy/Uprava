import { createServer, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PaperclipExecutionAdapter } from '@uprava/execution-port';
import { createLlmExecutor, createRunnerApp, RunnerStore, type LlmConfig } from '../src';

async function startMockLlmServer(handler: (n: number, res: ServerResponse) => void) {
  let count = 0;
  const server = createServer((req, res) => {
    req.on('data', () => { /* drain */ });
    req.on('end', () => { count++; handler(count, res); });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('failed to bind mock llm server');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    count: () => count,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

function reply(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}
const completion = { model: 'm', choices: [{ message: { content: 'done after a slow answer' } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };

function makeAdapter(app: ReturnType<typeof createRunnerApp>) {
  return new PaperclipExecutionAdapter({
    baseUrl: 'http://runner.local',
    apiTokenRef: 'runner-tok',
    resolveSecret: async () => 'runner-secret',
    fetch: (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      return Promise.resolve(app.request(url.replace('http://runner.local', ''), init));
    },
  });
}

async function waitForTerminal(adapter: PaperclipExecutionAdapter, runId: string, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const h = await adapter.run.get(runId as never);
    if (h.status !== 'queued' && h.status !== 'running') return h;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out waiting for run ${runId}`);
}

async function startRun(adapter: PaperclipExecutionAdapter, key: string, wallClockLimitSeconds: number) {
  const companyRef = await adapter.company.ensure({ idempotencyKey: `co-${key}`, slug: `co-${key}`, name: key });
  const spec = {
    companyRef, roleKey: 'architect', displayName: 'Architect', documentVersionId: 'd', documentContentHash: 'a'.repeat(64),
    binding: { level: 'holding' as const, provider: 'claude_code' as const, login: { kind: 'cli_subscription' as const } }, isTemporary: false,
  };
  const execAgentId = await adapter.agent.hire({ idempotencyKey: `h-${key}`, spec });
  return adapter.run.start({
    idempotencyKey: `r-${key}`, agent: { ...spec, execAgentId }, initiativeId: `i-${key}`, prompt: 'Write the spec',
    toolPolicy: { allowedTools: [], deniedTools: [], network: 'model_only', maxReviewRounds: 1, databaseAccess: false },
    wallClockLimitSeconds,
  });
}

describe('@uprava/runner LLM wall-clock limit and transient gateway retries', () => {
  const tempDirs: string[] = [];
  const servers: Array<{ close: () => Promise<void> }> = [];
  afterEach(async () => {
    while (servers.length) await servers.pop()!.close();
    while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
  });

  async function setup(handler: (n: number, res: ServerResponse) => void, cfg: Partial<LlmConfig> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'uprava-llm-wall-'));
    tempDirs.push(dir);
    const llm = await startMockLlmServer(handler);
    servers.push(llm);
    const store = new RunnerStore(join(dir, 'work'));
    const executor = createLlmExecutor({ baseUrl: llm.baseUrl, apiKey: 'k', model: 'm', enableTools: false, retryDelayMs: 30, ...cfg });
    const app = createRunnerApp({ store, executor, apiToken: 'runner-secret' });
    return { llm, adapter: makeAdapter(app) };
  }

  it('honours wallClockLimitSeconds above the 120 s default and above cfg.timeoutMs', async () => {
    // Configured default is 300 ms; the run asks for 5 s. The gateway answers after 900 ms.
    const { adapter } = await setup((_n, res) => { setTimeout(() => { if (!res.writableEnded) reply(res, 200, completion); }, 900); }, { timeoutMs: 300 });
    const run = await startRun(adapter, 'wall-long', 5);
    const h = await waitForTerminal(adapter, run.runId);
    expect(h.status).toBe('finished');
  });

  it('still stops the run when its own wallClockLimitSeconds elapses', async () => {
    const { adapter } = await setup((_n, res) => { setTimeout(() => { if (!res.writableEnded) reply(res, 200, completion); }, 8_000); }, { timeoutMs: 300 });
    const run = await startRun(adapter, 'wall-short', 5);
    const started = Date.now();
    const h = await waitForTerminal(adapter, run.runId);
    expect(h.status).toBe('failed');
    expect(Date.now() - started).toBeGreaterThanOrEqual(4_500);
    const events = await adapter.run.events(run.runId);
    expect(JSON.stringify(events)).toMatch(/wall-clock timeout after 5s/);
  }, 20_000);

  it('retries transient 502/503 responses and finishes the run', async () => {
    const { adapter, llm } = await setup((n, res) => {
      if (n === 1) return reply(res, 502, { error: 'bad gateway' });
      if (n === 2) return reply(res, 503, { error: 'unavailable' });
      return reply(res, 200, completion);
    });
    const run = await startRun(adapter, 'retry-502', 60);
    const h = await waitForTerminal(adapter, run.runId);
    expect(h.status).toBe('finished');
    expect(llm.count()).toBe(3);
  });

  it('gives up after five retries when the gateway keeps answering 504', async () => {
    const { adapter, llm } = await setup((_n, res) => reply(res, 504, { error: 'gateway timeout' }));
    const run = await startRun(adapter, 'retry-504', 60);
    const h = await waitForTerminal(adapter, run.runId);
    expect(h.status).toBe('failed');
    expect(llm.count()).toBe(6);
  });

  it('does not retry a permanent 400 error', async () => {
    const { adapter, llm } = await setup((_n, res) => reply(res, 400, { error: 'bad request' }));
    const run = await startRun(adapter, 'no-retry-400', 60);
    const h = await waitForTerminal(adapter, run.runId);
    expect(h.status).toBe('failed');
    expect(llm.count()).toBe(1);
  });

  it('retries when a single gateway request exceeds the per-request timeout', async () => {
    const { adapter, llm } = await setup((n, res) => {
      if (n === 1) { setTimeout(() => { if (!res.writableEnded) reply(res, 200, completion); }, 3_000); return; }
      reply(res, 200, completion);
    }, { perRequestTimeoutMs: 1_000 });
    const run = await startRun(adapter, 'retry-req-timeout', 60);
    const h = await waitForTerminal(adapter, run.runId);
    expect(h.status).toBe('finished');
    expect(llm.count()).toBe(2);
  });
});
