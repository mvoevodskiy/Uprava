import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createLlmExecutor,
  resolveSafeWorkspacePath,
  RunnerStore,
  type RunCallbacks,
  type RunnerRun,
  type ToolCommandInput,
} from '../src';

interface Ev {
  type: string;
  message?: string;
  payload?: Record<string, unknown>;
}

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

describe('@uprava/runner multi-step tool-calling loop & shared workspace', () => {
  const dirs: string[] = [];
  const makeTmp = (prefix: string) => {
    const d = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(d);
    return d;
  };
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it('executes write_file -> run_command -> read_file -> final response and sums tokens across steps', async () => {
    const root = makeTmp('uprava-tools-loop-');
    const store = new RunnerStore(join(root, 'work'), join(root, 'state.json'));
    const co = store.createCompany('TestCo', 'desc');
    const ag = store.hireAgent({ companyId: co.id, name: 'Dev', role: 'engineer', title: 'Engineer', reportsTo: null, capabilities: '' });
    const run = store.createRun(co.id, ag.id, { prompt: 'Write app.js, run it, verify output' });

    const seenCommands: ToolCommandInput[] = [];
    let step = 0;
    const mockFetch = (async (_url: any, init?: RequestInit) => {
      step++;
      const body = JSON.parse(String(init?.body ?? '{}'));
      expect(Array.isArray(body.tools)).toBe(true);

      if (step === 1) {
        return new Response(JSON.stringify({
          model: 'grok-4.7',
          text: '',
          toolCalls: [{
            id: 'tc_1',
            type: 'function',
            function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/app.js', content: 'console.log("hello-42");\n' }) },
          }],
          usage: { inputTokens: 100, outputTokens: 25, totalTokens: 125 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (step === 2) {
        return new Response(JSON.stringify({
          model: 'grok-4.7',
          text: '',
          toolCalls: [{
            id: 'tc_2',
            type: 'function',
            function: { name: 'run_command', arguments: JSON.stringify({ command: 'node src/app.js', timeoutSeconds: 15 }) },
          }],
          usage: { inputTokens: 150, outputTokens: 20, totalTokens: 170 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (step === 3) {
        return new Response(JSON.stringify({
          model: 'grok-4.7',
          text: '',
          toolCalls: [{
            id: 'tc_3',
            type: 'function',
            function: { name: 'read_file', arguments: JSON.stringify({ path: 'src/app.js' }) },
          }],
          usage: { inputTokens: 180, outputTokens: 15, totalTokens: 195 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        model: 'grok-4.7',
        text: 'Готово: src/app.js создан и вывел hello-42.',
        usage: { inputTokens: 210, outputTokens: 30, totalTokens: 240 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    const ex = createLlmExecutor(
      {
        baseUrl: 'https://unused.example/v1',
        model: 'grok-4.7',
        fetch: mockFetch,
        proxy: { baseUrl: 'http://uprava-api:3000', token: 'tok', always: true },
      },
      {
        getSharedWorkDir: (cid) => store.ensureCompanySharedDir(cid),
        runCommand: async (input) => {
          seenCommands.push(input);
          return { exitCode: 0, stdout: 'hello-42\n', stderr: '', timedOut: false };
        },
      },
    );

    const res = await executeRun(ex, run);
    expect(res.outcome).toBe('finished');
    expect(res.summary).toContain('hello-42');
    expect(step).toBe(4);
    expect(seenCommands).toHaveLength(1);
    expect(seenCommands[0]!.command).toBe('node src/app.js');

    // File exists in shared company workspace
    const sharedFile = join(store.ensureCompanySharedDir(co.id), 'src/app.js');
    expect(readFileSync(sharedFile, 'utf8')).toBe('console.log("hello-42");\n');

    // output.txt & touched files written in run.workDir
    expect(readFileSync(join(run.workDir, 'output.txt'), 'utf8')).toContain('hello-42');
    expect(JSON.parse(readFileSync(join(run.workDir, '.uprava-touched-files.json'), 'utf8'))).toEqual(['src/app.js']);

    // Events include tool_call, tool_result, transcript, and summed cost
    const toolCalls = res.events.filter((e) => e.type === 'tool_call');
    const toolResults = res.events.filter((e) => e.type === 'tool_result');
    expect(toolCalls.map((e) => e.payload?.tool)).toEqual(['write_file', 'run_command', 'read_file']);
    expect(toolResults.every((e) => e.payload?.success === true)).toBe(true);

    const costEv = res.events.find((e) => e.type === 'cost');
    expect(costEv?.payload).toMatchObject({
      inputTokens: 100 + 150 + 180 + 210,
      outputTokens: 25 + 20 + 15 + 30,
      totalTokens: 125 + 170 + 195 + 240,
      steps: 4,
    });
  });

  it('blocks path traversal and escaping symlinks in shared workspace', () => {
    const root = makeTmp('uprava-tools-sec-');
    const shared = join(root, 'shared');
    const outside = join(root, 'secret.txt');
    writeFileSync(outside, 'top-secret');
    const store = new RunnerStore(join(root, 'work'));
    const safeShared = store.ensureCompanySharedDir('co-sec');
    symlinkSync(outside, join(safeShared, 'escape-link'));

    expect(() => resolveSafeWorkspacePath(safeShared, '../secret.txt')).toThrow(/traversal/i);
    expect(() => resolveSafeWorkspacePath(safeShared, 'a/../../etc/passwd')).toThrow(/traversal/i);
    expect(() => resolveSafeWorkspacePath(safeShared, '/etc/passwd')).toThrow(/Absolute/i);
    expect(() => resolveSafeWorkspacePath(safeShared, 'escape-link')).toThrow(/Symlink points outside/i);
    expect(() => resolveSafeWorkspacePath(safeShared, 'escape-link', { forbidSymlinkTarget: true })).toThrow(/symlink/i);
    expect(resolveSafeWorkspacePath(safeShared, 'nested/file.txt').relPath).toBe('nested/file.txt');
    void shared;
  });

  it('falls back to plain completion when provider rejects tools with HTTP 400', async () => {
    const root = makeTmp('uprava-tools-fb-');
    const store = new RunnerStore(join(root, 'work'));
    const co = store.createCompany('FbCo', '');
    const ag = store.hireAgent({ companyId: co.id, name: 'Analyst', role: 'analyst', title: 'Analyst', reportsTo: null, capabilities: '' });
    const run = store.createRun(co.id, ag.id, { prompt: 'Summarize' });

    let calls = 0;
    const mockFetch = (async (_url: any, init?: RequestInit) => {
      calls++;
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (calls === 1) {
        expect(body.tools).toBeDefined();
        return new Response(JSON.stringify({ error: { message: 'tools are not supported by this model' } }), { status: 400 });
      }
      expect(body.tools).toBeUndefined();
      return new Response(JSON.stringify({
        model: 'plain-model',
        choices: [{ message: { role: 'assistant', content: 'Plain fallback result' } }],
        usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 },
      }), { status: 200 });
    }) as typeof fetch;

    const ex = createLlmExecutor(
      { baseUrl: 'https://plain.example/v1', apiKey: 'k', model: 'plain-model', fetch: mockFetch },
      { getSharedWorkDir: (cid) => store.ensureCompanySharedDir(cid) },
    );

    const res = await executeRun(ex, run);
    expect(res.outcome).toBe('finished');
    expect(res.summary).toBe('Plain fallback result');
    expect(res.events.some((e) => e.type === 'tool_fallback')).toBe(true);
  });

  it('cancels an in-flight multi-step run cleanly via cancel()', async () => {
    const root = makeTmp('uprava-tools-cancel-');
    const store = new RunnerStore(join(root, 'work'));
    const co = store.createCompany('CancelCo', '');
    const ag = store.hireAgent({ companyId: co.id, name: 'Dev', role: 'engineer', title: 'Engineer', reportsTo: null, capabilities: '' });
    const run = store.createRun(co.id, ag.id, { prompt: 'Long task' });

    let resolveCmdStarted!: () => void;
    const cmdStarted = new Promise<void>((r) => { resolveCmdStarted = r; });

    const mockFetch = (async () => new Response(JSON.stringify({
      model: 'grok-4.7',
      text: '',
      toolCalls: [{ id: 'tc_slow', type: 'function', function: { name: 'run_command', arguments: JSON.stringify({ command: 'sleep 30' }) } }],
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    }), { status: 200 })) as typeof fetch;

    const ex = createLlmExecutor(
      { baseUrl: 'https://x.example/v1', model: 'grok-4.7', fetch: mockFetch, proxy: { baseUrl: 'http://api', token: 't', always: true } },
      {
        getSharedWorkDir: (cid) => store.ensureCompanySharedDir(cid),
        runCommand: (input) => new Promise((resolve, reject) => {
          resolveCmdStarted();
          input.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          void resolve;
        }),
      },
    );

    const promise = executeRun(ex, run);
    await cmdStarted;
    expect(ex.cancel(run.id)).toBe(true);
    const res = await promise;
    expect(res.outcome).toBe('cancelled');
  });
});
