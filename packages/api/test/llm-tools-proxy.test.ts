import { beforeAll, describe, expect, it } from 'vitest';
import { makeHarness, type Harness } from './harness';

const RUNNER_TOKEN = 'runner-tools-test-bearer';

describe('@uprava/api internal LLM proxy with messages & tools', () => {
  let h: Harness;
  let owner: string;
  let providerId: string;
  const seen: Array<{ url: string; body: any }> = [];

  beforeAll(async () => {
    let callIdx = 0;
    const mockFetch = (async (input: any, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      seen.push({ url, body });
      callIdx++;

      if (url === 'https://gateway.example.test/v1/chat/completions') {
        if (callIdx === 1) {
          return new Response(JSON.stringify({
            model: body.model,
            choices: [{
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [{
                  id: 'call_write_1',
                  type: 'function',
                  function: { name: 'write_file', arguments: JSON.stringify({ path: 'hello.js', content: 'console.log(42);' }) },
                }],
              },
            }],
            usage: { prompt_tokens: 40, completion_tokens: 18, total_tokens: 58 },
          }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({
          model: body.model,
          choices: [{
            finish_reason: 'stop',
            message: { role: 'assistant', content: 'Файл hello.js создан и проверен.' },
          }],
          usage: { prompt_tokens: 65, completion_tokens: 12, total_tokens: 77 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: 'unexpected ' + url }), { status: 404, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    h = await makeHarness({ llm: { fetch: mockFetch, runnerToken: RUNNER_TOKEN } });
    owner = await h.ownerWeb();

    const created = await h.call('POST', '/api/v1/providers', {
      token: owner,
      body: {
        slug: 'lowrouter-test',
        name: 'LowRouter Test',
        providerType: 'openai_compatible',
        authMode: 'api_key',
        baseUrl: 'https://gateway.example.test/v1',
        modelName: 'grok-4.7',
        apiKey: 'sk-test-secret-key-123456',
      },
    });
    expect(created.status).toBe(201);
    providerId = (created.json as any).id;

    const setDef = await h.call('POST', `/api/v1/llm/subscriptions/${providerId}/default`, {
      token: owner,
      body: { enabled: true },
    });
    expect(setDef.status).toBe(200);
  });

  it('forwards messages, tools, toolChoice and returns toolCalls + finishReason', async () => {
    const tools = [{
      type: 'function',
      function: {
        name: 'write_file',
        description: 'Write a file',
        parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
      },
    }];

    const turn1 = await h.call('POST', '/api/v1/internal/llm/complete', {
      token: RUNNER_TOKEN,
      body: {
        messages: [
          { role: 'system', content: 'You are a developer.' },
          { role: 'user', content: 'Create hello.js' },
        ],
        tools,
        toolChoice: 'auto',
      },
    });
    expect(turn1.status).toBe(200);
    const b1 = turn1.json as any;
    expect(b1.finishReason).toBe('tool_calls');
    expect(b1.toolCalls).toHaveLength(1);
    expect(b1.toolCalls[0]).toEqual({
      id: 'call_write_1',
      type: 'function',
      function: { name: 'write_file', arguments: JSON.stringify({ path: 'hello.js', content: 'console.log(42);' }) },
    });
    expect(b1.usage).toEqual({ inputTokens: 40, outputTokens: 18, totalTokens: 58 });
    expect(seen[0]!.body.tools).toEqual(tools);
    expect(seen[0]!.body.tool_choice).toBe('auto');

    // Follow-up turn with assistant tool_calls + tool result message
    const turn2 = await h.call('POST', '/api/v1/internal/llm/complete', {
      token: RUNNER_TOKEN,
      body: {
        messages: [
          { role: 'system', content: 'You are a developer.' },
          { role: 'user', content: 'Create hello.js' },
          { role: 'assistant', content: null, tool_calls: b1.toolCalls },
          { role: 'tool', tool_call_id: 'call_write_1', name: 'write_file', content: 'Wrote 16 bytes to hello.js' },
        ],
        tools,
        toolChoice: 'none',
      },
    });
    expect(turn2.status).toBe(200);
    const b2 = turn2.json as any;
    expect(b2.text).toBe('Файл hello.js создан и проверен.');
    expect(b2.finishReason).toBe('stop');
    expect(b2.toolCalls).toBeUndefined();
    expect(seen[1]!.body.tool_choice).toBe('none');
    expect(seen[1]!.body.messages[3]).toMatchObject({ role: 'tool', tool_call_id: 'call_write_1' });
  });

  it('keeps backwards compatibility with { system, prompt } and rejects invalid tool payloads', async () => {
    const legacy = await h.call('POST', '/api/v1/internal/llm/complete', {
      token: RUNNER_TOKEN,
      body: { system: 'Be brief.', prompt: 'Say hi', maxTokens: 32 },
    });
    expect(legacy.status).toBe(200);
    expect((legacy.json as any).text).toBeTruthy();

    const badToolMsg = await h.call('POST', '/api/v1/internal/llm/complete', {
      token: RUNNER_TOKEN,
      body: { messages: [{ role: 'tool', content: 'missing id' }] },
    });
    expect(badToolMsg.status).toBe(422);

    const badTools = await h.call('POST', '/api/v1/internal/llm/complete', {
      token: RUNNER_TOKEN,
      body: { prompt: 'hi', tools: [{ type: 'invalid' }] },
    });
    expect(badTools.status).toBe(422);
  });
});
