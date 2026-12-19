import { beforeAll, describe, expect, it } from 'vitest';
import { makeHarness, type Harness } from './harness';
import { MemoryMailer } from '../src/mailer';

const tokenFrom = (text: string, route: string) => decodeURIComponent(new RegExp(`#/${route}\\?token=([A-Za-z0-9_\\-%]+)`).exec(text)![1]!);

let h: Harness; let mail: MemoryMailer; let owner: string;
const tokens: Record<string, string> = {};
const memberIds: Record<string, string> = {};
let cid: string; let other: string; let dev: string; let otherAgent: string;
let taskId: string; let taskRunId: string; let plainRunId: string; let otherRunId: string;

async function join(email: string, role: string, companyIds?: string[]) {
  const r = await h.call('POST', '/api/v1/team/invitations', { token: owner, body: { email, role, fullName: 'Тест ' + role, ...(companyIds ? { companyIds } : {}) } });
  expect(r.status).toBe(201);
  const letter = [...mail.sent].reverse().find((m) => m.to === email && m.text.includes('#/invite?token='));
  const acc = await h.call('POST', '/api/v1/auth/invite/accept', { body: { token: tokenFrom(letter!.text, 'invite'), password: `${role}-pass-123` } });
  expect(acc.status).toBe(200);
  return acc.json.token as string;
}

beforeAll(async () => {
  mail = new MemoryMailer();
  h = await makeHarness({ mailer: mail, publicUrl: 'https://uprava.example.ru' });
  owner = await h.ownerWeb();
  await h.db.query(`UPDATE people SET email = 'owner@example.ru' WHERE id = $1`, [h.ownerId]);
  cid = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'cards', name: 'Карточки', monthlyBudgetMinor: 100_000_00 } })).json.id;
  other = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'foreign', name: 'Чужая', monthlyBudgetMinor: 100_000_00 } })).json.id;
  tokens.directorScoped = await join('dir-cards@example.ru', 'director', [cid]);
  tokens.auditor = await join('aud-cards@example.ru', 'auditor');
  tokens.accountantScoped = await join('acc-cards@example.ru', 'accountant', [cid]);
  const members = (await h.call('GET', '/api/v1/team/members', { token: owner })).json.items as any[];
  for (const m of members) if (m.email) memberIds[m.email] = m.id;
  dev = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: cid, roleKey: 'engineer', displayName: 'Разработчик' } })).json.id;
  otherAgent = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: other, roleKey: 'engineer', displayName: 'Чужой разработчик' } })).json.id;
  const ini = (await h.call('POST', '/api/v1/initiatives', { token: owner, body: { companyId: cid, type: 'INTERNAL_CAPABILITY', title: 'Работа' } })).json.id;
  const iniOther = (await h.call('POST', '/api/v1/initiatives', { token: owner, body: { companyId: other, type: 'INTERNAL_CAPABILITY', title: 'Чужая работа' } })).json.id;
  taskId = (await h.call('POST', `/api/v1/companies/${cid}/tasks`, { token: owner, body: { title: 'Карточка задачи', assignedAgentId: dev, artifactPaths: ['docs/plan.md'] } })).json.task.id;
  taskRunId = (await h.call('POST', '/api/v1/runs', { token: owner, body: { agentId: dev, initiativeId: ini, prompt: `Внутренняя задача ${taskId}: реализуй` } })).json.runId;
  plainRunId = (await h.call('POST', '/api/v1/runs', { token: owner, body: { agentId: dev, initiativeId: ini, prompt: 'Обычный прогон без задачи' } })).json.runId;
  otherRunId = (await h.call('POST', '/api/v1/runs', { token: owner, body: { agentId: otherAgent, initiativeId: iniOther, prompt: 'Прогон чужой компании' } })).json.runId;
}, 90_000);

describe('task card API', () => {
  it('returns task, events, linked runs and audit events', async () => {
    const r = await h.call('GET', `/api/v1/companies/${cid}/tasks/${taskId}`, { token: owner });
    expect(r.status).toBe(200);
    expect(r.json.task).toMatchObject({ id: taskId, title: 'Карточка задачи', assignedAgentId: dev });
    expect(Array.isArray(r.json.events)).toBe(true);
    expect(r.json.events.length).toBeGreaterThan(0);
    expect(Array.isArray(r.json.runs)).toBe(true);
    expect(r.json.runs.map((x: any) => x.runId)).toContain(taskRunId);
    expect(r.json.runs.map((x: any) => x.runId)).not.toContain(plainRunId);
    const linked = r.json.runs.find((x: any) => x.runId === taskRunId);
    expect(linked.agentName).toBe('Разработчик');
    expect(Array.isArray(r.json.auditEvents)).toBe(true);
  });

  it('adds a comment visible in the task history', async () => {
    const c = await h.call('POST', `/api/v1/companies/${cid}/tasks/${taskId}/comments`, { token: tokens.directorScoped, body: { note: 'Уточнение от директора' } });
    expect(c.status).toBe(201);
    const r = await h.call('GET', `/api/v1/companies/${cid}/tasks/${taskId}`, { token: owner });
    const comment = r.json.events.find((e: any) => e.eventType === 'comment');
    expect(comment?.note).toBe('Уточнение от директора');
    expect(comment).toHaveProperty('runId');
  });

  it('rejects empty comments and read-only roles', async () => {
    expect((await h.call('POST', `/api/v1/companies/${cid}/tasks/${taskId}/comments`, { token: owner, body: { note: '   ' } })).status).toBe(422);
    expect((await h.call('POST', `/api/v1/companies/${cid}/tasks/${taskId}/comments`, { token: tokens.auditor, body: { note: 'нельзя' } })).status).toBe(403);
    expect((await h.call('GET', `/api/v1/companies/${cid}/tasks/${taskId}`)).status).toBe(401);
  });
});

describe('runs list filters and run card', () => {
  const ids = (r: any) => (r.json.items as any[]).map((x) => x.runId);

  it('filters by agent, company, task and text', async () => {
    const all = await h.call('GET', '/api/v1/runs', { token: owner });
    expect(all.status).toBe(200);
    expect(ids(all)).toEqual(expect.arrayContaining([taskRunId, plainRunId, otherRunId]));
    const byAgent = await h.call('GET', `/api/v1/runs?agentId=${otherAgent}`, { token: owner });
    expect(ids(byAgent)).toEqual([otherRunId]);
    const byCompany = await h.call('GET', `/api/v1/runs?companyId=${cid}`, { token: owner });
    expect(ids(byCompany)).toEqual(expect.arrayContaining([taskRunId, plainRunId]));
    expect(ids(byCompany)).not.toContain(otherRunId);
    const byTask = await h.call('GET', `/api/v1/runs?taskId=${taskId}`, { token: owner });
    expect(ids(byTask)).toEqual([taskRunId]);
    const byText = await h.call('GET', `/api/v1/runs?q=${encodeURIComponent('без задачи')}`, { token: owner });
    expect(ids(byText)).toEqual([plainRunId]);
    const combined = await h.call('GET', `/api/v1/runs?companyId=${cid}&agentId=${dev}&taskId=${taskId}`, { token: owner });
    expect(ids(combined)).toEqual([taskRunId]);
  });

  it('filters by status, date range and limit, and enriches list items', async () => {
    const one = await h.call('GET', `/api/v1/runs?limit=1`, { token: owner });
    expect(one.json.items.length).toBe(1);
    const item = (await h.call('GET', `/api/v1/runs?agentId=${dev}`, { token: owner })).json.items[0];
    expect(item).toMatchObject({ companyId: cid, companyName: 'Карточки', agentName: 'Разработчик' });
    for (const k of ['status', 'startedAt', 'durationMs', 'model', 'costMinor', 'taskId']) expect(item).toHaveProperty(k);
    const st = await h.call('GET', `/api/v1/runs?status=${item.status}`, { token: owner });
    expect(st.json.items.every((x: any) => x.status === item.status)).toBe(true);
    expect(ids(st).length).toBeGreaterThan(0);
    const none = await h.call('GET', '/api/v1/runs?status=no_such_status', { token: owner });
    expect(none.json.items).toEqual([]);
    const future = await h.call('GET', `/api/v1/runs?from=${encodeURIComponent(new Date(Date.now() + 3600_000).toISOString())}`, { token: owner });
    expect(future.json.items).toEqual([]);
    const past = await h.call('GET', `/api/v1/runs?to=${encodeURIComponent(new Date(Date.now() - 3600_000).toISOString())}`, { token: owner });
    expect(past.json.items).toEqual([]);
  });

  it('returns the enriched run card', async () => {
    const r = await h.call('GET', `/api/v1/runs/${taskRunId}`, { token: owner });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ agentId: dev, agentName: 'Разработчик', agentRole: 'engineer', companyId: cid, companyName: 'Карточки', taskId });
    for (const k of ['taskTitle', 'taskStage', 'taskStatus', 'model', 'costMinor', 'costUsdMicros', 'startedAt', 'finishedAt', 'durationMs', 'steps', 'logs', 'usage']) expect(r.json).toHaveProperty(k);
    expect(Array.isArray(r.json.steps)).toBe(true);
    expect(Array.isArray(r.json.logs)).toBe(true);
    expect((await h.call('GET', '/api/v1/runs/run-missing', { token: owner })).status).toBe(404);
  });

  it('scoped director sees only runs of own companies', async () => {
    const r = await h.call('GET', '/api/v1/runs', { token: tokens.directorScoped });
    expect(r.status).toBe(200);
    expect(ids(r)).not.toContain(otherRunId);
    expect(ids(r)).toContain(taskRunId);
    expect([403, 404]).toContain((await h.call('GET', `/api/v1/runs?companyId=${other}`, { token: tokens.directorScoped })).status);
    expect([403, 404]).toContain((await h.call('GET', `/api/v1/runs/${otherRunId}`, { token: tokens.directorScoped })).status);
  });
});

describe('team member card', () => {
  it('returns member details with sessions and recent actions (owner only)', async () => {
    const id = memberIds['dir-cards@example.ru']!;
    const r = await h.call('GET', `/api/v1/team/members/${id}`, { token: owner });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ id, role: 'director', companyScope: [cid] });
    expect(typeof r.json.activeSessions).toBe('number');
    expect(r.json.activeSessions).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(r.json.recentAudit)).toBe(true);
    expect((await h.call('GET', `/api/v1/team/members/${id}`, { token: tokens.directorScoped })).status).toBe(403);
    expect((await h.call('GET', '/api/v1/team/members/00000000-0000-4000-8000-000000000000', { token: owner })).status).toBe(404);
  });

  it('updates company scope and validates company ids', async () => {
    const id = memberIds['aud-cards@example.ru']!;
    const set = await h.call('PATCH', `/api/v1/team/members/${id}`, { token: owner, body: { companyScope: [other] } });
    expect(set.status).toBe(200);
    expect(set.json.companyScope).toEqual([other]);
    const bad = await h.call('PATCH', `/api/v1/team/members/${id}`, { token: owner, body: { companyScope: ['00000000-0000-4000-8000-000000000001'] } });
    expect(bad.status).toBe(422);
    const clear = await h.call('PATCH', `/api/v1/team/members/${id}`, { token: owner, body: { companyScope: null } });
    expect(clear.status).toBe(200);
    expect(clear.json.companyScope ?? null).toBeNull();
    expect((await h.call('PATCH', `/api/v1/team/members/${id}`, { token: tokens.directorScoped, body: { companyScope: [cid] } })).status).toBe(403);
  });

  it('heartbeat settings accept a schedule time zone', async () => {
    const p = await h.call('PATCH', `/api/v1/agents/${dev}/heartbeat`, { token: owner, body: { heartbeatEnabled: true, heartbeatIntervalSeconds: 3600, heartbeatTimezone: 'Asia/Vladivostok' } });
    expect(p.status).toBe(200);
    const g = await h.call('GET', `/api/v1/agents/${dev}/heartbeat`, { token: owner });
    expect(g.json.heartbeatTimezone).toBe('Asia/Vladivostok');
  });
});

describe('company_scope gaps closed', () => {
  it('scoped director cannot read settings history of a foreign company', async () => {
    expect((await h.call('GET', `/api/v1/settings/history?companyId=${other}`, { token: tokens.directorScoped })).status).toBe(404);
    const own = await h.call('GET', `/api/v1/settings/history?companyId=${cid}`, { token: tokens.directorScoped });
    expect(own.status).toBe(200);
    const all = await h.call('GET', '/api/v1/settings/history', { token: tokens.directorScoped });
    expect(all.status).toBe(200);
    expect((all.json.items as any[]).every((x) => !x.company_id || x.company_id === cid)).toBe(true);
  });

  it('scoped accountant cannot create an invoice for a foreign company', async () => {
    const ini = (await h.call('POST', '/api/v1/initiatives', { token: owner, body: { companyId: other, type: 'INTERNAL_CAPABILITY', title: 'Счёт' } })).json.id;
    const r = await h.call('POST', '/api/v1/treasury/invoices', { token: tokens.accountantScoped, body: { companyId: other, initiativeId: ini, amountMinor: 1000, description: 'чужой', idempotencyKey: 'scope-foreign-1' } });
    expect([403, 404]).toContain(r.status);
  });

  it('scoped accountant cannot refresh a foreign bank invoice', async () => {
    const r = await h.call('POST', '/api/v1/bank/invoices/00000000-0000-4000-8000-000000000002/refresh', { token: tokens.accountantScoped, body: {} });
    expect([403, 404]).toContain(r.status);
  });
});
