import { beforeAll, describe, expect, it } from 'vitest';
import { makeHarness, type Harness } from './harness';

let h: Harness;
let owner: string; // web session
let mini: string; // Mini App session
let companyA: string;
let companyB: string;
let initiativeA: string;

beforeAll(async () => {
  h = await makeHarness();
  owner = await h.ownerWeb();
  mini = await h.ownerMiniApp();
  companyA = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'sever', name: 'Северный код', role: 'operating', monthlyBudgetMinor: 600_000_00 } })).json.id;
  companyB = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'luch', name: 'Лучина', role: 'operating', monthlyBudgetMinor: 300_000_00 } })).json.id;
  initiativeA = (await h.call('POST', '/api/v1/initiatives', { token: owner, body: { companyId: companyA, type: 'CLIENT_DELIVERY', title: 'Модуль СБП' } })).json.id;
}, 60_000);

describe('health & auth', () => {
  it('/health and /ready (db + real OPA + execution port)', async () => {
    expect((await h.call('GET', '/health')).json).toMatchObject({ ok: true, service: 'uprava-api' });
    const r = await h.call('GET', '/ready');
    expect(r.status).toBe(200);
    expect(r.json.checks).toEqual({ db: true, opa: true, execution: true });
  });

  it('rejects missing/invalid tokens and bad Telegram signatures, with localized error bodies', async () => {
    const r = await h.call('GET', '/api/v1/companies');
    expect(r.status).toBe(401);
    expect(r.json.error).toEqual({ code: 'auth.unauthenticated', message: 'Нужно войти', details: {} });
    const en = await h.call('GET', '/api/v1/companies', { headers: { 'accept-language': 'en-US' } });
    expect(en.json.error.message).toBe('Sign-in required');
    const bad = await h.call('POST', '/api/v1/auth/telegram', { body: { initData: h.initData(4242).replace('AAE-test', 'forged') } });
    expect(bad.status).toBe(401);
    expect(bad.json.error.code).toBe('auth.telegram_invalid');
    expect((await h.call('POST', '/api/v1/auth/login', { body: { personId: h.ownerId, password: 'wrong' } })).status).toBe(401);
  });

  it('Mini App session lasts 12 h (session.miniapp)', async () => {
    const t = await h.ownerMiniApp();
    const me = await h.call('GET', '/api/v1/auth/me', { token: t });
    expect(me.json).toMatchObject({ kind: 'owner', channel: 'telegram_miniapp' });
    h.shift(12 * 3600_000 - 60_000);
    expect((await h.call('GET', '/api/v1/auth/me', { token: t })).status).toBe(200);
    h.shift(120_000);
    expect((await h.call('GET', '/api/v1/auth/me', { token: t })).status).toBe(401);
    h.shift(-(12 * 3600_000 + 60_000));
  });
});

describe('companies & repositories', () => {
  it('rejects a company without monthly budget (no global default)', async () => {
    const r = await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'polye', name: 'Поле', role: 'operating' } });
    expect(r.status).toBe(422);
    expect(r.json.error).toMatchObject({ code: 'company.budget_required', message: 'Укажите бюджет месяца компании', details: { missing: ['budget.month'] } });
  });

  it('budget becomes the company value of budget.month; subaccount opened', async () => {
    const s = await h.call('GET', `/api/v1/settings?companyId=${companyA}`, { token: owner });
    expect(s.json.items.find((x: any) => x.key === 'budget.month')).toMatchObject({ value: 600_000_00, source: 'company_override' });
    const b = await h.call('GET', '/api/v1/treasury/balances', { token: owner });
    expect(b.json.items.some((x: any) => x.kind === 'company_subaccount' && x.company_id === companyA)).toBe(true);
  });

  it('repos: hosting per repo, default from setting, SSH only', async () => {
    const def = await h.call('POST', '/api/v1/repos', { token: owner, body: { companyId: companyA, name: 'uprava', sshUrl: 'git@gitflic.ru:mvoevodskiy/uprava.git' } });
    expect(def.status).toBe(201);
    expect(def.json.hosting).toBe('gitflic');
    const gl = await h.call('POST', '/api/v1/repos', { token: owner, body: { companyId: companyA, name: 'corp', hosting: 'gitlab', sshUrl: 'ssh://git@gitlab.corp:2222/team/app.git' } });
    expect(gl.json.hosting).toBe('gitlab');
    const https = await h.call('POST', '/api/v1/repos', { token: owner, body: { companyId: companyA, name: 'x', hosting: 'github', sshUrl: 'https://github.com/x/y.git' } });
    expect(https.status).toBe(422);
    expect(https.json.error.code).toBe('repo.ssh_required');
    const bad = await h.call('POST', '/api/v1/repos', { token: owner, body: { companyId: companyA, name: 'y', hosting: 'bitbucket', sshUrl: 'git@b.org:x/y.git' } });
    expect(bad.json.error.code).toBe('repo.invalid_hosting');
  });
});

describe('RBAC', () => {
  it('observer reads only granted companies and cannot edit settings or decide cards', async () => {
    const obs = await h.observer([companyB]);
    const list = await h.call('GET', '/api/v1/companies', { token: obs });
    expect(list.json.items.map((c: any) => c.id)).toEqual([companyB]);
    expect((await h.call('GET', `/api/v1/companies/${companyA}`, { token: obs })).status).toBe(404);
    const set = await h.call('PUT', '/api/v1/settings/burn.warn', { token: obs, body: { value: 5000 } });
    expect(set.status).toBe(403);
    expect(set.json.error).toMatchObject({ code: 'auth.read_only', message: 'Режим наблюдателя: только чтение' });
    const card = (await h.call('PUT', '/api/v1/switches/payments', { token: owner, body: { blocking: false } })).json.card;
    const dec = await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: obs, body: { decision: 'approve', paramsHash: card.params_hash } });
    expect(dec.status).toBe(403);
    expect((await h.call('POST', '/api/v1/companies', { token: obs, body: { slug: 'zz', name: 'Z', monthlyBudgetMinor: 1 } })).status).toBe(403);
    // observer may change their own language
    expect((await h.call('PUT', '/api/v1/i18n/me/language', { token: obs, body: { locale: 'en' } })).status).toBe(200);
    expect((await h.call('PUT', '/api/v1/settings/burn.warn', { token: obs, body: { value: 1 } })).json.error.message).toBe('Observer mode: read-only');
    expect((await h.call('GET', '/api/v1/settings', { token: obs })).json.editable).toBe(false);
  });
});

describe('settings', () => {
  it('safe change applies directly with history and audit', async () => {
    const r = await h.call('PUT', '/api/v1/settings/burn.warn', { token: owner, body: { value: 6000 } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ status: 'applied', history: { key: 'burn.warn', new_value: 6000, raises_risk: false } });
    const hist = await h.call('GET', '/api/v1/settings/history?key=burn.warn', { token: owner });
    expect(hist.json.items).toHaveLength(1);
    const audit = await h.call('GET', '/api/v1/audit?objectType=setting&objectId=burn.warn', { token: owner });
    expect(audit.json.items[0]).toMatchObject({ action: 'setting.change', decision: 'executed' });
  });

  it('risk-raising change creates an owner card instead of applying; approval applies it', async () => {
    const r = await h.call('PUT', '/api/v1/settings/confirm.totp.threshold', { token: owner, body: { value: 1_000_000_00 } });
    expect(r.status).toBe(202);
    expect(r.json.status).toBe('card_required');
    const card = r.json.card;
    expect(card).toMatchObject({ card_type: 'setting.change', status: 'PENDING' });
    expect((await h.call('GET', '/api/v1/settings', { token: owner })).json.items.find((x: any) => x.key === 'confirm.totp.threshold').value).toBe(500_000_00);
    const d = await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: owner, body: { decision: 'approve', paramsHash: card.params_hash } });
    expect(d.status).toBe(200);
    expect(d.json.card.status).toBe('EXECUTED');
    expect((await h.call('GET', '/api/v1/settings', { token: owner })).json.items.find((x: any) => x.key === 'confirm.totp.threshold').value).toBe(1_000_000_00);
    // lowering back is immediate, then a rollback of that lowering raises risk → card again
    const down = await h.call('PUT', '/api/v1/settings/confirm.totp.threshold', { token: owner, body: { value: 500_000_00 } });
    expect(down.json.status).toBe('applied');
    const rb = await h.call('POST', `/api/v1/settings/history/${down.json.history.id}/rollback`, { token: owner });
    expect(rb.status).toBe(202);
    expect(rb.json.card.params.rollbackOf).toBe(down.json.history.id);
  });

  it('per-company override, global-only rejection, personal quiet hours', async () => {
    const o = await h.call('PUT', '/api/v1/settings/ratio.threshold', { token: owner, body: { scope: 'company', companyId: companyB, value: 2000 } });
    expect(o.json.status).toBe('applied');
    expect((await h.call('GET', `/api/v1/settings/overrides?companyId=${companyB}`, { token: owner })).json.items.find((x: any) => x.key === 'ratio.threshold').value).toBe(2000);
    expect((await h.call('PUT', '/api/v1/settings/payments.daily', { token: owner, body: { scope: 'company', companyId: companyB, value: 1 } })).json.error.code).toBe('settings.scope');
    const q = await h.call('PUT', '/api/v1/settings/me/quiet.hours', { token: owner, body: { value: null } });
    expect(q.json.status).toBe('applied');
    expect((await h.call('PUT', '/api/v1/settings/burn.warn', { token: owner, body: { value: 20000 } })).json.error.code).toBe('settings.validation');
  });
});

describe('treasury: T-Bank mock webhooks', () => {
  it('signature check, idempotent replay, double-entry balance', async () => {
    const inv = await h.call('POST', '/api/v1/treasury/invoices', { token: owner, body: { companyId: companyA, initiativeId: initiativeA, amountMinor: 1_840_000_00, description: 'Оплата заказа', idempotencyKey: 'inv-1' } });
    expect(inv.status).toBe(201);
    const n = h.bank.notification(inv.json.invoice.provider_payment_id, 'CONFIRMED');
    const forged = await h.call('POST', '/api/v1/treasury/webhooks/tbank', { body: { ...n, Amount: 1 } });
    expect(forged.status).toBe(403);
    const ok = await h.call('POST', '/api/v1/treasury/webhooks/tbank', { body: n });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('OK');
    expect((await h.call('POST', '/api/v1/treasury/webhooks/tbank', { body: n })).text).toBe('OK'); // replay
    const ledger = await h.call('GET', `/api/v1/treasury/ledger?companyId=${companyA}`, { token: owner });
    expect(ledger.json.items.filter((t: any) => t.kind === 'client_payment')).toHaveLength(1);
    const bal = await h.call('GET', '/api/v1/treasury/balances', { token: owner });
    expect(bal.json.balanced).toBe(true);
    expect(bal.json.items.find((x: any) => x.company_id === companyA).balance_minor).toBe(1_840_000_00);
    expect(bal.json.items.find((x: any) => x.kind === 'psp_clearing').balance_minor).toBe(-1_840_000_00);
    const tx = ledger.json.items[0].id;
    expect((await h.call('GET', `/api/v1/treasury/payouts/eligibility?transactionId=${tx}`, { token: owner })).json).toEqual({ eligible: false, reason: 'shares_not_set' });
    const dupInv = await h.call('POST', '/api/v1/treasury/invoices', { token: owner, body: { companyId: companyA, initiativeId: initiativeA, amountMinor: 1_840_000_00, description: 'Оплата заказа', idempotencyKey: 'inv-1' } });
    expect(dupInv.status).toBe(200);
  });
});

describe('decision card lifecycle', () => {
  let agentToken: string;
  let agentId: string;

  it('switch unlock goes through a card (default deny)', async () => {
    agentId = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: companyA, roleKey: 'commercial_director', displayName: 'Коммерческий директор' } })).json.id;
    agentToken = (await h.call('POST', `/api/v1/agents/${agentId}/token`, { token: owner })).json.token;
    const blocked = await h.call('POST', '/api/v1/actions', { token: agentToken, body: { class: 'spend', amountMinor: 100, portfolio: 'commercial' } });
    expect(blocked.status).toBe(403);
    expect(blocked.json.error.details.reasons).toContain('switch_finance');
    const card = (await h.call('PUT', '/api/v1/switches/finance', { token: owner, body: { blocking: false } })).json.card;
    const d = await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: owner, body: { decision: 'approve', paramsHash: card.params_hash } });
    expect(d.json.effect).toEqual({ key: 'finance', blocking: false });
  });

  it('OPA → 2-tap 60 s → TOTP > 500 000 ₽ → approve → executed → audit chain intact', async () => {
    const act = await h.call('POST', '/api/v1/actions', { token: agentToken, body: { class: 'spend', amountMinor: 600_000_00, portfolio: 'commercial', initiativeId: initiativeA } });
    expect(act.status).toBe(202);
    const card = act.json.card;
    expect(card).toMatchObject({ status: 'PENDING', requires_totp: true, amount_minor: 600_000_00 });
    // second tap without first tap
    expect((await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: mini, body: { decision: 'approve', paramsHash: card.params_hash, totp: h.totpNow() } })).json.error.code).toBe('card.first_tap_required');
    // first tap, then the window passes
    const first = await h.call('POST', `/api/v1/cards/${card.id}/confirm`, { token: mini });
    expect(new Date(first.json.secondTapDeadline).getTime() - new Date(first.json.card.first_tap_at).getTime()).toBe(60_000);
    h.shift(61_000);
    expect((await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: mini, body: { decision: 'approve', paramsHash: card.params_hash, totp: h.totpNow() } })).json.error.code).toBe('card.window_passed');
    // again: first tap; second tap without TOTP → refused
    await h.call('POST', `/api/v1/cards/${card.id}/confirm`, { token: mini });
    const noTotp = await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: mini, body: { decision: 'approve', paramsHash: card.params_hash } });
    expect(noTotp.status).toBe(403);
    expect(noTotp.json.error).toMatchObject({ code: 'card.totp_required', message: 'Сумма выше порога — нужен одноразовый код (2FA)' });
    const wrongTotp = await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: mini, body: { decision: 'approve', paramsHash: card.params_hash, totp: '000000' } });
    expect(wrongTotp.json.error.code).toBe('card.totp_required');
    // substituted params hash → refused
    expect((await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: mini, body: { decision: 'approve', paramsHash: 'f'.repeat(64), totp: h.totpNow() } })).json.error.code).toBe('card.params_changed');
    const ok = await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: mini, body: { decision: 'approve', paramsHash: card.params_hash, totp: h.totpNow() } });
    expect(ok.status).toBe(200);
    expect(ok.json.card).toMatchObject({ status: 'EXECUTED', decided_via: 'telegram_miniapp' });
    expect(ok.json.card.totp_verified_at).toBeTruthy();
    expect(ok.json.effect.transactionId).toBeTruthy();
    const bal = await h.call('GET', '/api/v1/treasury/balances', { token: owner });
    expect(bal.json.items.find((x: any) => x.company_id === companyA).balance_minor).toBe(1_240_000_00);
    expect(bal.json.balanced).toBe(true);
    // decided card is final
    expect((await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: owner, body: { decision: 'reject' } })).json.error.code).toBe('card.final');
    const v = await h.call('GET', '/api/v1/audit/verify', { token: owner });
    expect(v.json.ok).toBe(true);
    expect(v.json.count).toBeGreaterThan(10);
  });

  it('«Всегда разрешать»: 90 days + 7-day reminder, revocation', async () => {
    const act = await h.call('POST', '/api/v1/actions', { token: agentToken, body: { class: 'spend', amountMinor: 40_000_00, portfolio: 'commercial' } });
    const card = act.json.card;
    await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: owner, body: { decision: 'approve', paramsHash: card.params_hash } });
    const rule = await h.call('POST', `/api/v1/cards/${card.id}/always-allow`, { token: owner, body: { maxAmountMinor: 50_000_00 } });
    expect(rule.status).toBe(201);
    const days = (a: string, b: string) => (new Date(a).getTime() - new Date(b).getTime()) / 86_400_000;
    expect(days(rule.json.expires_at, rule.json.created_at)).toBe(90);
    expect(days(rule.json.expires_at, rule.json.remind_at)).toBe(7);
    expect(rule.json.action_type).toBe('spend');
    const rev = await h.call('DELETE', `/api/v1/rules/${rule.json.id}`, { token: owner });
    expect(rev.json.revoked_at).toBeTruthy();
  });

  it('rejections: 3 in a row auto-demote to L1; raising level needs a card', async () => {
    const lv = await h.call('POST', '/api/v1/autonomy/level', { token: owner, body: { companyId: companyA, actionClass: 'sales.outbound', level: 'L2' } });
    expect(lv.status).toBe(202);
    await h.call('POST', `/api/v1/cards/${lv.json.card.id}/decide`, { token: owner, body: { decision: 'approve', paramsHash: lv.json.card.params_hash } });
    const asg = (await h.call('GET', `/api/v1/autonomy?companyId=${companyA}`, { token: owner })).json;
    expect(asg.items.find((x: any) => x.action_class === 'sales.outbound').level).toBe('L2');
    expect(asg.l3Display).toBe('available_by_rule');
    let last: any;
    for (let i = 0; i < 3; i++) {
      const c = (await h.call('POST', '/api/v1/actions', { token: agentToken, body: { class: 'sales.outbound', external: false } })).json.card;
      last = await h.call('POST', `/api/v1/cards/${c.id}/decide`, { token: owner, body: { decision: 'reject' } });
    }
    expect(last.json.autonomyEvents).toEqual([{ type: 'auto_demoted', from: 'L2', to: 'L1', rejections: 3, notify: 'telegram' }]);
    expect((await h.call('GET', `/api/v1/autonomy?companyId=${companyA}`, { token: owner })).json.items.find((x: any) => x.action_class === 'sales.outbound').level).toBe('L1');
  });
});

describe('i18n', () => {
  it('agent draft → owner approval → audit → CSV/XLIFF round-trip', async () => {
    await h.call('PUT', '/api/v1/i18n/entries/ru/nav.monitor', { token: owner, body: { message: 'Монитор' } });
    await h.call('POST', '/api/v1/i18n/entries/ru/nav.monitor/approve', { token: owner });
    const agentId = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: companyA, roleKey: 'translator', displayName: 'Переводчик' } })).json.id;
    const at = (await h.call('POST', `/api/v1/agents/${agentId}/token`, { token: owner })).json.token;
    const draft = await h.call('PUT', '/api/v1/i18n/entries/en/nav.monitor', { token: at, body: { message: 'Monitor' } });
    expect(draft.json).toMatchObject({ status: 'draft', drafted_by: `agent:${agentId}` });
    expect((await h.call('POST', '/api/v1/i18n/entries/en/nav.monitor/approve', { token: at })).status).toBe(403);
    expect((await h.call('GET', '/api/v1/i18n/dictionaries/en', { token: owner })).json).toEqual({});
    expect((await h.call('PUT', '/api/v1/i18n/entries/en/bad.key', { token: at, body: { message: '{count, plural, one {x}' } })).json.error.code).toBe('i18n.invalid_icu');
    await h.call('POST', '/api/v1/i18n/entries/en/nav.monitor/approve', { token: owner });
    expect((await h.call('GET', '/api/v1/i18n/dictionaries/en', { token: owner })).json).toEqual({ 'nav.monitor': 'Monitor' });
    const audit = await h.call('GET', '/api/v1/i18n/audit?locale=en&key=nav.monitor', { token: owner });
    expect(audit.json.items.map((x: any) => x.new_status)).toEqual(['draft', 'approved']);

    const csv = await h.call('GET', '/api/v1/i18n/export?format=csv&locales=ru,en', { token: owner });
    expect(csv.text).toBe('key,ru,en\nnav.monitor,Монитор,Monitor\n');
    expect((await h.call('POST', '/api/v1/i18n/import?format=csv', { token: owner, raw: csv.text })).json).toEqual({ drafted: 0 });
    const xliff = await h.call('GET', '/api/v1/i18n/export?format=xliff&locales=ru,en', { token: owner });
    expect(xliff.text).toContain('<target>Monitor</target>');
    const changed = xliff.text.replace('<target>Monitor</target>', '<target>Monitoring</target>');
    expect((await h.call('POST', '/api/v1/i18n/import?format=xliff', { token: at, raw: changed })).json).toEqual({ drafted: 1 });
    // approved text keeps showing until the new draft is approved
    expect((await h.call('GET', '/api/v1/i18n/dictionaries/en', { token: owner })).json).toEqual({ 'nav.monitor': 'Monitor' });
    await h.call('POST', '/api/v1/i18n/entries/en/nav.monitor/approve', { token: owner });
    expect((await h.call('GET', '/api/v1/i18n/dictionaries/en', { token: owner })).json).toEqual({ 'nav.monitor': 'Monitoring' });
    const json = await h.call('GET', '/api/v1/i18n/export?format=json&locales=en', { token: owner });
    expect(json.json).toEqual({ en: { 'nav.monitor': 'Monitoring' } });
  });

  it('portal default language and user preference', async () => {
    const l = await h.call('GET', '/api/v1/i18n/languages', { token: owner });
    expect(l.json.portalDefault).toBe('ru');
    const setEn = await h.call('PUT', '/api/v1/i18n/languages/en', { token: owner, body: { isDefault: true } });
    expect(setEn.json).toMatchObject({ locale: 'en', is_default: true });
    expect((await h.call('GET', '/api/v1/i18n/languages', { token: owner })).json.portalDefault).toBe('en');
    expect((await h.call('GET', '/api/v1/settings', { token: owner })).json.items.find((x: any) => x.key === 'i18n.default').value).toBe('en');
    await h.call('PUT', '/api/v1/i18n/languages/ru', { token: owner, body: { isDefault: true } });
    expect((await h.call('PUT', '/api/v1/i18n/me/language', { token: owner, body: { locale: 'de' } })).json.error.code).toBe('i18n.language_not_enabled');
  });
});

describe('runs via ExecutionPort', () => {
  it('submits a run and reads its status and events', async () => {
    const agentId = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: companyA, roleKey: 'cto', displayName: 'CTO' } })).json.id;
    const r = await h.call('POST', '/api/v1/runs', { token: owner, body: { agentId, initiativeId: initiativeA, prompt: 'Собрать модуль', idempotencyKey: 'run-1' } });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ status: 'finished', deduplicated: false });
    const again = await h.call('POST', '/api/v1/runs', { token: owner, body: { agentId, initiativeId: initiativeA, prompt: 'Собрать модуль', idempotencyKey: 'run-1' } });
    expect(again.json).toMatchObject({ runId: r.json.runId, deduplicated: true });
    const g = await h.call('GET', `/api/v1/runs/${r.json.runId}`, { token: owner });
    expect(g.json.events.map((e: any) => e.type)).toEqual(['RunQueued', 'RunStarted', 'Transcript', 'CostEvent', 'RunFinished']);
    expect((await h.call('GET', '/api/v1/runs/run_9999', { token: owner })).status).toBe(404);
    expect((await h.call('POST', '/api/v1/runs', { token: owner, body: { agentId, initiativeId: '00000000-0000-0000-0000-000000000000', prompt: 'x' } })).json.error.code).toBe('run.initiative_mismatch');
  });

  it('audit chain still verifies at the end', async () => {
    expect((await h.call('GET', '/api/v1/audit/verify', { token: owner })).json.ok).toBe(true);
  });
});
