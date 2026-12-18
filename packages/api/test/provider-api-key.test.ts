import { beforeAll, describe, expect, it } from 'vitest';
import { makeHarness, type Harness } from './harness';
import { unsealJson } from '../src/secret-seal';

const RUNNER_TOKEN = 'runner-test-bearer-keys';
const KEY1 = 'sk-test-openai-key-0000000001';
const KEY2 = 'sk-test-openai-key-0000000002';
const CLAUDE_KEY = 'claude-test-key-000000000003';

interface Seen { url: string; headers: Record<string, string>; body: any }
const seen: Seen[] = [];
const mockFetch = (async (input: any, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const headers: Record<string, string> = {};
  new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  seen.push({ url, headers, body });
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  if (url.includes('fail-upstream.local')) {
    return new Response(JSON.stringify({ error: { message: 'Model not found for key ' + KEY1 } }), { status: 404, headers: { 'content-type': 'application/json' } });
  }
  if (url.endsWith('/chat/completions')) return json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'Ответ совместимой модели' } }], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } });
  if (url.endsWith('/messages')) return json({ model: body.model, content: [{ type: 'text', text: 'Ответ Claude' }], usage: { input_tokens: 3, output_tokens: 1 } });
  if (url.endsWith('/models')) return json({ data: [{ id: 'gpt-4.1' }] });
  return new Response('{}', { status: 404 });
}) as typeof fetch;

let h: Harness; let owner: string;
const ids: Record<string, string> = {};

async function sealed(id: string) {
  return (await h.db.query<{ credentials_sealed: string | null; secret_ref: string | null; auth_status: string; subscription_auth_mode: string; auth_mode: string }>(
    'SELECT credentials_sealed, secret_ref, auth_status, subscription_auth_mode, auth_mode FROM model_providers WHERE id = $1', [id]))[0]!;
}
async function auditText() {
  return JSON.stringify(await h.db.query('SELECT * FROM audit_log'));
}

beforeAll(async () => {
  h = await makeHarness({ llm: { fetch: mockFetch, runnerToken: RUNNER_TOKEN } });
  owner = await h.ownerWeb();
}, 60_000);

describe('direct API key entry for model providers', () => {
  it('POST /providers with apiKey seals the key; response and audit never contain it', async () => {
    const r = await h.call('POST', '/api/v1/providers', { token: owner, body: { slug: 'openai-main', name: 'OpenAI', providerType: 'openai_compatible', authMode: 'subscription', baseUrl: 'https://api.openai.com/v1', modelName: 'gpt-4.1', apiKey: '  ' + KEY1 + ' ' } });
    expect(r.status).toBe(201);
    ids.openai = r.json.id;
    expect(r.json).toMatchObject({ hasSecret: true, hasCredentials: true, secretRef: 'vault://providers/openai-main', authStatus: 'connected', authMode: 'api_key', isUpravaDefault: false });
    expect(r.text).not.toContain(KEY1);
    expect(r.text).not.toContain('credentials_sealed');
    const row = await sealed(ids.openai!);
    expect(row.credentials_sealed).toBeTruthy();
    expect(row.credentials_sealed).not.toContain(KEY1);
    expect(unsealJson<any>({} as any, row.credentials_sealed)).toEqual({ mode: 'api_key', apiKey: KEY1 });
    expect(row).toMatchObject({ secret_ref: 'vault://providers/openai-main', auth_status: 'connected', subscription_auth_mode: 'api_key' });
    const list = await h.call('GET', '/api/v1/providers', { token: owner });
    expect(list.text).not.toContain(KEY1);
    expect(list.text).not.toContain('credentials_sealed');
    expect(list.json.items.find((p: any) => p.id === ids.openai).hasSecret).toBe(true);
    const a = await auditText();
    expect(a).not.toContain(KEY1);
    expect(a).toContain('"directCredentialSaved":true');
  });

  it('rejects apiKey shorter than 8 or longer than 512 characters', async () => {
    for (const apiKey of ['short', 'x'.repeat(513), 12345678]) {
      const r = await h.call('POST', '/api/v1/providers', { token: owner, body: { slug: 'bad-key-' + String(apiKey).length, name: 'x', providerType: 'openai_compatible', authMode: 'api_key', baseUrl: 'https://api.openai.com/v1', apiKey } });
      expect(r.status).toBe(422);
      expect(r.json.error.code).toBe('validation');
    }
  });

  it('keeps backward compatibility with an external secretRef and no apiKey', async () => {
    const r = await h.call('POST', '/api/v1/providers', { token: owner, body: { slug: 'ext-ref', name: 'Ext', providerType: 'openai_compatible', authMode: 'api_key', baseUrl: 'https://llm.example.com/v1', secretRef: 'vault://ext/key' } });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ secretRef: 'vault://ext/key', hasSecret: true, hasCredentials: false });
  });

  it('PUT /providers/:id replaces the stored key', async () => {
    const before = (await sealed(ids.openai!)).credentials_sealed;
    const r = await h.call('PUT', '/api/v1/providers/' + ids.openai, { token: owner, body: { apiKey: KEY2 } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ hasCredentials: true, authStatus: 'connected' });
    expect(r.text).not.toContain(KEY2);
    const row = await sealed(ids.openai!);
    expect(row.credentials_sealed).not.toBe(before);
    expect(unsealJson<any>({} as any, row.credentials_sealed)).toEqual({ mode: 'api_key', apiKey: KEY2 });
    // unrelated update keeps the key
    await h.call('PUT', '/api/v1/providers/' + ids.openai, { token: owner, body: { priority: 5 } });
    expect((await sealed(ids.openai!)).credentials_sealed).toBe(row.credentials_sealed);
    expect(await auditText()).not.toContain(KEY2);
  });
});

describe('any enabled provider can be the Uprava default', () => {
  it('openai_compatible default is used by uprava/complete and the runner proxy with Bearer <apiKey>', async () => {
    const d = await h.call('POST', '/api/v1/providers/' + ids.openai + '/default', { token: owner, body: {} });
    expect(d.status).toBe(200);
    expect(d.json.upravaDefaultProviderId).toBe(ids.openai);
    expect(d.json.provider.isUpravaDefault).toBe(true);
    seen.length = 0;
    const c = await h.call('POST', '/api/v1/llm/uprava/complete', { token: owner, body: { prompt: 'Привет' } });
    expect(c.status).toBe(200);
    expect(c.json).toMatchObject({ text: 'Ответ совместимой модели', providerType: 'openai_compatible', providerId: ids.openai, usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 } });
    expect(seen[0]).toMatchObject({ url: 'https://api.openai.com/v1/chat/completions' });
    expect(seen[0]!.headers.authorization).toBe('Bearer ' + KEY2);
    expect(seen[0]!.body.model).toBe('gpt-4.1');
    const rr = await h.call('POST', '/api/v1/internal/llm/complete', { token: RUNNER_TOKEN, body: { prompt: 'ping' } });
    expect(rr.status).toBe(200);
    expect(rr.json.providerId).toBe(ids.openai);
    expect(c.text + rr.text).not.toContain(KEY2);
  });

  it('switches the default between openai_compatible, claude and qwen; exactly one stays default', async () => {
    const cl = await h.call('POST', '/api/v1/providers', { token: owner, body: { slug: 'claude-main', name: 'Claude', providerType: 'claude', authMode: 'api_key', modelName: 'claude-sonnet-4-5', apiKey: CLAUDE_KEY } });
    expect(cl.status).toBe(201);
    ids.claude = cl.json.id;
    const qw = await h.call('POST', '/api/v1/providers', { token: owner, body: { slug: 'qwen-main', name: 'Qwen', providerType: 'qwen', authMode: 'subscription', modelName: 'qwen-plus' } });
    ids.qwen = qw.json.id;
    const d1 = await h.call('POST', '/api/v1/llm/subscriptions/' + ids.claude + '/default', { token: owner, body: { enabled: true } });
    expect(d1.status).toBe(200);
    expect(d1.json.upravaDefaultProviderId).toBe(ids.claude);
    seen.length = 0;
    const c = await h.call('POST', '/api/v1/llm/uprava/complete', { token: owner, body: { messages: [{ role: 'system', content: 'Ты помощник' }, { role: 'user', content: 'Привет' }] } });
    expect(c.status).toBe(200);
    expect(c.json).toMatchObject({ text: 'Ответ Claude', providerType: 'claude' });
    expect(seen[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(seen[0]!.headers['x-api-key']).toBe(CLAUDE_KEY);

    const d2 = await h.call('POST', '/api/v1/providers/' + ids.qwen + '/default', { token: owner, body: {} });
    expect(d2.status).toBe(200);
    let list = (await h.call('GET', '/api/v1/providers', { token: owner })).json.items;
    expect(list.filter((p: any) => p.isUpravaDefault).map((p: any) => p.id)).toEqual([ids.qwen]);

    const d3 = await h.call('POST', '/api/v1/llm/subscriptions/' + ids.openai + '/set-uprava-default', { token: owner, body: {} });
    expect(d3.status).toBe(200);
    list = (await h.call('GET', '/api/v1/providers', { token: owner })).json.items;
    expect(list.filter((p: any) => p.isUpravaDefault).map((p: any) => p.id)).toEqual([ids.openai]);
    expect((await h.db.query('SELECT id FROM model_providers WHERE is_uprava_default')).length).toBe(1);
  });

  it('a disabled provider cannot become the default; non-owners cannot set it', async () => {
    await h.call('DELETE', '/api/v1/providers/' + ids.qwen, { token: owner });
    const r = await h.call('POST', '/api/v1/providers/' + ids.qwen + '/default', { token: owner, body: {} });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('llm.provider_disabled');
    expect((await h.call('POST', '/api/v1/providers/' + ids.openai + '/default', { body: {} })).status).toBe(401);
  });

  it('codex connected with an API key calls the OpenAI chat completions API', async () => {
    const e = await h.call('POST', '/api/v1/llm/subscriptions/ensure', { token: owner, body: { providerType: 'codex' } });
    const id = e.json.id ?? e.json.provider?.id;
    const imp = await h.call('POST', '/api/v1/llm/subscriptions/' + id + '/auth/import', { token: owner, body: { apiKey: KEY1 } });
    expect(imp.status).toBe(200);
    seen.length = 0;
    const c = await h.call('POST', '/api/v1/internal/llm/complete', { token: RUNNER_TOKEN, body: { providerId: id, prompt: 'ping' } });
    expect(c.status).toBe(200);
    expect(seen[0]!.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(seen[0]!.headers.authorization).toBe('Bearer ' + KEY1);
  });
});

describe('provider URL normalization, full edit, and error details (T-23)', () => {
  it('normalizes trailing /chat/ and /chat/completions on POST and PUT and keeps credentials_sealed on edit', async () => {
    const co = await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 't23-co', name: 'T23 Co', monthlyBudgetMinor: 100_000 } });
    expect(co.status).toBe(201);
    const created = await h.call('POST', '/api/v1/providers', {
      token: owner,
      body: {
        slug: 'lowrouter-test',
        name: 'LowRouter',
        providerType: 'openai_compatible',
        authMode: 'api_key',
        baseUrl: 'https://api.lowrouter.ru/v1/chat/',
        modelName: 'grok-4.7',
        apiKey: KEY1,
        companyId: co.json.id,
        priority: 40,
      },
    });
    expect(created.status).toBe(201);
    expect(created.json.baseUrl).toBe('https://api.lowrouter.ru/v1');
    const id = created.json.id as string;
    const sealedBefore = (await sealed(id)).credentials_sealed;
    expect(sealedBefore).toBeTruthy();

    // Full edit without apiKey: changes name, baseUrl, modelName, priority, clears companyId to holding-wide (null), sets extraParams
    const updated = await h.call('PUT', '/api/v1/providers/' + id, {
      token: owner,
      body: {
        name: 'LowRouter Grok',
        baseUrl: 'https://api.lowrouter.ru/v1/chat/completions/',
        modelName: 'grok-4.7-fast',
        priority: 12,
        companyId: null,
        extraParams: { temperature: 0.2 },
      },
    });
    expect(updated.status).toBe(200);
    expect(updated.json).toMatchObject({
      name: 'LowRouter Grok',
      baseUrl: 'https://api.lowrouter.ru/v1',
      modelName: 'grok-4.7-fast',
      priority: 12,
      companyId: null,
      extraParams: { temperature: 0.2 },
      hasCredentials: true,
    });
    expect((await sealed(id)).credentials_sealed).toBe(sealedBefore);

    // Calling uprava/complete hits /v1/chat/completions and merges extraParams
    seen.length = 0;
    const comp = await h.call('POST', '/api/v1/llm/uprava/complete', { token: owner, body: { providerId: id, prompt: 'Какая модель?' } });
    expect(comp.status).toBe(200);
    expect(seen[0]!.url).toBe('https://api.lowrouter.ru/v1/chat/completions');
    expect(seen[0]!.body.model).toBe('grok-4.7-fast');
    expect(seen[0]!.body.temperature).toBe(0.2);
    expect(seen[0]!.headers.accept).toBe('application/json');
  });

  it('returns safe status and sanitized detail in llm.inference_failed without leaking API keys', async () => {
    const p = await h.call('POST', '/api/v1/providers', {
      token: owner,
      body: {
        slug: 'fail-upstream',
        name: 'Fail Upstream',
        providerType: 'openai_compatible',
        authMode: 'api_key',
        baseUrl: 'https://fail-upstream.local/v1',
        modelName: 'missing-model',
        apiKey: KEY1,
      },
    });
    expect(p.status).toBe(201);
    const r = await h.call('POST', '/api/v1/llm/uprava/complete', { token: owner, body: { providerId: p.json.id, prompt: 'test' } });
    expect(r.status).toBe(502);
    expect(r.json.error.code).toBe('llm.inference_failed');
    expect(r.json.error.details.status).toBe(404);
    expect(r.json.error.details.provider).toBe('fail-upstream');
    expect(r.json.error.details.detail).toContain('Model not found');
    expect(r.json.error.details.detail).toContain('[redacted]');
    expect(r.text).not.toContain(KEY1);
  });
});

describe('optional slug auto-generation (T-23)', () => {
  it('auto-generates a unique slug from name when slug is omitted or empty', async () => {
    const r1 = await h.call('POST', '/api/v1/providers', {
      token: owner,
      body: { name: 'Grok 4.7', providerType: 'openai_compatible', authMode: 'api_key', baseUrl: 'https://api.lowrouter.ru/v1', modelName: 'grok-4.7', apiKey: KEY1 },
    });
    expect(r1.status).toBe(201);
    expect(r1.json.slug).toBe('grok-4-7');
    expect(r1.json.secretRef).toBe('vault://providers/grok-4-7');

    const r2 = await h.call('POST', '/api/v1/providers', {
      token: owner,
      body: { slug: '  ', name: 'Grok 4.7', providerType: 'openai_compatible', authMode: 'api_key', baseUrl: 'https://api.lowrouter.ru/v1', modelName: 'grok-4.7', apiKey: KEY1 },
    });
    expect(r2.status).toBe(201);
    expect(r2.json.slug).toBe('grok-4-7-2');
  });
});
