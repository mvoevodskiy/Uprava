import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLlmExecutor } from '../src';
import type { RunCallbacks } from '../src/executor';
import type { RunnerRun } from '../src/store';

interface Call { url: string; auth: string | undefined; body: any }

function recorder(respond: (c: Call) => { status: number; json: unknown }) {
  const calls: Call[] = [];
  const f = (async (input: any, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const c: Call = { url, auth: new Headers(init?.headers).get('authorization') ?? undefined, body: JSON.parse(String(init?.body ?? '{}')) };
    calls.push(c);
    const r = respond(c);
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { calls, f };
}

function runIn(dir: string, payload: Record<string, unknown>): RunnerRun {
  const now = new Date().toISOString();
  return { id: 'run-' + Math.random().toString(36).slice(2), companyId: 'co-1', agentId: 'agent-1', status: 'running', workDir: dir, payload, createdAt: now, updatedAt: now, events: [] };
}

function execute(ex: ReturnType<typeof createLlmExecutor>, run: RunnerRun) {
  return new Promise<{ outcome: 'finished' | 'failed'; summary: string; costs: Record<string, unknown>[] }>((resolve) => {
    const costs: Record<string, unknown>[] = [];
    const cb: RunCallbacks = {
      onStarted: () => {},
      onEvent: (type, _m, payload) => { if (type === 'cost' && payload) costs.push(payload); },
      onFinished: (summary) => resolve({ outcome: 'finished', summary, costs }),
      onFailed: (reason) => resolve({ outcome: 'failed', summary: reason, costs }),
      onCancelled: () => resolve({ outcome: 'failed', summary: 'cancelled', costs }),
    };
    ex.start(run, cb);
  });
}

describe('@uprava/runner LLM executor: Uprava subscription proxy', () => {
  const dirs: string[] = [];
  const dir = () => { const d = mkdtempSync(join(tmpdir(), 'uprava-proxy-')); dirs.push(d); return d; };
  afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

  const proxyAnswer = () => ({ status: 200, json: { text: 'Готово через подписку', model: 'gpt-5.2-codex', providerId: 'prov-1', providerType: 'codex', usage: { inputTokens: 21, outputTokens: 6, totalTokens: 27 } } });

  it('routes Codex / Grok subscription runs through the Uprava proxy with the runner bearer', async () => {
    for (const providerType of ['codex', 'grok_build']) {
      const rec = recorder(proxyAnswer);
      const ex = createLlmExecutor({
        baseUrl: 'https://direct.example/v1', apiKey: 'local-key', model: 'gpt-4o-mini', fetch: rec.f,
        proxy: { baseUrl: 'http://uprava-api:3000/', token: 'runner-proxy-bearer' },
      });
      const r = await execute(ex, runIn(dir(), { prompt: 'Сделай отчёт', providerType, providerId: 'prov-1' }));
      expect(r.outcome).toBe('finished');
      expect(r.summary).toBe('Готово через подписку');
      expect(rec.calls).toHaveLength(1);
      expect(rec.calls[0]!.url).toBe('http://uprava-api:3000/api/v1/internal/llm/complete');
      expect(rec.calls[0]!.auth).toBe('Bearer runner-proxy-bearer');
      expect(rec.calls[0]!.body).toMatchObject({ agentId: 'agent-1', providerId: 'prov-1' });
      expect(rec.calls[0]!.body.messages.map((m: any) => m.role)).toEqual(['system', 'user']);
      expect(r.costs[0]).toMatchObject({ inputTokens: 21, outputTokens: 6, totalTokens: 27 });
    }
  });

  it('uses the proxy when no local key exists, and directly otherwise', async () => {
    const rec = recorder((c) => c.url.includes('/internal/') ? proxyAnswer() : { status: 200, json: { model: 'gpt-4o-mini', choices: [{ message: { content: 'direct' } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } } });
    const proxied = createLlmExecutor({ baseUrl: 'https://direct.example/v1', model: 'gpt-4o-mini', fetch: rec.f, proxy: { baseUrl: 'http://uprava-api:3000', token: 'runner-proxy-bearer' } });
    expect((await execute(proxied, runIn(dir(), { prompt: 'x' }))).summary).toBe('Готово через подписку');
    expect(rec.calls[0]!.url).toContain('/api/v1/internal/llm/complete');

    const direct = createLlmExecutor({ baseUrl: 'https://direct.example/v1', apiKey: 'local-key', model: 'gpt-4o-mini', fetch: rec.f, proxy: { baseUrl: 'http://uprava-api:3000', token: 'runner-proxy-bearer' } });
    expect((await execute(direct, runIn(dir(), { prompt: 'x' }))).summary).toBe('direct');
    expect(rec.calls[1]!.url).toBe('https://direct.example/v1/chat/completions');
    expect(rec.calls[1]!.auth).toBe('Bearer local-key');

    const always = createLlmExecutor({ baseUrl: 'https://direct.example/v1', apiKey: 'local-key', model: 'gpt-4o-mini', fetch: rec.f, proxy: { baseUrl: 'http://uprava-api:3000', token: 'runner-proxy-bearer', always: true } });
    expect((await execute(always, runIn(dir(), { prompt: 'x' }))).summary).toBe('Готово через подписку');
  });

  it('reports proxy errors as failed runs and still falls back to the sandbox without key or proxy', async () => {
    const rec = recorder(() => ({ status: 409, json: { error: { code: 'llm.no_provider', message: 'no provider' } } }));
    const ex = createLlmExecutor({ baseUrl: 'https://direct.example/v1', model: 'gpt-4o-mini', fetch: rec.f, proxy: { baseUrl: 'http://uprava-api:3000', token: 'runner-proxy-bearer' } });
    const r = await execute(ex, runIn(dir(), { prompt: 'x', providerType: 'codex' }));
    expect(r.outcome).toBe('failed');
    expect(r.summary).toContain('409');

    let fellBack = false;
    const noProxy = createLlmExecutor({ baseUrl: 'https://direct.example/v1', model: 'gpt-4o-mini', fetch: rec.f }, {
      fallback: { start: (_run, cb) => { fellBack = true; cb.onFinished('sandbox'); }, cancel: () => false },
    });
    expect((await execute(noProxy, runIn(dir(), { prompt: 'x' }))).summary).toBe('sandbox');
    expect(fellBack).toBe(true);
  });
});
