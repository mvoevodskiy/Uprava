import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PaperclipExecutionAdapter } from '@uprava/execution-port';
import { calculateLlmCost, createLlmExecutor, createRunnerApp, parseRoleModels, RunnerStore, type RunExecutor } from '../src';

interface RecordedReq {
  auth: string | undefined;
  body: { model?: string; messages?: Array<{ role: string; content: string }> };
}

async function startMockLlmServer(handler: (req: RecordedReq, res: ServerResponse, rawReq: IncomingMessage) => void) {
  const requests: RecordedReq[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let body: RecordedReq['body'] = {};
      try { body = JSON.parse(text); } catch { /* ignore */ }
      const rec: RecordedReq = { auth: req.headers.authorization, body };
      requests.push(rec);
      handler(rec, res, req);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('failed to bind mock llm server');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function makeAdapter(app: ReturnType<typeof createRunnerApp>, token = 'runner-secret') {
  return new PaperclipExecutionAdapter({
    baseUrl: 'http://runner.local',
    apiTokenRef: 'runner-tok',
    resolveSecret: async () => token,
    fetch: (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      return Promise.resolve(app.request(url.replace('http://runner.local', ''), init));
    },
  });
}

async function waitForTerminal(adapter: PaperclipExecutionAdapter, runId: string, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const h = await adapter.run.get(runId as never);
    if (h.status !== 'queued' && h.status !== 'running') return h;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out waiting for run ${runId}`);
}

describe('@uprava/runner LLM executor & budget enforcement', () => {
  const tempDirs: string[] = [];
  const servers: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    while (servers.length) await servers.pop()!.close();
    while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
  });

  it('parses role models and computes exact micro-USD & conservative cents', () => {
    expect(parseRoleModels('cto=gpt-4o, cfo=claude-sonnet')).toEqual({ cto: 'gpt-4o', cfo: 'claude-sonnet' });
    expect(parseRoleModels('{"CTO":"model-a","ops":"model-b"}')).toEqual({ cto: 'model-a', ops: 'model-b' });
    expect(parseRoleModels('')).toEqual({});

    // 100k prompt @ $1/1M = 100_000 micros ($0.10 = 10c), 50k completion @ $4/1M = 200_000 micros ($0.20 = 20c) => 300_000 micros = 30c
    expect(calculateLlmCost({ promptTokens: 100_000, completionTokens: 50_000, totalTokens: 150_000 }, { inputUsdPer1M: 1, outputUsdPer1M: 4 }))
      .toEqual({ usdMicros: 300_000, costCents: 30 });
    // Tiny positive usage rounds conservatively up to 1 cent
    expect(calculateLlmCost({ promptTokens: 100, completionTokens: 50, totalTokens: 150 }, { inputUsdPer1M: 0.15, outputUsdPer1M: 0.60 }))
      .toEqual({ usdMicros: 45, costCents: 1 });
  });

  it('calls OpenAI-compatible server, routes by role, emits CostEvent, and blocks next run on budget exhaustion', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'uprava-llm-'));
    tempDirs.push(dir);

    const llmServer = await startMockLlmServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: req.body.model,
        choices: [{ message: { role: 'assistant', content: 'Architecture plan ready.' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 50_000, completion_tokens: 25_000, total_tokens: 75_000 },
      }));
    });
    servers.push(llmServer);

    const store = new RunnerStore(join(dir, 'work'), join(dir, 'state.json'));
    const executor = createLlmExecutor(
      {
        baseUrl: llmServer.baseUrl,
        apiKey: 'test-llm-key',
        model: 'gpt-4o-mini',
        roleModels: { cto: 'gpt-4o-cto' },
        // 50k * $2/1M = 100_000 micros ($0.10) + 25k * $8/1M = 200_000 micros ($0.20) = 300_000 micros = 30 cents
        inputUsdPer1M: 2.0,
        outputUsdPer1M: 8.0,
      },
      {
        getAgent: (id) => {
          const a = store.getAgent(id);
          return a ? { role: a.role, name: a.name } : undefined;
        },
      },
    );
    const app = createRunnerApp({ store, executor, apiToken: 'runner-secret' });
    const adapter = makeAdapter(app);

    const companyRef = await adapter.company.ensure({ idempotencyKey: 'co-1', slug: 'alpha', name: 'Alpha' });
    // Budget = 25 cents; first run costs 30 cents -> completes, records cost, then blocks second run!
    await adapter.budget.set({ idempotencyKey: 'bud-1', scope: { companyRef }, usdCents: 25 });

    const spec = {
      companyRef,
      roleKey: 'cto',
      displayName: 'Alpha CTO',
      documentVersionId: 'doc-1',
      documentContentHash: 'a'.repeat(64),
      binding: { level: 'holding' as const, provider: 'claude_code' as const, login: { kind: 'cli_subscription' as const } },
      isTemporary: false,
    };
    const execAgentId = await adapter.agent.hire({ idempotencyKey: 'hire-1', spec });

    const run1 = await adapter.run.start({
      idempotencyKey: 'run-1',
      agent: { ...spec, execAgentId },
      initiativeId: 'ini-1',
      prompt: 'Design the billing module',
      toolPolicy: { allowedTools: [], deniedTools: ['payment.create_invoice'], network: 'model_only', maxReviewRounds: 2, databaseAccess: false },
      wallClockLimitSeconds: 60,
    });

    const finished = await waitForTerminal(adapter, run1.runId);
    expect(finished.status).toBe('finished');

    // Verify OpenAI-compatible request auth & role routing
    expect(llmServer.requests).toHaveLength(1);
    expect(llmServer.requests[0]!.auth).toBe('Bearer test-llm-key');
    expect(llmServer.requests[0]!.body.model).toBe('gpt-4o-cto');

    // Verify CostEvent & Transcript mapped through PaperclipExecutionAdapter
    const events = await adapter.run.events(run1.runId);
    const costEv = events.find((e) => e.type === 'CostEvent');
    expect(costEv).toBeDefined();
    if (costEv && costEv.type === 'CostEvent') {
      expect(costEv.tokensIn).toBe(50_000);
      expect(costEv.tokensOut).toBe(25_000);
      expect(costEv.usdMicros).toBe(300_000);
    }
    expect(events.some((e) => e.type === 'Transcript' && e.chunk.includes('Architecture plan ready.'))).toBe(true);

    // Verify artifact persisted in isolated workspace
    const runRecord = store.getRun(run1.runId)!;
    const output = readFileSync(join(runRecord.workDir, '.uprava-llm-output.md'), 'utf8');
    expect(output).toContain('Architecture plan ready.');

    // Verify spentCents updated & second run is hard-blocked by company budget!
    expect(store.getCompany(companyRef)!.spentCents).toBe(30);
    await expect(
      adapter.run.start({
        idempotencyKey: 'run-2',
        agent: { ...spec, execAgentId },
        initiativeId: 'ini-1',
        prompt: 'Second run must be blocked',
        toolPolicy: { allowedTools: [], deniedTools: ['payment.create_invoice'], network: 'model_only', maxReviewRounds: 2, databaseAccess: false },
        wallClockLimitSeconds: 60,
      }),
    ).rejects.toThrow(/budget|400|invalid/i);
  });

  it('cancels an in-flight LLM request via Kill Switch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'uprava-llm-cancel-'));
    tempDirs.push(dir);

    let pendingTimer: NodeJS.Timeout | undefined;
    const llmServer = await startMockLlmServer((_req, res, rawReq) => {
      pendingTimer = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: 'too late' } }] }));
        }
      }, 10_000);
      rawReq.on('close', () => { if (pendingTimer) clearTimeout(pendingTimer); });
    });
    servers.push(llmServer);

    const store = new RunnerStore(join(dir, 'work'));
    const executor = createLlmExecutor({ baseUrl: llmServer.baseUrl, apiKey: 'k', model: 'm' });
    const app = createRunnerApp({ store, executor, apiToken: 'runner-secret' });
    const adapter = makeAdapter(app);

    const companyRef = await adapter.company.ensure({ idempotencyKey: 'co-c', slug: 'beta', name: 'Beta' });
    const spec = {
      companyRef, roleKey: 'dev', displayName: 'Dev', documentVersionId: 'd', documentContentHash: 'b'.repeat(64),
      binding: { level: 'holding' as const, provider: 'claude_code' as const, login: { kind: 'cli_subscription' as const } }, isTemporary: false,
    };
    const execAgentId = await adapter.agent.hire({ idempotencyKey: 'h-c', spec });

    const run = await adapter.run.start({
      idempotencyKey: 'r-c', agent: { ...spec, execAgentId }, initiativeId: 'i-c', prompt: 'Slow task',
      toolPolicy: { allowedTools: [], deniedTools: [], network: 'model_only', maxReviewRounds: 1, databaseAccess: false },
      wallClockLimitSeconds: 60,
    });

    await new Promise((r) => setTimeout(r, 40));
    await adapter.run.cancel({ idempotencyKey: 'cancel-1', runId: run.runId });
    const after = await waitForTerminal(adapter, run.runId);
    expect(after.status).toBe('cancelled');
    if (pendingTimer) clearTimeout(pendingTimer);
  });

  it('falls back cleanly to sandbox executor when apiKey is unset', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'uprava-llm-fb-'));
    tempDirs.push(dir);

    let fallbackCalled = false;
    const fallback: RunExecutor = {
      start(_run, cb) {
        fallbackCalled = true;
        cb.onStarted();
        cb.onEvent('transcript', 'sandbox-fallback-ran');
        cb.onFinished('sandbox-fallback-ran');
      },
      cancel: () => false,
    };

    const store = new RunnerStore(join(dir, 'work'));
    const executor = createLlmExecutor({ baseUrl: 'http://127.0.0.1:1/v1', apiKey: '', model: 'm' }, { fallback });
    const app = createRunnerApp({ store, executor, apiToken: 'runner-secret' });
    const adapter = makeAdapter(app);

    const companyRef = await adapter.company.ensure({ idempotencyKey: 'co-f', slug: 'gamma', name: 'Gamma' });
    const spec = {
      companyRef, roleKey: 'ops', displayName: 'Ops', documentVersionId: 'd', documentContentHash: 'c'.repeat(64),
      binding: { level: 'holding' as const, provider: 'claude_code' as const, login: { kind: 'cli_subscription' as const } }, isTemporary: false,
    };
    const execAgentId = await adapter.agent.hire({ idempotencyKey: 'h-f', spec });
    const run = await adapter.run.start({
      idempotencyKey: 'r-f', agent: { ...spec, execAgentId }, initiativeId: 'i-f', prompt: 'Fallback check',
      toolPolicy: { allowedTools: [], deniedTools: [], network: 'model_only', maxReviewRounds: 1, databaseAccess: false },
      wallClockLimitSeconds: 30,
    });
    const after = await waitForTerminal(adapter, run.runId);
    expect(fallbackCalled).toBe(true);
    expect(after.status).toBe('finished');
  });
});
