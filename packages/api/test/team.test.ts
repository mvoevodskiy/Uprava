import { beforeAll, describe, expect, it } from 'vitest';
import { totp } from '@uprava/core';
import { makeHarness, type Harness } from './harness';
import { MemoryMailer } from '../src/mailer';
import { base32 } from '../src/team-routes';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function fromBase32(s: string): Buffer {
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of s.replace(/=+$/, '')) { value = (value << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
const tokenFrom = (text: string, route: string) => decodeURIComponent(new RegExp(`#/${route}\\?token=([A-Za-z0-9_\\-%]+)`).exec(text)![1]!);

let h: Harness; let mail: MemoryMailer; let owner: string;
const tokens: Record<string, string> = {};
let companyId: string;

async function invite(email: string, role: string, companyIds?: string[]) {
  const r = await h.call('POST', '/api/v1/team/invitations', { token: owner, body: { email, role, fullName: 'Тест ' + role, ...(companyIds ? { companyIds } : {}) } });
  expect(r.status).toBe(201);
  const letter = [...mail.sent].reverse().find((m) => m.to === email && m.text.includes('#/invite?token='));
  expect(letter).toBeTruthy();
  return { inv: r.json, token: tokenFrom(letter!.text, 'invite'), link: r.json.inviteUrl as string };
}
async function join(email: string, role: string, password: string, companyIds?: string[]) {
  const { token } = await invite(email, role, companyIds);
  const acc = await h.call('POST', '/api/v1/auth/invite/accept', { body: { token, password } });
  expect(acc.status).toBe(200);
  return acc.json.token as string;
}

beforeAll(async () => {
  mail = new MemoryMailer();
  h = await makeHarness({ mailer: mail, publicUrl: 'https://uprava.example.ru' });
  owner = await h.ownerWeb();
  await h.db.query(`UPDATE people SET email = 'owner@example.ru' WHERE id = $1`, [h.ownerId]);
  companyId = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'alpha', name: 'Альфа', monthlyBudgetMinor: 100_000_00 } })).json.id;
  tokens.director = await join('director@example.ru', 'director', 'director-pass-1');
  tokens.accountant = await join('accountant@example.ru', 'accountant', 'accountant-pass-1');
  tokens.auditor = await join('auditor@example.ru', 'auditor', 'auditor-pass-1');
}, 120_000);

describe('invitations and email login', () => {
  it('auth config is public and reports production-safe flags', async () => {
    const r = await h.call('GET', '/api/v1/auth/config');
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ devMode: false, emailLogin: true, passwordReset: true });
    expect((await h.call('GET', '/api/v1/dev/accounts')).status).toBe(404);
  });

  it('invite → token check → accept → login by email; token is single-use', async () => {
    const { inv, token } = await invite('newbie@example.ru', 'accountant');
    expect(inv).toMatchObject({ email: 'newbie@example.ru', role: 'accountant', state: 'pending', emailSent: true });
    expect(inv.inviteUrl).toBe('https://uprava.example.ru/#/invite?token=' + token);
    const check = await h.call('GET', '/api/v1/auth/invite/' + token);
    expect(check.status).toBe(200);
    expect(check.json).toMatchObject({ email: 'newbie@example.ru', role: 'accountant', holdingName: 'Вега' });
    expect((await h.call('POST', '/api/v1/auth/invite/accept', { body: { token, password: 'short' } })).json.error.code).toBe('auth.password_weak');
    const acc = await h.call('POST', '/api/v1/auth/invite/accept', { body: { token, password: 'newbie-pass-12', fullName: 'Новичок' } });
    expect(acc.status).toBe(200);
    expect(acc.json).toMatchObject({ channel: 'web', role: 'accountant' });
    const me = await h.call('GET', '/api/v1/auth/me', { token: acc.json.token });
    expect(me.json).toMatchObject({ role: 'accountant', email: 'newbie@example.ru', holdingName: 'Вега', displayName: 'Новичок', devMode: false });
    expect((await h.call('GET', '/api/v1/auth/invite/' + token)).status).toBe(404);
    expect((await h.call('POST', '/api/v1/auth/invite/accept', { body: { token, password: 'newbie-pass-12' } })).status).toBe(404);
    const login = await h.call('POST', '/api/v1/auth/login', { body: { email: 'NEWBIE@example.ru', password: 'newbie-pass-12' } });
    expect(login.status).toBe(200);
    expect((await h.call('POST', '/api/v1/auth/login', { body: { login: 'newbie@example.ru', password: 'wrong-password' } })).status).toBe(401);
    expect((await h.call('POST', '/api/v1/team/invitations', { token: owner, body: { email: 'newbie@example.ru', role: 'auditor' } })).status).toBe(409);
    const list = await h.call('GET', '/api/v1/team/invitations', { token: owner });
    expect(list.json.items.find((i: any) => i.email === 'newbie@example.ru').state).toBe('accepted');
  });

  it('revoked invitation cannot be used; invalid role / email are rejected', async () => {
    const { inv, token } = await invite('revoked@example.ru', 'auditor');
    expect((await h.call('DELETE', '/api/v1/team/invitations/' + inv.id, { token: owner })).json.state).toBe('revoked');
    expect((await h.call('GET', '/api/v1/auth/invite/' + token)).status).toBe(404);
    expect((await h.call('POST', '/api/v1/team/invitations', { token: owner, body: { email: 'bad', role: 'auditor' } })).status).toBe(422);
    expect((await h.call('POST', '/api/v1/team/invitations', { token: owner, body: { email: 'x@example.ru', role: 'king' } })).status).toBe(422);
  });

  it('owner signs in by email', async () => {
    const r = await h.call('POST', '/api/v1/auth/login', { body: { email: 'owner@example.ru', password: 'owner-pass-1' } });
    expect(r.status).toBe(200);
    expect((await h.call('GET', '/api/v1/auth/me', { token: r.json.token })).json).toMatchObject({ role: 'owner', kind: 'owner', holdingName: 'Вега' });
  });
});

describe('RBAC by role', () => {
  const get = (role: string, path: string) => h.call('GET', path, { token: tokens[role] ?? owner });
  const post = (role: string, path: string, body: unknown = {}) => h.call('POST', path, { token: tokens[role] ?? owner, body });

  it('team, invitations, mail and constitution writes are owner-only', async () => {
    for (const role of ['director', 'accountant', 'auditor']) {
      expect((await get(role, '/api/v1/team/members')).status).toBe(403);
      expect((await post(role, '/api/v1/team/invitations', { email: 'z@example.ru', role: 'auditor' })).status).toBe(403);
      expect((await get(role, '/api/v1/email/status')).status).toBe(403);
      expect((await post(role, '/api/v1/constitution/versions', { content: 'Новая конституция холдинга' })).status).toBe(403);
    }
    const members = await get('owner', '/api/v1/team/members');
    expect(members.status).toBe(200);
    expect(members.json.items.map((m: any) => m.role)).toEqual(expect.arrayContaining(['owner', 'director', 'accountant', 'auditor']));
  });

  it('director manages companies, initiatives and agents; accountant and auditor cannot', async () => {
    const c = await h.call('PATCH', '/api/v1/companies/' + companyId, { token: tokens.director, body: { name: 'Альфа (директор)' } });
    expect(c.status).toBe(200);
    const ini = await post('director', '/api/v1/initiatives', { companyId, type: 'INTERNAL_CAPABILITY', title: 'Инициатива директора' });
    expect(ini.status).toBe(201);
    expect((await h.call('PATCH', '/api/v1/initiatives/' + ini.json.id, { token: tokens.director, body: { status: 'paused' } })).json.status).toBe('paused');
    const ag = await post('director', '/api/v1/agents', { companyId, roleKey: 'commercial_director', displayName: 'Агент директора' });
    expect(ag.status).toBe(201);
    for (const role of ['accountant', 'auditor']) {
      expect((await h.call('PATCH', '/api/v1/companies/' + companyId, { token: tokens[role], body: { name: 'X' } })).status).toBe(403);
      expect((await post(role, '/api/v1/initiatives', { companyId, type: 'INTERNAL_CAPABILITY', title: 'X' })).status).toBe(403);
      expect((await post(role, '/api/v1/agents', { companyId, roleKey: 'x', displayName: 'X' })).status).toBe(403);
    }
    for (const role of ['director', 'accountant', 'auditor']) expect((await get(role, '/api/v1/companies')).json.items.length).toBeGreaterThan(0);
  });

  it('accountant and auditor read cash / bank / audit; director reads them too; auditor writes nothing', async () => {
    for (const role of ['director', 'accountant', 'auditor']) {
      expect((await get(role, '/api/v1/audit')).status).toBe(200);
      expect((await get(role, '/api/v1/bank/payments')).status).toBe(200);
      expect((await get(role, '/api/v1/treasury/balances')).status).toBe(200);
    }
    expect((await get('accountant', '/api/v1/treasury/ledger')).status).toBe(200);
    expect((await post('auditor', '/api/v1/bank/statement/sync')).status).toBe(403);
    expect((await post('director', '/api/v1/bank/statement/sync')).status).toBe(403);
    expect((await post('auditor', '/api/v1/treasury/invoices', { companyId, amountMinor: 100, description: 'x', idempotencyKey: 'k1' })).status).toBe(403);
  });

  it('nobody except the owner decides cards', async () => {
    const card = (await h.call('PUT', '/api/v1/switches/payments', { token: owner, body: { blocking: false } })).json.card;
    for (const role of ['director', 'accountant', 'auditor']) {
      expect((await post(role, `/api/v1/cards/${card.id}/decide`, { decision: 'approve', paramsHash: card.params_hash })).status).toBe(403);
    }
  });

  it('auditor scoped to companies sees only them; suspended member loses access; last owner is protected', async () => {
    const other = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'beta', name: 'Бета', monthlyBudgetMinor: 10_000_00 } })).json.id;
    const scoped = await join('scoped@example.ru', 'auditor', 'scoped-pass-11', [other]);
    expect((await h.call('GET', '/api/v1/companies', { token: scoped })).json.items.map((c: any) => c.id)).toEqual([other]);
    const members = (await h.call('GET', '/api/v1/team/members', { token: owner })).json.items;
    const m = members.find((x: any) => x.email === 'scoped@example.ru');
    expect((await h.call('PATCH', '/api/v1/team/members/' + m.id, { token: owner, body: { status: 'suspended' } })).json.status).toBe('suspended');
    expect((await h.call('GET', '/api/v1/auth/me', { token: scoped })).status).toBe(401);
    expect((await h.call('POST', '/api/v1/auth/login', { body: { email: 'scoped@example.ru', password: 'scoped-pass-11' } })).status).toBe(403);
    expect((await h.call('PATCH', '/api/v1/team/members/' + h.ownerId, { token: owner, body: { role: 'auditor' } })).json.error.code).toBe('team.last_owner');
    expect((await h.call('PATCH', '/api/v1/team/members/' + h.ownerId, { token: owner, body: { status: 'suspended' } })).status).toBe(409);
  });
});

describe('passwords, sessions and TOTP', () => {
  it('changes the password and keeps only the current session', async () => {
    const t = await join('pw@example.ru', 'auditor', 'first-password-1');
    const second = (await h.call('POST', '/api/v1/auth/login', { body: { email: 'pw@example.ru', password: 'first-password-1' } })).json.token;
    expect((await h.call('POST', '/api/v1/auth/password', { token: t, body: { currentPassword: 'bad-password', newPassword: 'second-password-2' } })).status).toBe(401);
    expect((await h.call('POST', '/api/v1/auth/password', { token: t, body: { currentPassword: 'first-password-1', newPassword: 'second-password-2' } })).json).toEqual({ changed: true });
    expect((await h.call('GET', '/api/v1/auth/me', { token: second })).status).toBe(401);
    expect((await h.call('GET', '/api/v1/auth/me', { token: t })).status).toBe(200);
    expect((await h.call('POST', '/api/v1/auth/login', { body: { email: 'pw@example.ru', password: 'second-password-2' } })).status).toBe(200);
    const sessions = await h.call('GET', '/api/v1/auth/sessions', { token: t });
    expect(sessions.json.items.filter((s: any) => s.current)).toHaveLength(1);
    expect(sessions.json.items.length).toBe(2);
    expect((await h.call('POST', '/api/v1/auth/sessions/revoke-others', { token: t })).json.revoked).toBe(1);
  });

  it('resets a forgotten password by emailed link; the link works once', async () => {
    await join('forgot@example.ru', 'director', 'forget-me-pass-1');
    const req = await h.call('POST', '/api/v1/auth/password-reset/request', { body: { email: 'forgot@example.ru' } });
    expect(req.json).toEqual({ requested: true });
    const letter = [...mail.sent].reverse().find((m) => m.to === 'forgot@example.ru' && m.text.includes('#/reset-password?token='))!;
    const token = tokenFrom(letter.text, 'reset-password');
    expect((await h.call('POST', '/api/v1/auth/password-reset/confirm', { body: { token, password: 'brand-new-pass-3' } })).json).toEqual({ changed: true });
    expect((await h.call('POST', '/api/v1/auth/password-reset/confirm', { body: { token, password: 'brand-new-pass-4' } })).status).toBe(404);
    expect((await h.call('POST', '/api/v1/auth/login', { body: { email: 'forgot@example.ru', password: 'forget-me-pass-1' } })).status).toBe(401);
    expect((await h.call('POST', '/api/v1/auth/login', { body: { email: 'forgot@example.ru', password: 'brand-new-pass-3' } })).status).toBe(200);
    const before = mail.sent.length;
    expect((await h.call('POST', '/api/v1/auth/password-reset/request', { body: { email: 'nobody@example.ru' } })).json).toEqual({ requested: true });
    const after = mail.sent.length;
    expect(after).toBe(before);
  });

  it('enrols TOTP in the cabinet and approves a card with the new code', async () => {
    expect((await h.call('GET', '/api/v1/auth/totp', { token: owner })).json.enabled).toBe(true); // bootstrap reference
    const setup = await h.call('POST', '/api/v1/auth/totp/setup', { token: owner });
    expect(setup.status).toBe(200);
    expect(setup.json.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
    expect(base32(fromBase32(setup.json.secret))).toBe(setup.json.secret);
    const secret = fromBase32(setup.json.secret);
    expect((await h.call('POST', '/api/v1/auth/totp/enable', { token: owner, body: { code: '000000' } })).json.error.code).toBe('auth.totp_invalid');
    expect((await h.call('POST', '/api/v1/auth/totp/enable', { token: owner, body: { code: totp(secret, new Date()) } })).json).toEqual({ enabled: true });
    expect((await h.call('GET', '/api/v1/auth/totp', { token: owner })).json).toMatchObject({ enabled: true, pending: false });
    const card = (await h.call('PUT', '/api/v1/switches/external_writes', { token: owner, body: { blocking: false } })).json.card;
    expect(card).toBeTruthy();
    const code = totp(secret, new Date());
    const bad = await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: owner, body: { decision: 'approve', paramsHash: card.params_hash, totp: code === '123456' ? '654321' : '123456' } });
    expect(bad.json.error.code).toBe('card.totp_required');
    const good = await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: owner, body: { decision: 'approve', paramsHash: card.params_hash, totp: totp(secret, new Date()) } });
    expect(good.status).toBe(200);
    expect(good.json.card.status).toBe('EXECUTED');
    const audit = (await h.call('GET', '/api/v1/audit?limit=50', { token: owner })).json.items;
    expect(audit.find((x: any) => x.action === 'card.approve' && x.object_id === card.id).payload.totpVerified).toBe('[redacted]'); // TOTP-named fields are masked in the audit log
  });
});

describe('mail status and constitution', () => {
  it('reports mail status without secrets and sends a test letter', async () => {
    const st = await h.call('GET', '/api/v1/email/status', { token: owner });
    expect(st.status).toBe(200);
    expect(st.json).toMatchObject({ configured: true, publicUrl: 'https://uprava.example.ru' });
    expect(JSON.stringify(st.json)).not.toMatch(/pass/i);
    const t = await h.call('POST', '/api/v1/email/test', { token: owner, body: {} });
    expect(t.json).toEqual({ sent: true, to: 'owner@example.ru' });
    expect(mail.sent.at(-1)!.to).toBe('owner@example.ru');
    const off = await makeHarness({ mailer: new MemoryMailer(false) });
    const o2 = await off.ownerWeb();
    expect((await off.call('GET', '/api/v1/email/status', { token: o2 })).json.configured).toBe(false);
    expect((await off.call('POST', '/api/v1/email/test', { token: o2, body: { to: 'a@example.ru' } })).status).toBe(503);
  });

  it('creates a constitution version, publishes it as a decision card and accepts it on approval', async () => {
    const v1 = await h.call('POST', '/api/v1/constitution/versions', { token: owner, body: { content: 'Конституция холдинга, версия один.' } });
    expect(v1.status).toBe(201);
    expect(v1.json.status).toBe('proposed');
    const pub = await h.call('POST', `/api/v1/constitution/versions/${v1.json.id}/publish`, { token: owner });
    expect(pub.status).toBe(202);
    expect((await h.call('POST', `/api/v1/constitution/versions/${v1.json.id}/publish`, { token: owner })).json).toMatchObject({ cardId: pub.json.cardId, reused: true });
    const card = (await h.call('GET', '/api/v1/cards/' + pub.json.cardId, { token: owner })).json;
    expect(card.card_type).toBe('constitution.change');
    const dec = await h.call('POST', `/api/v1/cards/${card.id}/decide`, { token: owner, body: { decision: 'approve', paramsHash: card.params_hash } });
    expect(dec.status).toBe(200);
    let versions = (await h.call('GET', '/api/v1/constitution/versions', { token: owner })).json.items;
    expect(versions.find((v: any) => v.id === v1.json.id)).toMatchObject({ status: 'accepted', approved_by_card_id: card.id });
    expect((await h.call('GET', '/api/v1/constitution', { token: owner })).json.current).toMatchObject({ id: v1.json.id, status: 'accepted' });

    const v2 = await h.call('POST', '/api/v1/constitution/versions', { token: owner, body: { content: 'Конституция холдинга, версия два.' } });
    expect(v2.json.version).toBe(v1.json.version + 1);
    expect((await h.call('GET', '/api/v1/constitution', { token: owner })).json.current.id).toBe(v1.json.id);
    const pub2 = await h.call('POST', `/api/v1/constitution/versions/${v2.json.id}/publish`, { token: owner });
    const card2 = (await h.call('GET', '/api/v1/cards/' + pub2.json.cardId, { token: owner })).json;
    expect((await h.call('POST', `/api/v1/cards/${card2.id}/decide`, { token: owner, body: { decision: 'approve', paramsHash: card2.params_hash } })).status).toBe(200);
    versions = (await h.call('GET', '/api/v1/constitution/versions', { token: owner })).json.items;
    expect(versions.find((v: any) => v.id === v2.json.id).status).toBe('accepted');
    expect((await h.call('GET', '/api/v1/constitution', { token: owner })).json.current.id).toBe(v2.json.id);
    expect((await h.call('POST', `/api/v1/constitution/versions/${v2.json.id}/publish`, { token: owner })).status).toBe(409);

    const v3 = await h.call('POST', '/api/v1/constitution/versions', { token: owner, body: { content: 'Конституция холдинга, версия три.' } });
    const pub3 = await h.call('POST', `/api/v1/constitution/versions/${v3.json.id}/publish`, { token: owner });
    const card3 = (await h.call('GET', '/api/v1/cards/' + pub3.json.cardId, { token: owner })).json;
    expect((await h.call('POST', `/api/v1/cards/${card3.id}/decide`, { token: owner, body: { decision: 'reject', paramsHash: card3.params_hash } })).status).toBe(200);
    versions = (await h.call('GET', '/api/v1/constitution/versions', { token: owner })).json.items;
    expect(versions.find((v: any) => v.id === v3.json.id).status).toBe('rejected');
    expect((await h.call('GET', '/api/v1/constitution', { token: owner })).json.current.id).toBe(v2.json.id);
  });
});

describe('archived companies and accountant forge reads (stage 3B)', () => {
  it('hides initiatives and agents of an archived company unless includeArchived=true', async () => {
    const co = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'archived-co', name: 'Архивная', monthlyBudgetMinor: 10_000_00 } })).json.id;
    const ini = await h.call('POST', '/api/v1/initiatives', { token: owner, body: { companyId: co, type: 'INTERNAL_CAPABILITY', title: 'Инициатива архивной компании' } });
    const ag = await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: co, roleKey: 'commercial_director', displayName: 'Агент архивной компании' } });
    expect(ini.status).toBe(201); expect(ag.status).toBe(201);
    expect((await h.call('PATCH', '/api/v1/companies/' + co, { token: owner, body: { archived: true } })).status).toBe(200);
    const ids = (r: any) => r.json.items.map((x: any) => x.id);
    expect(ids(await h.call('GET', '/api/v1/initiatives', { token: owner }))).not.toContain(ini.json.id);
    expect(ids(await h.call('GET', '/api/v1/agents', { token: owner }))).not.toContain(ag.json.id);
    expect(ids(await h.call('GET', '/api/v1/initiatives?includeArchived=true', { token: owner }))).toContain(ini.json.id);
    expect(ids(await h.call('GET', '/api/v1/agents?includeArchived=true', { token: owner }))).toContain(ag.json.id);
  });

  it('accountant gets 403 on forge reads', async () => {
    const repo = (await h.call('POST', '/api/v1/repos', { token: owner, body: { companyId, name: 'rbac-repo', sshUrl: 'git@gitflic.ru:mvoevodskiy/rbac.git' } })).json.id;
    for (const p of ['/api/v1/forges', `/api/v1/repos/${repo}/merge-requests`]) {
      const r = await h.call('GET', p, { token: tokens.accountant });
      expect(r.status).toBe(403);
      expect(r.json.error.code).toBe('auth.role_forbidden');
      expect((await h.call('GET', p, { token: owner })).status).not.toBe(403);
    }
  });
});
