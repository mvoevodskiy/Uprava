import { beforeAll, describe, expect, it } from 'vitest';
import { makeHarness, type Harness } from './harness';

let h: Harness;
let owner: string;
let observer: string;
let companyId: string;
let otherCompany: string;

beforeAll(async () => {
  h = await makeHarness();
  owner = await h.ownerWeb();
  companyId = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'sever', name: 'Северный код', monthlyBudgetMinor: 100_000_00 } })).json.id;
  otherCompany = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'yug', name: 'Южный', monthlyBudgetMinor: 50_000_00 } })).json.id;
  observer = await h.observer([companyId]);
}, 60_000);

const create = (body: Record<string, unknown>, token = owner) => h.call('POST', '/api/v1/providers', { token, body });

describe('model providers & subscriptions registry', () => {
  it('several instances of the same type with distinct slugs and access parameters', async () => {
    const a = await create({ slug: 'grok-main', name: 'Grok (подписка)', providerType: 'grok_build', authMode: 'subscription', modelName: 'grok-build', priority: 10 });
    expect(a.status).toBe(201);
    expect(a.json).toMatchObject({ slug: 'grok-main', providerType: 'grok_build', authMode: 'subscription', enabled: true, priority: 10, hasSecret: false, companyId: null });
    const b = await create({ slug: 'grok-api', name: 'Grok API', providerType: 'grok_build', authMode: 'api_key', secretRef: 'vault://grok/api', priority: 20, rateLimitPerMin: 60, companyId });
    expect(b.status).toBe(201);
    expect(b.json).toMatchObject({ hasSecret: true, secretRef: 'vault://grok/api', companyId, rateLimitPerMin: 60 });
    const c1 = await create({ slug: 'oai-local', name: 'vLLM local', providerType: 'openai_compatible', authMode: 'api_key', baseUrl: 'http://10.0.0.5:8000/v1', secretRef: 'env:VLLM_KEY', modelName: 'qwen3-coder', extraParams: { temperature: 0.2, max_tokens: 4096 } });
    const c2 = await create({ slug: 'oai-openrouter', name: 'OpenRouter', providerType: 'openai_compatible', authMode: 'api_key', baseUrl: 'https://openrouter.ai/api/v1', secretRef: 'vault://openrouter/key' });
    expect([c1.status, c2.status]).toEqual([201, 201]);
    expect((await create({ slug: 'grok-main', name: 'dup', providerType: 'grok_build', authMode: 'subscription' })).json.error.code).toBe('provider.duplicate_slug');
    const list = (await h.call('GET', '/api/v1/providers', { token: owner })).json.items;
    expect(list.filter((p: any) => p.providerType === 'grok_build')).toHaveLength(2);
    expect(list.filter((p: any) => p.providerType === 'openai_compatible')).toHaveLength(2);
  });

  it('validation: base URL for openai_compatible, secret ref for api_key, unknown type/auth', async () => {
    const codeOf = async (b: Record<string, unknown>) => (await create(b)).json.error?.code;
    expect(await codeOf({ slug: 'oai-x', name: 'x', providerType: 'openai_compatible', authMode: 'subscription' })).toBe('provider.base_url_required');
    expect(await codeOf({ slug: 'claude-x', name: 'x', providerType: 'claude', authMode: 'api_key' })).toBe('provider.secret_ref_required');
    expect(await codeOf({ slug: 'mistral', name: 'x', providerType: 'mistral', authMode: 'api_key' })).toBe('provider.invalid_type');
    expect(await codeOf({ slug: 'claude-y', name: 'x', providerType: 'claude', authMode: 'oauth' })).toBe('provider.invalid_auth_mode');
    expect(await codeOf({ slug: 'Bad Slug', name: 'x', providerType: 'claude', authMode: 'cli_profile' })).toBe('provider.invalid_slug');
    expect(await codeOf({ slug: 'claude-z', name: 'x', providerType: 'claude', authMode: 'api_key', secretRef: 'plain-text' })).toBe('provider.invalid_secret_ref');
  });

  it('raw secrets are rejected everywhere and never stored or audited', async () => {
    const leaks: Array<Record<string, unknown>> = [
      { secretRef: 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz' },
      { extraParams: { api_key: 'whatever' } },
      { extraParams: { headers: { Authorization: 'Bearer abc' } } },
      { extraParams: { note: 'xai-ABCDEFGHIJKLMNOPQRST' } },
      { baseUrl: 'https://user:pass@llm.example.com/v1' },
      { baseUrl: 'https://llm.example.com/v1?api_key=abc' },
    ];
    for (const [i, l] of leaks.entries()) {
      const r = await create({ slug: `leak-${i}`, name: 'x', providerType: 'openai_compatible', authMode: 'api_key', baseUrl: 'https://llm.example.com/v1', secretRef: 'vault://x', ...l });
      expect(r.status, JSON.stringify(l)).toBe(422);
      expect(['provider.raw_secret', 'provider.invalid_base_url']).toContain(r.json.error.code);
    }
    const audit = JSON.stringify((await h.call('GET', '/api/v1/audit?limit=500', { token: owner })).json);
    expect(audit).not.toMatch(/sk-ant|xai-ABC|user:pass|Bearer abc/);
    expect(audit).toContain('provider.create');
    expect(audit).not.toContain('vault://grok/api');
  });

  it('update and disable (DELETE) are audited; slug/type are immutable', async () => {
    const list = (await h.call('GET', '/api/v1/providers', { token: owner })).json.items;
    const g = list.find((p: any) => p.slug === 'grok-api');
    const u = await h.call('PUT', `/api/v1/providers/${g.id}`, { token: owner, body: { priority: 5, secretRef: 'vault://grok/api-v2', extraParams: { region: 'eu' } } });
    expect(u.json).toMatchObject({ priority: 5, secretRef: 'vault://grok/api-v2', extraParams: { region: 'eu' } });
    expect((await h.call('PUT', `/api/v1/providers/${g.id}`, { token: owner, body: { providerType: 'claude' } })).json.error.code).toBe('provider.immutable_field');
    expect((await h.call('PUT', `/api/v1/providers/${g.id}`, { token: owner, body: { extraParams: { token: 'x' } } })).json.error.code).toBe('provider.raw_secret');
    const d = await h.call('DELETE', `/api/v1/providers/${g.id}`, { token: owner });
    expect(d.json.enabled).toBe(false);
    expect((await h.call('GET', '/api/v1/providers?enabled=true', { token: owner })).json.items.some((p: any) => p.id === g.id)).toBe(false);
    const audit = (await h.call('GET', '/api/v1/audit?limit=500', { token: owner })).json;
    const actions = JSON.stringify(audit);
    expect(actions).toContain('provider.update');
    expect(actions).toContain('provider.disable');
  });

  it('observers read holding-wide and their companies only; all writes forbidden', async () => {
    const yug = await create({ slug: 'qwen-yug', name: 'Qwen Юг', providerType: 'qwen', authMode: 'api_key', secretRef: 'vault://qwen/yug', companyId: otherCompany });
    const r = await h.call('GET', '/api/v1/providers', { token: observer });
    expect(r.status).toBe(200);
    const slugs = r.json.items.map((p: any) => p.slug);
    expect(slugs).toContain('grok-main');
    expect(slugs).toContain('grok-api');
    expect(slugs).not.toContain('qwen-yug');
    expect((await h.call('GET', `/api/v1/providers/${yug.json.id}`, { token: observer })).status).toBe(404);
    expect((await create({ slug: 'obs', name: 'x', providerType: 'claude', authMode: 'cli_profile' }, observer)).status).toBe(403);
    expect((await h.call('PUT', `/api/v1/providers/${yug.json.id}`, { token: observer, body: { priority: 1 } })).status).toBe(403);
    expect((await h.call('DELETE', `/api/v1/providers/${yug.json.id}`, { token: observer })).status).toBe(403);
  });

  it('agent bindings: several providers per agent, company scope enforced', async () => {
    const ag = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId, roleKey: 'cto', displayName: 'CTO' } })).json;
    const list = (await h.call('GET', '/api/v1/providers', { token: owner })).json.items;
    const id = (s: string) => list.find((p: any) => p.slug === s).id;
    expect((await h.call('POST', `/api/v1/agents/${ag.id}/providers`, { token: owner, body: { providerId: id('grok-main'), priority: 1 } })).status).toBe(201);
    expect((await h.call('POST', `/api/v1/agents/${ag.id}/providers`, { token: owner, body: { providerId: id('oai-local'), priority: 2 } })).status).toBe(201);
    expect((await h.call('POST', `/api/v1/agents/${ag.id}/providers`, { token: owner, body: { providerId: id('qwen-yug') } })).json.error.code).toBe('provider.company_mismatch');
    const b = await h.call('GET', `/api/v1/agents/${ag.id}/providers`, { token: observer });
    expect(b.json.items.map((p: any) => p.slug)).toEqual(['grok-main', 'oai-local']);
    expect((await h.call('DELETE', `/api/v1/agents/${ag.id}/providers/${id('oai-local')}`, { token: owner })).json.ok).toBe(true);
    expect((await h.call('GET', `/api/v1/agents/${ag.id}/providers`, { token: owner })).json.items).toHaveLength(1);
  });
});

describe('forges: GitFlic cloud / self-hosted, GitLab self-hosted, GitHub', () => {
  const repo = (body: Record<string, unknown>) => h.call('POST', '/api/v1/repos', { token: owner, body: { companyId, ...body } });
  it('accepts new forge kinds; self-hosted needs a base URL matching the SSH host', async () => {
    expect((await repo({ name: 'uprava', hosting: 'gitflic_cloud', sshUrl: 'git@gitflic.ru:mvoevodskiy/uprava.git' })).json.hosting).toBe('gitflic_cloud');
    const sh = await repo({ name: 'proj', hosting: 'gitflic_self_hosted', baseUrl: 'https://git.vega.local/', sshUrl: 'ssh://git@git.vega.local:2222/vega/proj.git' });
    expect(sh.status).toBe(201);
    expect(sh.json).toMatchObject({ hosting: 'gitflic_self_hosted', forge_base_url: 'https://git.vega.local' });
    expect((await repo({ name: 'gl', hosting: 'gitlab_self_hosted', baseUrl: 'https://gitlab.corp', sshUrl: 'git@gitlab.corp:team/app.git' })).status).toBe(201);
    expect((await repo({ name: 'gh', hosting: 'github', sshUrl: 'git@github.com:x/y.git' })).status).toBe(201);
    expect((await repo({ name: 'nb', hosting: 'gitflic_self_hosted', sshUrl: 'git@git.vega.local:vega/x.git' })).json.error.code).toBe('repo.base_url_required');
    expect((await repo({ name: 'mm', hosting: 'gitlab_self_hosted', baseUrl: 'https://gitlab.corp', sshUrl: 'git@evil.example:team/app.git' })).json.error.code).toBe('repo.host_mismatch');
    expect((await repo({ name: 'bu', hosting: 'gitlab_self_hosted', baseUrl: 'ftp://gitlab.corp', sshUrl: 'git@gitlab.corp:team/app.git' })).json.error.code).toBe('repo.invalid_base_url');
    expect((await repo({ name: 'https', hosting: 'gitflic_cloud', sshUrl: 'https://gitflic.ru/x/y.git' })).json.error.code).toBe('repo.ssh_required');
  });
  it('switching an existing repo to self-hosted requires the base URL', async () => {
    const r = (await repo({ name: 'mv', hosting: 'gitflic', sshUrl: 'git@git.vega.local:vega/mv.git' })).json;
    expect((await h.call('PATCH', `/api/v1/repos/${r.id}`, { token: owner, body: { hosting: 'gitflic_self_hosted' } })).json.error.code).toBe('repo.base_url_required');
    const ok = await h.call('PATCH', `/api/v1/repos/${r.id}`, { token: owner, body: { hosting: 'gitflic_self_hosted', baseUrl: 'https://git.vega.local' } });
    expect(ok.json).toMatchObject({ hosting: 'gitflic_self_hosted', forge_base_url: 'https://git.vega.local' });
  });
});
