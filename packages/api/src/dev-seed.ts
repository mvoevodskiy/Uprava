/**
 * Local development seed (UPRAVA_DEV_SEED=1): a realistic holding built through the real HTTP API,
 * so every row passes the same OPA checks, cards, ledger and audit as in production.
 * Idempotent: does nothing when companies already exist.
 */
import type { Hono } from 'hono';
import type { Env } from './context';

type Call = (method: string, path: string, body?: unknown, token?: string) => Promise<any>;

export function caller(app: Hono<Env>): Call {
  return async (method, path, body, token) => {
    const headers: Record<string, string> = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json: any; try { json = JSON.parse(text); } catch { json = text; }
    if (res.status >= 400) throw new Error(`${method} ${path} → ${res.status} ${text}`);
    return json;
  };
}

const RUB = 100;

export async function seedDev(app: Hono<Env>, o: { ownerId: string; ownerPassword: string }): Promise<boolean> {
  const call = caller(app);
  const owner = (await call('POST', '/api/v1/auth/login', { personId: o.ownerId, password: o.ownerPassword })).token as string;
  if ((await call('GET', '/api/v1/companies', undefined, owner)).items.length > 0) return false;

  await call('PUT', '/api/v1/i18n/languages/en', { enabled: true, name: 'English' }, owner);

  const co = async (slug: string, name: string, budget: number) =>
    (await call('POST', '/api/v1/companies', { slug, name, role: 'operating', monthlyBudgetMinor: budget * RUB }, owner)).id as string;
  const sever = await co('sever', 'Северный код', 600_000);
  const luch = await co('luch', 'Лучина', 300_000);
  const akvilon = await co('akvilon', 'Аквилон', 450_000);

  // Forges (2026-12-12): Uprava itself on cloud GitFlic, projects on GitFlic Self-Hosted, other installs on GitLab Self-Hosted.
  await call('POST', '/api/v1/repos', { companyId: sever, name: 'uprava', hosting: 'gitflic_cloud', sshUrl: 'git@gitflic.ru:mvoevodskiy/uprava.git' }, owner);
  await call('POST', '/api/v1/repos', { companyId: sever, name: 'sever-app', hosting: 'gitflic_self_hosted', baseUrl: 'https://git.vega.local', sshUrl: 'ssh://git@git.vega.local:2222/sever/app.git', projectPath: 'sever/app', tokenRef: 'vault://forge/gitflic-token' }, owner);
  await call('POST', '/api/v1/repos', { companyId: luch, name: 'booking', hosting: 'github', sshUrl: 'git@github.com:luchina/booking.git' }, owner);
  await call('POST', '/api/v1/repos', { companyId: akvilon, name: 'crm', hosting: 'gitlab_self_hosted', baseUrl: 'https://gitlab.corp.local', sshUrl: 'ssh://git@gitlab.corp.local:2222/akvilon/crm.git', projectPath: 'akvilon/crm', tokenRef: 'vault://forge/gitlab-token' }, owner);

  // Models & subscriptions: Grok subscription is active now; the rest are disabled templates to be tested later.
  const prov = (b: Record<string, unknown>) => call('POST', '/api/v1/providers', b, owner);
  await prov({ slug: 'grok-build', name: 'Grok Build (подписка)', providerType: 'grok_build', authMode: 'subscription', modelName: 'grok-build', priority: 10 });
  await prov({ slug: 'cursor-agent', name: 'Cursor Agent (подписка Grok)', providerType: 'cursor_agent', authMode: 'cli_profile', modelName: 'grok', priority: 20, extraParams: { profile: 'default' } });
  await prov({ slug: 'codex', name: 'Codex — шаблон', providerType: 'codex', authMode: 'cli_profile', enabled: false, priority: 100 });
  await prov({ slug: 'claude', name: 'Claude — шаблон', providerType: 'claude', authMode: 'api_key', secretRef: 'vault://providers/claude', enabled: false, priority: 100 });
  await prov({ slug: 'qwen', name: 'Qwen — шаблон', providerType: 'qwen', authMode: 'api_key', secretRef: 'vault://providers/qwen', enabled: false, priority: 100 });
  await prov({ slug: 'openai-compatible', name: 'OpenAI-совместимый — шаблон', providerType: 'openai_compatible', authMode: 'api_key', baseUrl: 'https://llm.example.local/v1', secretRef: 'vault://providers/openai-compatible', enabled: false, priority: 100 });

  const agent = async (companyId: string, roleKey: string, displayName: string) => {
    const id = (await call('POST', '/api/v1/agents', { companyId, roleKey, displayName }, owner)).id as string;
    const token = (await call('POST', `/api/v1/agents/${id}/token`, undefined, owner)).token as string;
    return { id, token };
  };
  const severCd = await agent(sever, 'commercial_director', 'Вера · коммерческий директор');
  const severCto = await agent(sever, 'cto', 'Тимур · CTO');
  const luchCd = await agent(luch, 'commercial_director', 'Олег · коммерческий директор');
  await agent(luch, 'designer', 'Ника · дизайнер');
  const akvCd = await agent(akvilon, 'commercial_director', 'Дана · коммерческий директор');

  const ini = async (companyId: string, title: string) =>
    (await call('POST', '/api/v1/initiatives', { companyId, type: 'CLIENT_DELIVERY', title }, owner)).id as string;
  const iniSever = await ini(sever, 'Модуль оплаты по СБП');
  const iniLuch = await ini(luch, 'Онлайн-бронирование');
  const iniAkv = await ini(akvilon, 'CRM для дилеров');

  // Client payments through the mock T-Bank: invoice → signed webhook → double-entry credit.
  const pay = async (companyId: string, initiativeId: string, rub: number, key: string, confirm = true) => {
    const inv = await call('POST', '/api/v1/treasury/invoices', { companyId, initiativeId, amountMinor: rub * RUB, description: 'Оплата по договору', idempotencyKey: key }, owner);
    if (confirm) await call('POST', '/api/v1/treasury/webhooks/tbank/simulate', { invoiceId: inv.invoice.id, status: 'CONFIRMED' }, owner);
  };
  await pay(sever, iniSever, 1_840_000, 'seed-inv-sever-1');
  await pay(luch, iniLuch, 420_000, 'seed-inv-luch-1');
  await pay(akvilon, iniAkv, 760_000, 'seed-inv-akv-1');
  await pay(luch, iniLuch, 95_000, 'seed-inv-luch-2', false); // left NEW for the webhook tester

  // Finance switch is blocking by default; unlocking goes through an owner card.
  const unlock = (await call('PUT', '/api/v1/switches/finance', { blocking: false }, owner)).card;
  await call('POST', `/api/v1/cards/${unlock.id}/decide`, { decision: 'approve', paramsHash: unlock.params_hash }, owner);

  // One executed spend (ledger), then pending cards for the queue.
  const executed = (await call('POST', '/api/v1/actions', { class: 'spend', amountMinor: 120_000 * RUB, portfolio: 'commercial', initiativeId: iniAkv }, akvCd.token)).card;
  await call('POST', `/api/v1/cards/${executed.id}/decide`, { decision: 'approve', paramsHash: executed.params_hash }, owner);
  await call('POST', `/api/v1/cards/${executed.id}/always-allow`, { maxAmountMinor: 30_000 * RUB }, owner);
  await call('POST', '/api/v1/actions', { class: 'spend', amountMinor: 600_000 * RUB, portfolio: 'commercial', initiativeId: iniSever }, severCd.token); // > TOTP threshold
  await call('POST', '/api/v1/actions', { class: 'spend', amountMinor: 40_000 * RUB, portfolio: 'commercial', initiativeId: iniLuch }, luchCd.token);
  await call('POST', '/api/v1/actions', { class: 'sales.outbound', external: false }, severCd.token);
  for (let i = 0; i < 4; i++) {
    const c = (await call('POST', '/api/v1/actions', { class: 'research', external: false }, severCto.token)).card;
    if (c) await call('POST', `/api/v1/cards/${c.id}/decide`, { decision: 'approve', paramsHash: c.params_hash }, owner);
  }

  // Settings: one safe change (applied) and one risk raise (waits as a card).
  await call('PUT', '/api/v1/settings/burn.warn', { value: 7000 }, owner);
  await call('PUT', '/api/v1/settings/confirm.totp.threshold', { value: 1_000_000 * RUB }, owner);

  // A finished run through the ExecutionPort mock.
  await call('POST', '/api/v1/runs', { agentId: severCto.id, initiativeId: iniSever, prompt: 'Собрать модуль оплаты по СБП', idempotencyKey: 'seed-run-1' }, owner);

  // A pending dictionary draft for the approval demo.
  await call('PUT', '/api/v1/i18n/entries/en/ui.demo.greeting', { message: 'Good morning, {name}!' }, owner);
  await call('PUT', '/api/v1/i18n/entries/ru/ui.demo.greeting', { message: 'Доброе утро, {name}!' }, owner);
  return true;
}
