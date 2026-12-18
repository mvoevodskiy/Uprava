import { beforeAll, describe, expect, it } from 'vitest';
import { makeHarness, type Harness } from './harness';
import { MemoryMailer } from '../src/mailer';

const RUNNER_TOKEN = 'runner-test-bearer-value';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims: Record<string, unknown>) => b64({ alg: 'none', typ: 'JWT' }) + '.' + b64(claims) + '.sig';
const codexId = (email: string, plan = 'plus', acc = 'acct-codex-1') =>
  jwt({ email, 'https://api.openai.com/auth': { chatgpt_plan_type: plan, chatgpt_account_id: acc } });

interface Seen { url: string; method: string; headers: Record<string, string>; body: string }

/** Scriptable stand-in for OpenAI / xAI / ChatGPT endpoints. */
class Upstream {
  seen: Seen[] = [];
  codexPolls = 0;
  codexPending = 1;
  grokPolls = 0;
  grokPending = 1;
  refreshes = 0;
  revoked: string[] = [];
  codexUnauthorizedOnce = false;
  codexResponsesCalls = 0;

  fetch = (async (input: any, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
    const body = typeof init?.body === 'string' ? init.body : '';
    this.seen.push({ url, method: init?.method ?? 'GET', headers, body });
    const json = (status: number, o: unknown) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    const form = new URLSearchParams(body);

    if (url === 'https://auth.openai.com/api/accounts/deviceauth/usercode') return json(200, { device_auth_id: 'dev-auth-1', user_code: 'ABCD-EFGH', interval: 1 });
    if (url === 'https://auth.openai.com/api/accounts/deviceauth/token') {
      this.codexPolls++;
      if (this.codexPolls <= this.codexPending) return json(403, { error: 'pending' });
      return json(200, { authorization_code: 'codex-device-code', code_verifier: 'codex-device-verifier' });
    }
    if (url === 'https://auth.openai.com/oauth/token') {
      if (headers['content-type']?.includes('json')) {
        const b = JSON.parse(body);
        if (b.grant_type === 'refresh_token') {
          this.refreshes++;
          return json(200, { access_token: 'codex-access-refreshed-' + this.refreshes, refresh_token: 'codex-refresh-next', id_token: codexId('owner@example.ru'), expires_in: 3600 });
        }
      }
      if (form.get('grant_type') === 'authorization_code') {
        return json(200, { access_token: 'codex-access-' + form.get('code'), refresh_token: 'codex-refresh-1', id_token: codexId('owner@example.ru'), expires_in: 3600 });
      }
      return json(400, { error: 'unsupported_grant_type' });
    }
    if (url.startsWith('https://chatgpt.com/backend-api/codex/models')) {
      if ((headers.authorization ?? '').includes('codex-access-refreshed') || !this.codexUnauthorizedOnce) return json(200, { models: [{ slug: 'gpt-5.2-codex' }, { slug: 'gpt-5.5' }] });
      return json(401, { error: 'unauthorized' });
    }
    if (url === 'https://chatgpt.com/backend-api/codex/responses') {
      this.codexResponsesCalls++;
      if (this.codexUnauthorizedOnce && !(headers.authorization ?? '').includes('refreshed')) return new Response('unauthorized', { status: 401 });
      const sse = [
        'data: ' + JSON.stringify({ type: 'response.output_text.delta', delta: 'Привет ' }),
        'data: ' + JSON.stringify({ type: 'response.output_text.delta', delta: 'от Codex' }),
        'data: ' + JSON.stringify({ type: 'response.completed', response: { model: 'gpt-5.2-codex', usage: { input_tokens: 11, output_tokens: 4, total_tokens: 15 } } }),
        'data: [DONE]', '',
      ].join('\n');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }

    if (url === 'https://auth.x.ai/oauth2/device/code') {
      return json(200, { device_code: 'grok-device-code', user_code: 'WXYZ-1234', verification_uri: 'https://accounts.x.ai/oauth2/device', verification_uri_complete: 'https://accounts.x.ai/oauth2/device?user_code=WXYZ-1234', interval: 2, expires_in: 600 });
    }
    if (url === 'https://auth.x.ai/oauth2/token') {
      const grant = form.get('grant_type');
      if (grant === 'urn:ietf:params:oauth:grant-type:device_code') {
        this.grokPolls++;
        if (this.grokPolls <= this.grokPending) return json(400, { error: 'authorization_pending' });
        return json(200, { access_token: jwt({ email: 'grok-user@example.ru', exp: Math.floor(Date.now() / 1000) + 3600 }), refresh_token: 'grok-refresh-1', expires_in: 3600 });
      }
      if (grant === 'authorization_code') return json(200, { access_token: jwt({ email: 'grok-pkce@example.ru' }), refresh_token: 'grok-refresh-pkce', expires_in: 3600 });
      if (grant === 'refresh_token') {
        this.refreshes++;
        return json(200, { access_token: jwt({ email: 'grok-user@example.ru', refreshed: this.refreshes }), refresh_token: 'grok-refresh-next', expires_in: 3600 });
      }
      return json(400, { error: 'unsupported_grant_type' });
    }
    if (url === 'https://auth.x.ai/oauth2/revoke') { this.revoked.push(form.get('token') ?? ''); return json(200, {}); }
    if (url === 'https://cli-chat-proxy.grok.com/v1/models' || url === 'https://api.x.ai/v1/models') return json(200, { data: [{ id: 'grok-4.6' }, { id: 'grok-4.5' }] });
    if (url === 'https://cli-chat-proxy.grok.com/v1/chat/completions' || url === 'https://api.x.ai/v1/chat/completions') {
      const b = JSON.parse(body);
      return json(200, { model: b.model, choices: [{ message: { role: 'assistant', content: 'Ответ Grok' } }], usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 } });
    }
    return json(404, { error: 'unexpected ' + url });
  }) as typeof fetch;
}

let h: Harness; let up: Upstream; let owner: string; let mail: MemoryMailer;
const roles: Record<string, string> = {};
let codexId_: string; let grokId: string;

const SECRETS = ['codex-access-', 'codex-refresh', 'grok-refresh', 'xai-key-', 'access_token', 'refresh_token', 'credentials_sealed', 'credentialsSealed'];
function noSecrets(text: string) { for (const s of SECRETS) expect(text, 'response leaks ' + s).not.toContain(s); }

async function join(email: string, role: string) {
  const r = await h.call('POST', '/api/v1/team/invitations', { token: owner, body: { email, role, fullName: 'Тест ' + role } });
  expect(r.status).toBe(201);
  const letter = [...mail.sent].reverse().find((m) => m.to === email && m.text.includes('#/invite?token='))!;
  const token = decodeURIComponent(/#\/invite\?token=([A-Za-z0-9_\-%]+)/.exec(letter.text)![1]!);
  const acc = await h.call('POST', '/api/v1/auth/invite/accept', { body: { token, password: role + '-pass-12' } });
  expect(acc.status).toBe(200);
  return acc.json.token as string;
}

beforeAll(async () => {
  up = new Upstream();
  mail = new MemoryMailer();
  h = await makeHarness({ mailer: mail, llm: { fetch: up.fetch, runnerToken: RUNNER_TOKEN } });
  owner = await h.ownerWeb();
  roles.director = await join('director@example.ru', 'director');
  roles.accountant = await join('accountant@example.ru', 'accountant');
  roles.auditor = await join('auditor@example.ru', 'auditor');
}, 120_000);

describe('LLM subscriptions: slots and ensure', () => {
  it('lists empty slots for Codex and Grok without secrets', async () => {
    const r = await h.call('GET', '/api/v1/llm/subscriptions', { token: owner });
    expect(r.status).toBe(200);
    expect(r.json.slots.map((s: any) => s.providerType).sort()).toEqual(['codex', 'grok_build']);
    expect(r.json.slots.every((s: any) => !s.exists)).toBe(true);
    expect(r.json.upravaDefaultProviderId).toBeNull();
    expect(r.json.slots.find((s: any) => s.providerType === 'codex').model).toMatch(/^gpt-/);
    expect(r.json.slots.find((s: any) => s.providerType === 'grok_build').model).toMatch(/^grok-/);
  });

  it('ensure creates Codex and Grok providers once (idempotent) and never returns credentials', async () => {
    const c = await h.call('POST', '/api/v1/llm/subscriptions/ensure', { token: owner, body: { providerType: 'codex' } });
    expect(c.status).toBe(201);
    expect(c.json).toMatchObject({ providerType: 'codex', authStatus: 'disconnected', hasCredentials: false, created: true });
    codexId_ = c.json.id;
    const again = await h.call('POST', '/api/v1/llm/subscriptions/ensure', { token: owner, body: { providerType: 'codex' } });
    expect(again.status).toBe(200);
    expect(again.json.id).toBe(codexId_);
    const g = await h.call('POST', '/api/v1/llm/subscriptions/ensure', { token: owner, body: { providerType: 'grok_build' } });
    expect(g.status).toBe(201);
    grokId = g.json.id;
    const bad = await h.call('POST', '/api/v1/llm/subscriptions/ensure', { token: owner, body: { providerType: 'claude' } });
    expect(bad.status).toBe(422);
    const list = await h.call('GET', '/api/v1/llm/subscriptions', { token: owner });
    expect(list.json.slots.every((s: any) => s.exists)).toBe(true);
    noSecrets(list.text + c.text + g.text);
  });

  it('operations on a missing provider return 404', async () => {
    expect((await h.call('POST', '/api/v1/llm/subscriptions/00000000-0000-0000-0000-000000000000/test', { token: owner })).status).toBe(404);
  });
});

describe('Codex login flows', () => {
  it('device code: start → poll pending → poll connected; credentials are sealed in the DB', async () => {
    const s = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/auth/device/start', { token: owner });
    expect(s.status).toBe(200);
    expect(s.json).toMatchObject({ userCode: 'ABCD-EFGH', verificationUri: 'https://auth.openai.com/codex/device', interval: 1 });
    expect(s.json.flowId).toBeTruthy();
    let list = await h.call('GET', '/api/v1/llm/subscriptions', { token: owner });
    expect(list.json.items.find((p: any) => p.id === codexId_).authStatus).toBe('pending');

    const p1 = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/auth/device/poll', { token: owner, body: { flowId: s.json.flowId } });
    expect(p1.status).toBe(200);
    expect(p1.json.status).toBe('pending');
    const p2 = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/auth/device/poll', { token: owner, body: { flowId: s.json.flowId } });
    expect(p2.status).toBe(200);
    expect(p2.json.status).toBe('connected');
    expect(p2.json.provider).toMatchObject({ authStatus: 'connected', authMode: 'oauth_device', hasCredentials: true, accountLabel: 'owner@example.ru · plus' });
    noSecrets(s.text + p1.text + p2.text);
    const row = (await h.db.query<{ credentials_sealed: string }>('SELECT credentials_sealed FROM model_providers WHERE id = $1', [codexId_]))[0]!;
    expect(row.credentials_sealed).toMatch(/^v1\./);
    expect(row.credentials_sealed).not.toContain('codex-access');
    const flows = await h.db.query('SELECT * FROM llm_auth_flows WHERE provider_id = $1', [codexId_]);
    expect(flows.length).toBe(0);
  });

  it('test connection returns the model list', async () => {
    const r = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/test', { token: owner });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ success: true, status: 200 });
    expect(r.json.models).toContain('gpt-5.2-codex');
    expect(r.json.provider.lastTestedAt).toBeTruthy();
    noSecrets(r.text);
  });

  it('PKCE: start → state mismatch is rejected → redirect URL completes the login', async () => {
    const s = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/auth/pkce/start', { token: owner });
    expect(s.status).toBe(200);
    const u = new URL(s.json.authorizeUrl);
    expect(u.origin + u.pathname).toBe('https://auth.openai.com/oauth/authorize');
    expect(u.searchParams.get('state')).toBe(s.json.state);
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(s.json.redirectUri).toBe('http://localhost:1455/auth/callback');
    const bad = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/auth/pkce/complete', { token: owner, body: { redirectUrl: 'http://localhost:1455/auth/callback?code=pkce-code-1&state=forged' } });
    expect(bad.status).toBe(422);
    expect(bad.json.error.code).toBe('llm.state_mismatch');
    const noState = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/auth/pkce/complete', { token: owner, body: { redirectUrl: 'http://localhost:1455/auth/callback?code=pkce-code-1' } });
    expect(noState.json.error.code).toBe('llm.state_missing');
    const good = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/auth/pkce/complete', { token: owner, body: { redirectUrl: 'http://localhost:1455/auth/callback?code=pkce-code-1&state=' + encodeURIComponent(s.json.state) } });
    expect(good.status).toBe(200);
    expect(good.json).toMatchObject({ status: 'connected', provider: { authMode: 'oauth_pkce', authStatus: 'connected' } });
    const exchange = up.seen.filter((x) => x.url === 'https://auth.openai.com/oauth/token' && x.body.includes('pkce-code-1')).pop()!;
    expect(new URLSearchParams(exchange.body).get('code_verifier')).toBeTruthy();
    noSecrets(good.text + s.text);
  });

  it('imports ~/.codex/auth.json and refreshes the token', async () => {
    const authJson = JSON.stringify({ OPENAI_API_KEY: null, tokens: { id_token: codexId('imported@example.ru', 'pro'), access_token: 'codex-access-imported', refresh_token: 'codex-refresh-imported', account_id: 'acct-codex-1' }, last_refresh: new Date().toISOString() });
    const r = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/auth/import', { token: owner, body: { authJson } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ status: 'connected', provider: { authMode: 'auth_json', accountLabel: 'imported@example.ru · pro' } });
    noSecrets(r.text);
    const bad = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/auth/import', { token: owner, body: { authJson: '{not json' } });
    expect(bad.status).toBe(422);
    expect(bad.json.error.code).toBe('llm.invalid_auth_json');
    const before = up.refreshes;
    const rf = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/auth/refresh', { token: owner });
    expect(rf.status).toBe(200);
    expect(rf.json.provider.authStatus).toBe('connected');
    expect(up.refreshes).toBe(before + 1);
    noSecrets(rf.text);
  });
});

describe('Grok login flows', () => {
  it('device code: start → poll pending → poll connected', async () => {
    const s = await h.call('POST', '/api/v1/llm/subscriptions/' + grokId + '/auth/device/start', { token: owner });
    expect(s.status).toBe(200);
    expect(s.json).toMatchObject({ userCode: 'WXYZ-1234', verificationUri: 'https://accounts.x.ai/oauth2/device', interval: 2 });
    const p1 = await h.call('POST', '/api/v1/llm/subscriptions/' + grokId + '/auth/device/poll', { token: owner, body: {} });
    expect(p1.json.status).toBe('pending');
    const p2 = await h.call('POST', '/api/v1/llm/subscriptions/' + grokId + '/auth/device/poll', { token: owner, body: {} });
    expect(p2.json.status).toBe('connected');
    expect(p2.json.provider).toMatchObject({ authMode: 'oauth_device', authStatus: 'connected', accountLabel: 'grok-user@example.ru' });
    noSecrets(s.text + p1.text + p2.text);
  });

  it('imports ~/.grok/auth.json, supports the apiKey fallback and refreshes', async () => {
    const authJson = JSON.stringify({ 'https://auth.x.ai::b1a00492-073a-47ea-816f-4c329264a828': { key: jwt({ email: 'grok-import@example.ru', exp: Math.floor(Date.now() / 1000) + 7200 }), refresh_token: 'grok-refresh-imported', email: 'grok-import@example.ru', auth_mode: 'oidc' } });
    const r = await h.call('POST', '/api/v1/llm/subscriptions/' + grokId + '/auth/import', { token: owner, body: { authJson } });
    expect(r.status).toBe(200);
    expect(r.json.provider).toMatchObject({ authMode: 'auth_json', accountLabel: 'grok-import@example.ru' });
    const rf = await h.call('POST', '/api/v1/llm/subscriptions/' + grokId + '/auth/refresh', { token: owner });
    expect(rf.status).toBe(200);
    const t = await h.call('POST', '/api/v1/llm/subscriptions/' + grokId + '/test', { token: owner });
    expect(t.json).toMatchObject({ success: true });
    expect(t.json.models).toContain('grok-4.6');
    const k = await h.call('POST', '/api/v1/llm/subscriptions/' + grokId + '/auth/import', { token: owner, body: { apiKey: 'xai-key-fallback-value' } });
    expect(k.status).toBe(200);
    expect(k.json.provider).toMatchObject({ authMode: 'api_key', accountLabel: 'API key (xAI)' });
    expect(k.text).not.toContain('xai-key-fallback-value');
    const nr = await h.call('POST', '/api/v1/llm/subscriptions/' + grokId + '/auth/refresh', { token: owner });
    expect(nr.status).toBe(409);
    expect(nr.json.error.code).toBe('llm.refresh_unavailable');
    noSecrets(r.text + rf.text + t.text);
  });

  it('PKCE works for Grok as well', async () => {
    const s = await h.call('POST', '/api/v1/llm/subscriptions/' + grokId + '/auth/pkce/start', { token: owner });
    expect(s.status).toBe(200);
    expect(s.json.redirectUri).toBe('http://127.0.0.1:56121/callback');
    const r = await h.call('POST', '/api/v1/llm/subscriptions/' + grokId + '/auth/pkce/complete', { token: owner, body: { redirectUrl: 'http://127.0.0.1:56121/callback?code=grok-pkce&state=' + s.json.state } });
    expect(r.status).toBe(200);
    expect(r.json.provider.authMode).toBe('oauth_pkce');
  });
});

describe('Uprava default subscription and completions', () => {
  it('uprava/complete without a default → 409', async () => {
    const r = await h.call('POST', '/api/v1/llm/uprava/complete', { token: owner, body: { prompt: 'Привет' } });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('llm.no_uprava_default');
  });

  it('set-uprava-default picks exactly one provider; completions go through it', async () => {
    const d = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/set-uprava-default', { token: owner, body: {} });
    expect(d.status).toBe(200);
    expect(d.json.upravaDefaultProviderId).toBe(codexId_);
    expect(d.json.provider.isUpravaDefault).toBe(true);
    const c = await h.call('POST', '/api/v1/llm/uprava/complete', { token: owner, body: { prompt: 'Кто ты?' } });
    expect(c.status).toBe(200);
    expect(c.json).toMatchObject({ text: 'Привет от Codex', model: 'gpt-5.2-codex', providerType: 'codex', usage: { inputTokens: 11, outputTokens: 4, totalTokens: 15 } });
    const g = await h.call('POST', '/api/v1/llm/subscriptions/' + grokId + '/set-uprava-default', { token: owner, body: { enabled: true } });
    expect(g.json.upravaDefaultProviderId).toBe(grokId);
    const list = await h.call('GET', '/api/v1/llm/subscriptions', { token: owner });
    expect(list.json.items.filter((p: any) => p.isUpravaDefault).map((p: any) => p.id)).toEqual([grokId]);
    const gc = await h.call('POST', '/api/v1/llm/uprava/complete', { token: owner, body: { messages: [{ role: 'user', content: 'Привет' }] } });
    expect(gc.json).toMatchObject({ text: 'Ответ Grok', providerType: 'grok_build', usage: { totalTokens: 10 } });
    const off = await h.call('POST', '/api/v1/llm/subscriptions/' + grokId + '/set-uprava-default', { token: owner, body: { enabled: false } });
    expect(off.json.upravaDefaultProviderId).toBeNull();
    noSecrets(c.text + gc.text + list.text);
  });
});

describe('internal runner proxy', () => {
  it('401 without or with a wrong bearer', async () => {
    expect((await h.call('POST', '/api/v1/internal/llm/complete', { body: { prompt: 'x' } })).status).toBe(401);
    expect((await h.call('POST', '/api/v1/internal/llm/complete', { token: 'wrong-bearer-value-xx', body: { prompt: 'x' } })).status).toBe(401);
    expect((await h.call('POST', '/api/v1/internal/llm/complete', { token: owner, body: { prompt: 'x' } })).status).toBe(401);
  });

  it('200 with the runner bearer for an explicit provider', async () => {
    const r = await h.call('POST', '/api/v1/internal/llm/complete', { token: RUNNER_TOKEN, body: { providerId: codexId_, messages: [{ role: 'system', content: 'Ты агент' }, { role: 'user', content: 'Сделай' }] } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ text: 'Привет от Codex', providerId: codexId_ });
    noSecrets(r.text);
  });

  it('refreshes an expiring access token automatically before inference', async () => {
    const stale = jwt({ exp: Math.floor(Date.now() / 1000) + 30 });
    const imp = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/auth/import', { token: owner, body: { authJson: { tokens: { access_token: stale, refresh_token: 'codex-refresh-stale', id_token: codexId('owner@example.ru') } } } });
    expect(imp.status).toBe(200);
    const before = up.refreshes;
    const r = await h.call('POST', '/api/v1/internal/llm/complete', { token: RUNNER_TOKEN, body: { providerId: codexId_, prompt: 'ping' } });
    expect(r.status).toBe(200);
    expect(up.refreshes).toBe(before + 1);
    const call = up.seen.filter((x) => x.url === 'https://chatgpt.com/backend-api/codex/responses').pop()!;
    expect(call.headers.authorization).toContain('codex-access-refreshed');
  });

  it('routes by agent binding: bound subscription provider is used', async () => {
    const companyId = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'subs', name: 'Подписки', monthlyBudgetMinor: 100_000 } })).json.id;
    const agentId = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId, roleKey: 'cto', displayName: 'CTO' } })).json.id;
    expect((await h.call('POST', '/api/v1/agents/' + agentId + '/providers', { token: owner, body: { providerId: grokId, priority: 10 } })).status).toBeLessThan(300);
    const r = await h.call('POST', '/api/v1/internal/llm/complete', { token: RUNNER_TOKEN, body: { agentId, prompt: 'ping' } });
    expect(r.status).toBe(200);
    expect(r.json.providerType).toBe('grok_build');
    const list = await h.call('GET', '/api/v1/llm/subscriptions', { token: owner });
    expect(list.json.items.find((p: any) => p.id === grokId).boundAgents).toBe(1);
  });
});

describe('RBAC for subscription endpoints', () => {
  it('director, accountant and auditor get 403 on reads and mutations', async () => {
    for (const role of ['director', 'accountant', 'auditor']) {
      const token = roles[role]!;
      expect((await h.call('GET', '/api/v1/llm/subscriptions', { token })).status, role).toBe(403);
      for (const path of ['ensure', codexId_ + '/auth/device/start', codexId_ + '/auth/device/poll', codexId_ + '/auth/pkce/start', codexId_ + '/auth/pkce/complete',
        codexId_ + '/auth/import', codexId_ + '/auth/refresh', codexId_ + '/test', codexId_ + '/disconnect', codexId_ + '/set-uprava-default']) {
        const r = await h.call('POST', '/api/v1/llm/subscriptions/' + path, { token, body: path === 'ensure' ? { providerType: 'codex' } : {} });
        expect(r.status, role + ' ' + path).toBe(403);
      }
      expect((await h.call('POST', '/api/v1/llm/uprava/complete', { token, body: { prompt: 'x' } })).status, role).toBe(403);
    }
    expect((await h.call('GET', '/api/v1/llm/subscriptions')).status).toBe(401);
  });
});

describe('disconnect', () => {
  it('Grok disconnect revokes the token at xAI and clears credentials', async () => {
    const before = up.revoked.length;
    const r = await h.call('POST', '/api/v1/llm/subscriptions/' + grokId + '/disconnect', { token: owner });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ status: 'disconnected', revoked: true, provider: { authStatus: 'disconnected', hasCredentials: false, accountLabel: null } });
    expect(up.revoked.length).toBe(before + 1);
    noSecrets(r.text);
  });

  it('Codex disconnect clears credentials; refresh afterwards → 409', async () => {
    await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/set-uprava-default', { token: owner, body: { enabled: true } });
    const r = await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/disconnect', { token: owner });
    expect(r.status).toBe(200);
    expect(r.json.provider).toMatchObject({ authStatus: 'disconnected', hasCredentials: false, isUpravaDefault: false });
    expect((await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/auth/refresh', { token: owner })).status).toBe(409);
    expect((await h.call('POST', '/api/v1/llm/subscriptions/' + codexId_ + '/set-uprava-default', { token: owner, body: {} })).status).toBe(409);
  });

  it('audit log mentions subscription actions without secrets and the hash chain stays intact', async () => {
    const rows = await h.db.query<{ action: string; payload: unknown }>("SELECT action, payload FROM audit_log WHERE action LIKE 'llm_subscription.%'");
    expect(rows.length).toBeGreaterThan(10);
    noSecrets(JSON.stringify(rows));
    const v = await h.call('GET', '/api/v1/audit/verify', { token: owner });
    expect(v.status).toBe(200);
  });
});
