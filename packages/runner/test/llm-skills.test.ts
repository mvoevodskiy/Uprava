import { createServer, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PaperclipExecutionAdapter } from '@uprava/execution-port';
import { createLlmExecutor, createRunnerApp, RunnerStore } from '../src';

interface LlmReq { body: { messages?: Array<{ role: string; content: string }> } }

async function startMockLlm() {
  const requests: LlmReq[] = [];
  const server = createServer((req, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      let body: LlmReq['body'] = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* ignore */ }
      requests.push({ body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Result ' + requests.length }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('failed to bind mock llm server');
  return { baseUrl: `http://127.0.0.1:${addr.port}/v1`, requests, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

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

async function waitForTerminal(adapter: PaperclipExecutionAdapter, runId: string, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const h = await adapter.run.get(runId as never);
    if (h.status !== 'queued' && h.status !== 'running') return h;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out waiting for run ${runId}`);
}

const systemOf = (r: LlmReq) => r.body.messages?.find((m) => m.role === 'system')?.content ?? '';

describe('@uprava/runner compiled skill in the model system prompt', () => {
  const tempDirs: string[] = [];
  const servers: Array<{ close: () => Promise<void> }> = [];
  afterEach(async () => {
    while (servers.length) await servers.pop()!.close();
    while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
  });

  it('puts the synced compiled skill v1 into the system prompt and switches to v2 after redeploy', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'uprava-llm-skills-'));
    tempDirs.push(dir);
    const llm = await startMockLlm();
    servers.push(llm);

    const store = new RunnerStore(join(dir, 'work'), join(dir, 'state.json'));
    const executor = createLlmExecutor(
      { baseUrl: llm.baseUrl, apiKey: 'test-llm-key', model: 'gpt-4o-mini' },
      {
        getAgent: (id) => { const a = store.getAgent(id); return a ? { role: a.role, name: a.name } : undefined; },
        getAgentSkill: (id) => store.activeSkill(id),
      },
    );
    const app = createRunnerApp({ store, executor, apiToken: 'runner-secret' });
    const adapter = makeAdapter(app);

    const companyRef = await adapter.company.ensure({ idempotencyKey: 'co-sk', slug: 'skills', name: 'Skills' });
    const spec = {
      companyRef, roleKey: 'cto', displayName: 'Skills CTO', documentVersionId: 'unassigned', documentContentHash: '0'.repeat(64),
      binding: { level: 'holding' as const, provider: 'claude_code' as const, login: { kind: 'cli_subscription' as const } }, isTemporary: false,
    };
    const execAgentId = await adapter.agent.hire({ idempotencyKey: 'hire-sk', spec });
    const policy = { allowedTools: [], deniedTools: ['payment.create_invoice'], network: 'model_only' as const, maxReviewRounds: 2, databaseAccess: false as const };

    const v1Text = '# CTO skill v1\nAnswer with a short plan: goal, steps, risks.';
    const v2Text = '# CTO skill v2\nAnswer as a table: task | result | acceptance criteria.';

    // Deploy v1 through skills/sync with the full compiled text.
    await adapter.skill.deploy({ idempotencyKey: 'skill-v1', agentId: execAgentId, documentVersionId: 'ver-1', contentHash: 'a'.repeat(64), content: v1Text, title: 'CTO skill', version: 1 });
    expect(store.activeSkill(execAgentId)).toMatchObject({ documentVersionId: 'ver-1', content: v1Text, version: 1 });

    const run1 = await adapter.run.start({ idempotencyKey: 'run-sk-1', agent: { ...spec, execAgentId }, initiativeId: 'ini-1', prompt: 'Plan the release', toolPolicy: policy, wallClockLimitSeconds: 60 });
    expect((await waitForTerminal(adapter, run1.runId)).status).toBe('finished');
    expect(llm.requests).toHaveLength(1);
    const sys1 = systemOf(llm.requests[0]!);
    expect(sys1).toContain('Compiled skill instructions');
    expect(sys1).toContain(v1Text);
    expect(sys1).not.toContain(v2Text);

    // Change the compiled skill to v2: the next run must carry the new text.
    await adapter.skill.deploy({ idempotencyKey: 'skill-v2', agentId: execAgentId, documentVersionId: 'ver-2', contentHash: 'b'.repeat(64), content: v2Text, title: 'CTO skill', version: 2 });
    const run2 = await adapter.run.start({ idempotencyKey: 'run-sk-2', agent: { ...spec, documentVersionId: 'ver-2', execAgentId }, initiativeId: 'ini-1', prompt: 'Assess risks', toolPolicy: policy, wallClockLimitSeconds: 60 });
    expect((await waitForTerminal(adapter, run2.runId)).status).toBe('finished');
    expect(llm.requests).toHaveLength(2);
    const sys2 = systemOf(llm.requests[1]!);
    expect(sys2).toContain(v2Text);
    expect(sys2).not.toContain(v1Text);

    const events = await adapter.run.events(run2.runId);
    expect(events.some((e) => e.type === 'Transcript' && e.chunk.includes('Result 2'))).toBe(true);
  });

  it('prefers the compiled skill sent with the run itself over the synced one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'uprava-llm-skills-run-'));
    tempDirs.push(dir);
    const llm = await startMockLlm();
    servers.push(llm);
    const store = new RunnerStore(join(dir, 'work'), join(dir, 'state.json'));
    const executor = createLlmExecutor({ baseUrl: llm.baseUrl, apiKey: 'test-llm-key', model: 'gpt-4o-mini' }, { getAgentSkill: (id) => store.activeSkill(id) });
    const app = createRunnerApp({ store, executor, apiToken: 'runner-secret' });
    const adapter = makeAdapter(app);
    const companyRef = await adapter.company.ensure({ idempotencyKey: 'co-sk2', slug: 'skills2', name: 'Skills 2' });
    const spec = {
      companyRef, roleKey: 'cfo', displayName: 'Skills CFO', documentVersionId: 'ver-a', documentContentHash: 'c'.repeat(64),
      binding: { level: 'holding' as const, provider: 'claude_code' as const, login: { kind: 'cli_subscription' as const } }, isTemporary: false,
    };
    const execAgentId = await adapter.agent.hire({ idempotencyKey: 'hire-sk2', spec });
    await adapter.skill.deploy({ idempotencyKey: 'skill-a', agentId: execAgentId, documentVersionId: 'ver-a', contentHash: 'c'.repeat(64), content: 'SYNCED SKILL TEXT', version: 1 });
    const run = await adapter.run.start({
      idempotencyKey: 'run-sk-3', agent: { ...spec, execAgentId }, initiativeId: 'ini-2', prompt: 'Report cash', compiledSkill: 'RUN SKILL TEXT V3', skillTitle: 'CFO skill', skillVersion: 3,
      toolPolicy: { allowedTools: [], deniedTools: [], network: 'model_only', maxReviewRounds: 2, databaseAccess: false }, wallClockLimitSeconds: 60,
    });
    expect((await waitForTerminal(adapter, run.runId)).status).toBe('finished');
    const sys = systemOf(llm.requests[0]!);
    expect(sys).toContain('RUN SKILL TEXT V3');
    expect(sys).not.toContain('SYNCED SKILL TEXT');
  });
});
