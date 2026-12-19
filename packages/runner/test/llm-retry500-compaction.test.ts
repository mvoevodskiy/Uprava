import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  compactOldToolResults, createLlmExecutor, RunnerStore,
  type RunCallbacks, type RunnerRun,
} from '../src';

interface Ev { type: string; message?: string; payload?: Record<string, unknown> }
type Msg = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }> };

function executeRun(ex: ReturnType<typeof createLlmExecutor>, run: RunnerRun) {
  return new Promise<{ outcome: 'finished' | 'failed' | 'cancelled'; summary: string; events: Ev[] }>((resolve) => {
    const events: Ev[] = [];
    const cb: RunCallbacks = {
      onStarted: () => {},
      onEvent: (type, message, payload) => events.push({ type, message, payload }),
      onFinished: (summary) => resolve({ outcome: 'finished', summary, events }),
      onFailed: (reason) => resolve({ outcome: 'failed', summary: reason, events }),
      onCancelled: () => resolve({ outcome: 'cancelled', summary: 'cancelled', events }),
    };
    ex.start(run, cb);
  });
}

const tc = (id: string) => [{ id, type: 'function' as const, function: { name: 'read_file', arguments: '{}' } }];

describe('compactOldToolResults', () => {
  const big = (ch: string, n: number) => ch.repeat(n);

  it('shortens long tool results from previous steps but keeps the latest step intact', () => {
    const old1 = big('a', 10_000);
    const old2 = big('b', 6_000);
    const latest = big('c', 20_000);
    const messages: Msg[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'task' },
      { role: 'assistant', content: null, tool_calls: tc('t1') },
      { role: 'tool', content: old1 },
      { role: 'assistant', content: null, tool_calls: tc('t2') },
      { role: 'tool', content: old2 },
      { role: 'assistant', content: null, tool_calls: tc('t3') },
      { role: 'tool', content: latest },
    ];
    expect(compactOldToolResults(messages as never, 4_000)).toBe(2);
    expect(messages[3]!.content!.length).toBeLessThan(old1.length);
    expect(messages[3]!.content!.startsWith('aaa')).toBe(true);
    expect(messages[3]!.content!.endsWith('aaa')).toBe(true);
    expect(messages[5]!.content!.length).toBeLessThan(old2.length);
    expect(messages[7]!.content).toBe(latest);
    expect(messages[0]!.content).toBe('sys');
    expect(messages[1]!.content).toBe('task');
  });

  it('leaves old tool results at or below the threshold untouched, and is idempotent', () => {
    const small = big('s', 4_000);
    const messages: Msg[] = [
      { role: 'user', content: 'task' },
      { role: 'assistant', content: null, tool_calls: tc('t1') },
      { role: 'tool', content: small },
      { role: 'tool', content: big('x', 9_000) },
      { role: 'assistant', content: null, tool_calls: tc('t2') },
      { role: 'tool', content: big('y', 9_000) },
    ];
    expect(compactOldToolResults(messages as never, 4_000)).toBe(1);
    expect(messages[2]!.content).toBe(small);
    const snapshot = JSON.stringify(messages);
    expect(compactOldToolResults(messages as never, 4_000)).toBe(0);
    expect(JSON.stringify(messages)).toBe(snapshot);
  });

  it('does nothing when there is no assistant turn with tool calls', () => {
    const messages: Msg[] = [{ role: 'user', content: 'task' }, { role: 'tool', content: big('z', 9_000) }];
    expect(compactOldToolResults(messages as never, 500)).toBe(0);
    expect(messages[1]!.content!.length).toBe(9_000);
  });

  it('treats a limit below 500 chars as 500 chars', () => {
    const messages: Msg[] = [
      { role: 'assistant', content: null, tool_calls: tc('t1') },
      { role: 'tool', content: big('q', 3_000) },
      { role: 'assistant', content: null, tool_calls: tc('t2') },
      { role: 'tool', content: 'last' },
    ];
    expect(compactOldToolResults(messages as never, 10)).toBe(1);
    // head keeps 75% of the 500-char minimum; a result shorter than that minimum is left alone
    expect(messages[1]!.content!.startsWith('q'.repeat(375))).toBe(true);
    const short: Msg[] = [
      { role: 'assistant', content: null, tool_calls: tc('t1') },
      { role: 'tool', content: big('w', 480) },
      { role: 'assistant', content: null, tool_calls: tc('t2') },
      { role: 'tool', content: 'last' },
    ];
    expect(compactOldToolResults(short as never, 10)).toBe(0);
  });
});

describe('@uprava/runner HTTP 500 retry and context compaction in the tool loop', () => {
  const dirs: string[] = [];
  afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

  function setup(prefix: string) {
    const root = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(root);
    const store = new RunnerStore(join(root, 'work'), join(root, 'state.json'));
    const co = store.createCompany('Co', '');
    const ag = store.hireAgent({ companyId: co.id, name: 'Dev', role: 'engineer', title: 'Engineer', reportsTo: null, capabilities: '' });
    const run = store.createRun(co.id, ag.id, { prompt: 'Do the task' });
    return { store, run };
  }

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const text = (t: string) => json({ model: 'm', choices: [{ message: { role: 'assistant', content: t } }], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } });

  it('retries a transient HTTP 500 from the gateway and finishes on the next attempt', async () => {
    const { run } = setup('uprava-retry500-');
    let calls = 0;
    const mockFetch = (async () => {
      calls++;
      if (calls === 1) return json({ error: 'Внутренняя ошибка' }, 500);
      return text('done after 500');
    }) as typeof fetch;
    const ex = createLlmExecutor({ baseUrl: 'https://gw.example/v1', apiKey: 'k', model: 'm', fetch: mockFetch, retryDelayMs: 10 });
    const res = await executeRun(ex, run);
    expect(res.outcome).toBe('finished');
    expect(res.summary).toContain('done after 500');
    expect(calls).toBe(2);
    const retries = res.events.filter((e) => e.type === 'llm_retry');
    expect(retries).toHaveLength(1);
    expect(retries[0]!.message).toContain('HTTP 500');
  });

  it('gives up after the configured number of HTTP 500 retries', async () => {
    const { run } = setup('uprava-retry500-fail-');
    let calls = 0;
    const mockFetch = (async () => { calls++; return json({ error: 'boom' }, 500); }) as typeof fetch;
    const ex = createLlmExecutor({ baseUrl: 'https://gw.example/v1', apiKey: 'k', model: 'm', fetch: mockFetch, retryDelayMs: 5, transientRetries: 2 });
    const res = await executeRun(ex, run);
    expect(res.outcome).toBe('failed');
    expect(calls).toBe(3);
  });

  it('compacts long old tool results in later requests without cutting the latest step', async () => {
    const { store, run } = setup('uprava-compact-');
    const shared = store.ensureCompanySharedDir(run.companyId);
    const fileA = 'A-start ' + 'a'.repeat(12_000) + ' A-end';
    const fileB = 'B-start ' + 'b'.repeat(12_000) + ' B-end';
    writeFileSync(join(shared, 'a.txt'), fileA);
    writeFileSync(join(shared, 'b.txt'), fileB);

    const bodies: Array<{ messages: Msg[] }> = [];
    let step = 0;
    const mockFetch = (async (_url: unknown, init?: RequestInit) => {
      step++;
      bodies.push(JSON.parse(String(init?.body ?? '{}')));
      if (step <= 2) {
        const path = step === 1 ? 'a.txt' : 'b.txt';
        return json({ model: 'm', text: '', toolCalls: [{ id: 'tc_' + step, type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path }) } }], usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } });
      }
      return json({ model: 'm', text: 'finished reading', usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } });
    }) as typeof fetch;

    const ex = createLlmExecutor(
      { baseUrl: 'https://unused.example/v1', model: 'm', fetch: mockFetch, proxy: { baseUrl: 'http://api', token: 't', always: true } },
      { getSharedWorkDir: (cid) => store.ensureCompanySharedDir(cid) },
    );
    const res = await executeRun(ex, run);
    expect(res.outcome).toBe('finished');
    expect(step).toBe(3);

    const tools2 = bodies[1]!.messages.filter((m) => m.role === 'tool');
    expect(tools2).toHaveLength(1);
    expect(tools2[0]!.content).toContain('A-end');

    const tools3 = bodies[2]!.messages.filter((m) => m.role === 'tool');
    expect(tools3).toHaveLength(2);
    // old result of step 1 is compacted (head and tail kept), the latest result of step 2 is intact
    expect(tools3[0]!.content!.length).toBeLessThan(fileA.length);
    expect(tools3[0]!.content).toContain('A-start');
    expect(tools3[0]!.content).toContain('A-end');
    expect(tools3[1]!.content).toContain(fileB);
    expect(res.events.some((e) => e.type === 'context_compacted')).toBe(true);
  });
});
