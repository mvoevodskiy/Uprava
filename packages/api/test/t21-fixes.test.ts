/**
 * Regression suite for the 8 findings from multi-persona RBAC and governance testing:
 * P0-1 company_scope write/read isolation, P0-2 accountant payment through OPA,
 * P1-3 initiatives scope isolation, P1-4 localized auth.suspended,
 * P2-5 director skill self-approve prohibition, P2-6 Russian dictionary parity and no anglicisms,
 * P2-8 informative 422 validation errors.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const ru = JSON.parse(readFileSync(new URL('../../core/locales/ru.json', import.meta.url), 'utf8'));
const en = JSON.parse(readFileSync(new URL('../../core/locales/en.json', import.meta.url), 'utf8'));
import { makeHarness, type Harness } from './harness';
import { MemoryMailer } from '../src/mailer';

let h: Harness;
let mail: MemoryMailer;
let owner: string;
let directorA: string;
let accountantA: string;
let auditorA: string;
let companyA: string;
let companyB: string;
let agentA: string;
let agentB: string;
let initA: string;
let initB: string;
let skillDocB: string;
let skillVerB: string;

async function inviteAndJoin(email: string, role: string, password: string, companyScope?: string[]) {
  const r = await h.call('POST', '/api/v1/team/invitations', {
    token: owner,
    body: { email, role, fullName: 'Тест ' + email, ...(companyScope ? { companyIds: companyScope } : {}) },
  });
  expect(r.status).toBe(201);
  const letter = [...mail.sent].reverse().find((m) => m.to === email && m.text.includes('#/invite?token='));
  const token = decodeURIComponent(/#\/invite\?token=([A-Za-z0-9_\-%]+)/.exec(letter!.text)![1]!);
  const acc = await h.call('POST', '/api/v1/auth/invite/accept', { body: { token, password } });
  expect(acc.status).toBe(200);
  return { token: acc.json.token as string, personId: acc.json.personId as string };
}

beforeAll(async () => {
  mail = new MemoryMailer();
  h = await makeHarness({ mailer: mail, publicUrl: 'https://uprava.example.ru' });
  owner = await h.ownerWeb();

  companyA = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'land-co', name: 'Земля и Участки', monthlyBudgetMinor: 100_000_00 } })).json.id;
  companyB = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'digital-co', name: 'Цифровые Продукты', monthlyBudgetMinor: 100_000_00 } })).json.id;
  agentA = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: companyA, roleKey: 'ops', displayName: 'Агент Земли' } })).json.id;
  agentB = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: companyB, roleKey: 'cto', displayName: 'Агент Цифры' } })).json.id;
  initA = (await h.call('POST', '/api/v1/initiatives', { token: owner, body: { companyId: companyA, type: 'CLIENT_DELIVERY', title: 'Инициатива Земли' } })).json.id;
  initB = (await h.call('POST', '/api/v1/initiatives', { token: owner, body: { companyId: companyB, type: 'CLIENT_DELIVERY', title: 'Инициатива Цифры' } })).json.id;

  const skB = await h.call('POST', '/api/v1/skills', {
    token: owner,
    body: { companyId: companyB, role: 'cto', title: 'Навык Цифры', content: '# Цифровой навык' },
  });
  expect(skB.status).toBe(201);
  skillDocB = skB.json.document.id;
  skillVerB = skB.json.version.id;

  directorA = (await inviteAndJoin('dir-land@example.ru', 'director', 'dir-land-pass1', [companyA])).token;
  accountantA = (await inviteAndJoin('acc-land@example.ru', 'accountant', 'acc-land-pass1', [companyA])).token;
  auditorA = (await inviteAndJoin('aud-land@example.ru', 'auditor', 'aud-land-pass1', [companyA])).token;

  // Unblock switches for bank payment OPA card flow test
  for (const key of ['finance', 'payments', 'external_writes']) {
    await h.db.query(`INSERT INTO switches(key, is_blocking, changed_by) VALUES ($1, false, $2) ON CONFLICT (key) DO UPDATE SET is_blocking = false`, [key, h.ownerId]);
  }
}, 120_000);

describe('P0-1 & P1-3: director company_scope isolation on reads and writes', () => {
  it('filters GET /api/v1/initiatives by company_scope', async () => {
    const r = await h.call('GET', '/api/v1/initiatives', { token: directorA });
    expect(r.status).toBe(200);
    const ids = r.json.items.map((x: any) => x.id);
    expect(ids).toContain(initA);
    expect(ids).not.toContain(initB);
  });

  it('denies cross-company writes with 403 auth.company_scope_forbidden', async () => {
    const checks = [
      h.call('PATCH', `/api/v1/companies/${companyB}`, { token: directorA, body: { name: 'Захват' } }),
      h.call('POST', '/api/v1/initiatives', { token: directorA, body: { companyId: companyB, type: 'CLIENT_DELIVERY', title: 'Чужая' } }),
      h.call('PATCH', `/api/v1/initiatives/${initB}`, { token: directorA, body: { title: 'Переименовано чужим' } }),
      h.call('POST', '/api/v1/agents', { token: directorA, body: { companyId: companyB, roleKey: 'ops', displayName: 'Чужой' } }),
      h.call('PATCH', `/api/v1/agents/${agentB}`, { token: directorA, body: { status: 'paused' } }),
      h.call('PATCH', `/api/v1/agents/${agentB}/heartbeat`, { token: directorA, body: { heartbeatEnabled: true, heartbeatIntervalSeconds: 3600 } }),
      h.call('POST', `/api/v1/agents/${agentB}/heartbeat`, { token: directorA, body: {} }),
      h.call('POST', `/api/v1/agents/${agentB}/kill`, { token: directorA, body: { mode: 'pause' } }),
      h.call('POST', '/api/v1/skills', { token: directorA, body: { companyId: companyB, role: 'cto', title: 'Чужой навык', content: '# x' } }),
      h.call('POST', '/api/v1/skills', { token: directorA, body: { companyId: null, role: 'cto', title: 'Холдинговый', content: '# x' } }),
      h.call('POST', `/api/v1/skills/${skillDocB}/versions`, { token: directorA, body: { content: '# v2' } }),
      h.call('POST', `/api/v1/skills/versions/${skillVerB}/approve`, { token: directorA, body: {} }),
      h.call('POST', `/api/v1/agents/${agentB}/skill`, { token: directorA, body: { versionId: skillVerB } }),
      h.call('POST', '/api/v1/runs', { token: directorA, body: { agentId: agentB, initiativeId: initB, prompt: 'test' } }),
    ];
    const results = await Promise.all(checks);
    for (const res of results) {
      expect(res.status).toBe(403);
      expect(res.json.error.code).toBe('auth.company_scope_forbidden');
    }
  });

  it('still allows writes inside the director own company_scope', async () => {
    const r = await h.call('POST', '/api/v1/initiatives', { token: directorA, body: { companyId: companyA, type: 'CLIENT_DELIVERY', title: 'Своя инициатива' } });
    expect(r.status).toBe(201);
  });
});

describe('P0-2: accountant outgoing payment flows through OPA to owner card', () => {
  it('accountant creates payment and gets 202 decision card (not 403 observer_read_only)', async () => {
    const r = await h.call('POST', '/api/v1/bank/payments', {
      token: accountantA,
      body: {
        companyId: companyA,
        idempotencyKey: 'acc-pay-1',
        fromAccount: '40702810100000000001',
        amountMinor: 35_000_00,
        purpose: 'Оплата кадастровых работ',
        recipient: { name: 'ООО Кадастр', inn: '7707083893', bik: '044525974', account: '40702810900000000002' },
      },
    });
    expect(r.status).toBe(202);
    expect(r.json.decision).toBe('card');
    expect(r.json.card?.id).toBeTruthy();

    const ownerCards = await h.call('GET', '/api/v1/cards?status=PENDING', { token: owner });
    expect(ownerCards.json.items.some((c: any) => c.id === r.json.card.id)).toBe(true);
  });

  it('accountant cannot create payment for a company outside company_scope', async () => {
    const r = await h.call('POST', '/api/v1/bank/payments', {
      token: accountantA,
      body: {
        companyId: companyB,
        idempotencyKey: 'acc-pay-cross-1',
        fromAccount: '40702810100000000001',
        amountMinor: 10_000_00,
        purpose: 'Чужой платёж',
        recipient: { name: 'ООО Чужой', inn: '7707083893', bik: '044525974', account: '40702810900000000002' },
      },
    });
    expect(r.status).toBe(403);
    expect(r.json.error.code).toBe('auth.company_scope_forbidden');
  });

  it('auditor remains read-only on bank payments', async () => {
    const r = await h.call('POST', '/api/v1/bank/payments', {
      token: auditorA,
      body: {
        companyId: companyA,
        idempotencyKey: 'aud-pay-1',
        fromAccount: '40702810100000000001',
        amountMinor: 10_000_00,
        purpose: 'Запрещено',
        recipient: { name: 'ООО Тест', inn: '7707083893', bik: '044525974', account: '40702810900000000002' },
      },
    });
    expect(r.status).toBe(403);
    expect(r.json.error.code).toBe('auth.read_only');
  });
});

describe('P1-4: suspended user login returns localized Russian error', () => {
  it('returns translated message for auth.suspended', async () => {
    const joined = await inviteAndJoin('susp-user@example.ru', 'director', 'susp-pass-123', [companyA]);
    const susp = await h.call('PATCH', `/api/v1/team/members/${joined.personId}`, { token: owner, body: { status: 'suspended' } });
    expect(susp.status).toBe(200);

    const login = await h.call('POST', '/api/v1/auth/login', {
      body: { email: 'susp-user@example.ru', password: 'susp-pass-123' },
      headers: { 'accept-language': 'ru' },
    });
    expect(login.status).toBe(403);
    expect(login.json.error.code).toBe('auth.suspended');
    expect(login.json.error.message).toContain('приостановлена');
    expect(login.json.error.message).not.toContain('auth.suspended');
  });
});

describe('P2-5: director cannot self-approve own skill draft', () => {
  it('rejects self-approve by director with 403 and allows owner approval', async () => {
    const created = await h.call('POST', '/api/v1/skills', {
      token: directorA,
      body: { companyId: companyA, role: 'ops', title: 'Навык Земли', content: '# Проверка участка' },
    });
    expect(created.status).toBe(201);
    const verId = created.json.version.id;

    const selfApp = await h.call('POST', `/api/v1/skills/versions/${verId}/approve`, { token: directorA, body: {} });
    expect(selfApp.status).toBe(403);
    expect(selfApp.json.error.code).toBe('skill.self_approve_forbidden');

    const ownerApp = await h.call('POST', `/api/v1/skills/versions/${verId}/approve`, { token: owner, body: {} });
    expect(ownerApp.status).toBe(200);
    expect(ownerApp.json.version.status).toBe('accepted');
  });
});

describe('P2-6 & P2-8: dictionary parity, Russian UI clarity, and informative 422 errors', () => {
  it('keeps 100% RU/EN key parity and removes OPA/Heartbeat/TOTP anglicisms from RU', () => {
    const ruKeys = Object.keys(ru).sort();
    const enKeys = Object.keys(en).sort();
    expect(ruKeys).toEqual(enKeys);
    for (const [k, v] of Object.entries(ru as Record<string, string>)) {
      expect(v, `anglicism in ${k}`).not.toMatch(/\b(opa|heartbeat|totp)\b/i);
    }
  });

  it('returns clear 422 hints for payout eligibility and initiative type', async () => {
    const elig = await h.call('GET', '/api/v1/treasury/payouts/eligibility', { token: owner });
    expect(elig.status).toBe(422);
    expect(elig.json.error.message).toContain('transactionId');

    const badInit = await h.call('POST', '/api/v1/initiatives', {
      token: owner,
      body: { companyId: companyA, type: 'UNKNOWN_TYPE', title: 'Плохой тип' },
    });
    expect(badInit.status).toBe(422);
    expect(badInit.json.error.message).toContain('CLIENT_DELIVERY');
    expect(badInit.json.error.details.allowed).toContain('CLIENT_DELIVERY');
  });
});
