import { beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import * as D from '@uprava/db';
import { makeHarness, type Harness } from './harness';
import { MemoryMailer } from '../src/mailer';

const RUNNER_TOKEN = 'runner-test-bearer';
const tokenFrom = (text: string, route: string) => decodeURIComponent(new RegExp(`#/${route}\\?token=([A-Za-z0-9_\\-%]+)`).exec(text)![1]!);

let h: Harness; let mail: MemoryMailer; let owner: string;
const tokens: Record<string, string> = {};
let cid: string; let other: string; let ceo: string; let designer: string; let dev: string; let execCeo: string;
const EXEC = 'exec-co-1';
const files: Record<string, string> = { 'design/mockup.md': '# Макет\nГлавный экран', 'docs/plan.md': 'План продаж' };

const runnerFetch = (async (url: string | URL) => {
  const u = new URL(String(url));
  if (/^\/api\/companies\/[^/]+\/workspace\/tree$/.test(u.pathname)) {
    return new Response(JSON.stringify({ items: Object.entries(files).map(([path, c]) => ({ path, size: Buffer.byteLength(c), mtime: '2026-12-19T10:00:00.000Z' })), truncated: false }), { status: 200 });
  }
  const m = u.pathname.match(/^\/api\/companies\/([^/]+)\/workspace\/file$/);
  if (m) {
    const p = u.searchParams.get('path') ?? '';
    if (p.includes('..')) return new Response(JSON.stringify({ error: 'traversal' }), { status: 400 });
    if (!files[p]) return new Response(JSON.stringify({ error: 'file not found' }), { status: 404 });
    return new Response(JSON.stringify({ path: p, content: files[p], size: Buffer.byteLength(files[p]!), mtime: '2026-12-19T10:00:00.000Z' }), { status: 200 });
  }
  return new Response('{}', { status: 404 });
}) as typeof fetch;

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
  h = await makeHarness({ mailer: mail, publicUrl: 'https://uprava.example.ru', llm: { runnerToken: RUNNER_TOKEN }, runner: { baseUrl: 'http://runner.test', token: 'x', fetch: runnerFetch } });
  owner = await h.ownerWeb();
  await h.db.query(`UPDATE people SET email = 'owner@example.ru' WHERE id = $1`, [h.ownerId]);
  cid = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'proc', name: 'Процедуры', monthlyBudgetMinor: 100_000_00 } })).json.id;
  other = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'other', name: 'Другая', monthlyBudgetMinor: 100_000_00 } })).json.id;
  await h.db.query('UPDATE companies SET exec_company_id = $2 WHERE id = $1', [cid, EXEC]);
  tokens.director = await join('dir@example.ru', 'director', [cid]);
  tokens.directorOther = await join('dir2@example.ru', 'director', [other]);
  tokens.accountant = await join('acc@example.ru', 'accountant');
  tokens.auditor = await join('aud@example.ru', 'auditor');
  ceo = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: cid, roleKey: 'ceo', displayName: 'Директор' } })).json.id;
  dev = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: cid, roleKey: 'engineer', displayName: 'Разработчик' } })).json.id;
}, 60_000);

describe('migration 015 schema', () => {
  it('adds columns, tables and keeps company status consistent with archived_at', async () => {
    const db = new PGlite();
    const dir = new URL('../../../db/migrations/', import.meta.url);
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) await db.exec(readFileSync(new URL(f, dir), 'utf8'));
    await db.exec('SET search_path TO uprava, public');
    const cols = (await db.query<{ column_name: string; is_nullable: string }>(`SELECT column_name, is_nullable FROM information_schema.columns WHERE table_schema = 'uprava' AND table_name = 'cost_attributions'`)).rows;
    expect(cols.find((c) => c.column_name === 'initiative_id')?.is_nullable).toBe('YES');
    for (const c of ['agent_id', 'run_id', 'model', 'input_tokens', 'output_tokens']) expect(cols.some((x) => x.column_name === c)).toBe(true);
    const tables = (await db.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'uprava'`)).rows.map((t) => t.table_name);
    for (const t of ['company_chats', 'company_chat_messages', 'artifact_reviews', 'company_tasks', 'company_task_events']) expect(tables).toContain(t);
    await db.exec(`INSERT INTO holdings(id, name) VALUES ('00000000-0000-0000-0000-000000000001', 'H');
      INSERT INTO companies(id, holding_id, slug, name, role, monthly_budget_minor) VALUES ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-000000000001','a','A','operating',1000);`);
    const st = async () => (await db.query<{ status: string; archived_at: string | null }>(`SELECT status, archived_at FROM companies WHERE slug = 'a'`)).rows[0]!;
    await db.exec(`UPDATE companies SET archived_at = now() WHERE slug = 'a'`);
    expect((await st()).status).toBe('archived');
    await db.exec(`UPDATE companies SET archived_at = NULL WHERE slug = 'a'`);
    expect((await st()).status).toBe('active');
    await db.exec(`UPDATE companies SET status = 'archived' WHERE slug = 'a'`);
    expect((await st()).archived_at).not.toBeNull();
    await db.exec(`UPDATE companies SET status = 'paused' WHERE slug = 'a'`);
    expect((await st()).archived_at).toBeNull();
  });
});

describe('company & agent editing, hiring', () => {
  it('PATCH company edits goal, strategy, productUrl, budget and status', async () => {
    const r = await h.call('PATCH', `/api/v1/companies/${cid}`, { token: tokens.director, body: { goal: 'Первые платящие клиенты', strategy: 'B2B', productUrl: 'https://procedures.uprava-dev.mp.aaa0.ru', monthlyBudgetMinor: 50_000_00, status: 'active' } });
    expect(r.status).toBe(200);
    expect(r.json.goal).toBe('Первые платящие клиенты');
    expect(r.json.product_url).toBe('https://procedures.uprava-dev.mp.aaa0.ru');
    expect(Number(r.json.monthly_budget_minor)).toBe(50_000_00);
    const p = await h.call('PATCH', `/api/v1/companies/${cid}`, { token: owner, body: { status: 'paused' } });
    expect(p.json.status).toBe('paused');
    await h.call('PATCH', `/api/v1/companies/${cid}`, { token: owner, body: { status: 'active' } });
    const ar = await h.call('PATCH', `/api/v1/companies/${cid}`, { token: owner, body: { archived: true } });
    expect(ar.json.status).toBe('archived');
    const un = await h.call('PATCH', `/api/v1/companies/${cid}`, { token: owner, body: { archived: false } });
    expect(un.json.status).toBe('active');
    expect(un.json.archived_at).toBeNull();
    expect((await h.call('PATCH', `/api/v1/companies/${cid}`, { token: owner, body: { productUrl: 'ftp://x' } })).status).toBe(422);
  });

  it('director hires a designer via UI API with description, limit, initial skill; runner sync happens for linked company', async () => {
    const r = await h.call('POST', '/api/v1/agents', { token: tokens.director, body: {
      companyId: cid, roleKey: 'designer', displayName: 'Дизайнер', description: 'UX/UI и графика', monthlyLimitMinor: 10_000, initialSkillMarkdown: '# Дизайнер\nДелай понятный и тёплый интерфейс.',
    } });
    expect(r.status).toBe(201);
    designer = r.json.id;
    expect(r.json.description).toBe('UX/UI и графика');
    expect(Number(r.json.monthly_limit_minor)).toBe(10_000);
    expect(r.json.runnerSync.error).toBeNull();
    expect(r.json.exec_agent_id).toBeTruthy();
    expect(r.json.skill?.versionId).toBeTruthy();
    expect(r.json.skillError).toBeNull();
    const sk = await h.call('GET', `/api/v1/agents/${designer}/skill`, { token: owner });
    expect(sk.json.skill.content).toContain('тёплый');
    execCeo = (await D.getAgent(h.db, ceo)).exec_agent_id!;
  });

  it('PATCH agent edits displayName, roleKey, description, monthlyLimitMinor', async () => {
    const r = await h.call('PATCH', `/api/v1/agents/${dev}`, { token: tokens.director, body: { displayName: 'Ведущий разработчик', description: 'Фронтенд', monthlyLimitMinor: 5000 } });
    expect(r.status).toBe(200);
    expect(r.json.display_name).toBe('Ведущий разработчик');
    expect(r.json.description).toBe('Фронтенд');
    expect(Number(r.json.monthly_limit_minor)).toBe(5000);
    expect((await h.call('PATCH', `/api/v1/agents/${dev}`, { token: owner, body: { roleKey: 'Bad Role' } })).status).toBe(422);
  });
});

describe('chat with company employees', () => {
  it('director opens a chat and gets a reply; cost is attributed in RUB', async () => {
    const g = await h.call('GET', `/api/v1/companies/${cid}/agents/${ceo}/chat`, { token: tokens.director });
    expect(g.status).toBe(200);
    expect(g.json.agent.roleKey).toBe('ceo');
    expect(g.json.canWrite).toBe(true);
    const p = await h.call('POST', `/api/v1/companies/${cid}/agents/${ceo}/chat/messages`, { token: tokens.director, body: { body: 'Каково состояние продукта и планы?' } });
    expect(p.status).toBe(201);
    expect(p.json.status).toBe('completed');
    expect(p.json.reply.senderKind).toBe('agent');
    expect(p.json.reply.body).toContain('Каково состояние продукта');
    const started = h.exec.startedRuns?.at(-1) ?? null;
    if (started) expect(started.prompt).toContain('Первые платящие клиенты');
    const g2 = await h.call('GET', `/api/v1/companies/${cid}/agents/${ceo}/chat`, { token: tokens.auditor });
    expect(g2.json.messages.length).toBe(2);
    expect(g2.json.canWrite).toBe(false);
    const cost = await h.db.query<{ source_currency: string; agent_id: string; rub_minor: string }>(`SELECT source_currency, agent_id, rub_minor FROM cost_attributions WHERE run_id = $1`, [p.json.runId]);
    expect(cost[0]?.source_currency.trim()).toBe('RUB');
    expect(cost[0]?.agent_id).toBe(ceo);
    // 1000 in * 8.34 + 200 out * 25.01 per 1M = 0.013342 RUB -> 1 kopeck
    expect(Number(cost[0]?.rub_minor)).toBe(D.llmCostRubMinor(1000, 200));
  });

  it('agent of another company is 404; empty message is rejected', async () => {
    const foreign = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId: other, roleKey: 'ceo', displayName: 'Чужой' } })).json.id;
    expect((await h.call('GET', `/api/v1/companies/${cid}/agents/${foreign}/chat`, { token: owner })).status).toBe(404);
    expect((await h.call('POST', `/api/v1/companies/${cid}/agents/${ceo}/chat/messages`, { token: owner, body: { body: '  ' } })).status).toBe(422);
  });
});

describe('artifacts and reviews', () => {
  it('lists workspace files, returns content, records reviews and creates a revision task', async () => {
    const l = await h.call('GET', `/api/v1/companies/${cid}/artifacts`, { token: tokens.auditor });
    expect(l.status).toBe(200);
    expect(l.json.available).toBe(true);
    expect(l.json.items.map((x: any) => x.path)).toEqual(['design/mockup.md', 'docs/plan.md']);
    const c = await h.call('GET', `/api/v1/companies/${cid}/artifacts/content?path=${encodeURIComponent('docs/plan.md')}`, { token: owner });
    expect(c.json.content).toBe('План продаж');
    expect((await h.call('GET', `/api/v1/companies/${cid}/artifacts/content?path=../etc/passwd`, { token: owner })).status).toBe(400);

    const cm = await h.call('POST', `/api/v1/companies/${cid}/artifacts/review`, { token: owner, body: { path: 'docs/plan.md', verdict: 'comment', comment: 'Добавить экономику каналов' } });
    expect(cm.status).toBe(201);
    expect(cm.json.task).toBeNull();
    const rv = await h.call('POST', `/api/v1/companies/${cid}/artifacts/review`, { token: tokens.director, body: { path: 'design/mockup.md', verdict: 'revision_requested', comment: 'Непонятно, что делает продукт', assignedAgentId: designer } });
    expect(rv.status).toBe(201);
    expect(rv.json.task.assignedAgentId).toBe(designer);
    expect(rv.json.task.status).toBe('changes_requested');
    expect(rv.json.task.stage).toBe('design');
    expect(rv.json.review.linkedTaskId).toBe(rv.json.task.id);
    expect(rv.json.run?.runId).toBeTruthy();

    const l2 = await h.call('GET', `/api/v1/companies/${cid}/artifacts`, { token: owner });
    expect(l2.json.items.find((x: any) => x.path === 'design/mockup.md').latestReview.verdict).toBe('revision_requested');
    const c2 = await h.call('GET', `/api/v1/companies/${cid}/artifacts/content?path=design/mockup.md`, { token: owner });
    expect(c2.json.reviews.length).toBe(1);
    expect((await h.call('POST', `/api/v1/companies/${cid}/artifacts/review`, { token: owner, body: { path: 'docs/plan.md', verdict: 'nope', comment: 'x' } })).status).toBe(422);
  });
});

describe('internal tasks and handoff loop guard', () => {
  let taskId: string;
  const bearer = { authorization: `Bearer ${RUNNER_TOKEN}` };

  it('runner internal endpoints require the runner bearer', async () => {
    expect((await h.call('GET', `/api/v1/internal/companies/${(await D.getCompany(h.db, cid)).exec_company_id}/team`)).status).toBe(401);
    expect((await h.call('GET', `/api/v1/internal/companies/${(await D.getCompany(h.db, cid)).exec_company_id}/team`, { headers: { authorization: 'Bearer wrong' } })).status).toBe(401);
    const EXECNOW = (await D.getCompany(h.db, cid)).exec_company_id!;
    const t = await h.call('GET', `/api/v1/internal/companies/${EXECNOW}/team`, { headers: bearer });
    expect(t.status).toBe(200);
    expect(t.json.items.length).toBeGreaterThanOrEqual(3);
  });

  it('designer creates a task, hands it off; handoffs stop at 12', async () => {
    const execDesigner = (await D.getAgent(h.db, designer)).exec_agent_id!;
    const cr = await h.call('POST', `/api/v1/internal/companies/${(await D.getCompany(h.db, cid)).exec_company_id}/tasks`, { headers: bearer, body: { title: 'Внедрить новый дизайн', stage: 'development', actorExecAgentId: execDesigner, artifactPaths: ['design/mockup.md'] } });
    expect(cr.status).toBe(201);
    taskId = cr.json.task.id;
    expect(cr.json.task.createdById).toBe(designer);
    let count = 0;
    for (let i = 0; i < 12; i++) {
      const to = i % 2 === 0 ? dev : designer;
      const r = await h.call('POST', `/api/v1/internal/companies/${(await D.getCompany(h.db, cid)).exec_company_id}/tasks/${taskId}/handoff`, { headers: bearer, body: { toAgentId: to, stage: i % 2 === 0 ? 'development' : 'internal_qa', note: `передача ${i + 1}`, actorExecAgentId: execDesigner, wake: false } });
      expect(r.status).toBe(200);
      count = r.json.task.handoffCount;
    }
    expect(count).toBe(12);
    const ninth = await h.call('POST', `/api/v1/internal/companies/${(await D.getCompany(h.db, cid)).exec_company_id}/tasks/${taskId}/handoff`, { headers: bearer, body: { toAgentId: dev, actorExecAgentId: execDesigner, wake: false } });
    expect(ninth.status).toBe(409);
    expect(ninth.json.error.code).toBe('task.handoff_limit');
    const ev = await h.call('GET', `/api/v1/companies/${cid}/tasks/${taskId}/events`, { token: tokens.auditor });
    expect(ev.status).toBe(200);
    expect(ev.json.items.filter((e: any) => e.eventType === 'handoff').length).toBe(12);
  });

  it('handoff wakes the target agent asynchronously', async () => {
    const cr = await h.call('POST', `/api/v1/companies/${cid}/tasks`, { token: owner, body: { title: 'Проверка пробуждения', assignedAgentId: designer } });
    expect(cr.status).toBe(201);
    const before = (await h.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'run.start' AND payload->>'trigger' = 'task_handoff'`))[0]!.n;
    const r = await h.call('POST', `/api/v1/internal/companies/${(await D.getCompany(h.db, cid)).exec_company_id}/tasks/${cr.json.task.id}/handoff`, { headers: bearer, body: { toAgentId: 'engineer', note: 'реализуй' } });
    expect(r.status).toBe(200);
    expect(r.json.task.assignedAgentId).toBe(dev);
    await new Promise((res) => setTimeout(res, 200));
    const after = (await h.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'run.start' AND payload->>'trigger' = 'task_handoff'`))[0]!.n;
    expect(after).toBe(before + 1);
  });

  it('only the director (ceo) submits a release candidate', async () => {
    const execDev = (await D.getAgent(h.db, dev)).exec_agent_id!;
    execCeo = (await D.getAgent(h.db, ceo)).exec_agent_id!;
    const bad = await h.call('POST', `/api/v1/internal/companies/${(await D.getCompany(h.db, cid)).exec_company_id}/tasks/${taskId}/submit-release`, { headers: bearer, body: { actorExecAgentId: execDev } });
    expect(bad.status).toBe(403);
    const good = await h.call('POST', `/api/v1/internal/companies/${(await D.getCompany(h.db, cid)).exec_company_id}/tasks/${taskId}/submit-release`, { headers: bearer, body: { actorExecAgentId: execCeo, note: 'Внутреннее QA пройдено' } });
    expect(good.status).toBe(200);
    expect(good.json.task.stage).toBe('ready_for_acceptance');
  });

  it('user-facing task list, patch', async () => {
    const l = await h.call('GET', `/api/v1/companies/${cid}/tasks`, { token: tokens.accountant });
    expect(l.status).toBe(200);
    expect(l.json.items.length).toBeGreaterThanOrEqual(3);
    const p = await h.call('PATCH', `/api/v1/companies/${cid}/tasks/${taskId}`, { token: tokens.director, body: { stage: 'done', status: 'approved' } });
    expect(p.json.task.stage).toBe('done');
  });

  it('run cost callback is idempotent and stored in RUB', async () => {
    const run = await h.call('POST', '/api/v1/runs', { token: owner, body: { agentId: dev, initiativeId: (await h.call('POST', '/api/v1/initiatives', { token: owner, body: { companyId: cid, type: 'INTERNAL_CAPABILITY', title: 'Работа' } })).json.id, prompt: 'x' } });
    const runId = run.json.runId;
    const r1 = await h.call('POST', `/api/v1/internal/runs/${runId}/cost`, { headers: bearer, body: { inputTokens: 2_000_000, outputTokens: 1_000_000, model: 'm' } });
    expect(r1.status).toBe(201);
    expect(r1.json.rubMinor).toBe(Math.round((2 * 8.34 + 1 * 25.01) * 100));
    const r2 = await h.call('POST', `/api/v1/internal/runs/${runId}/cost`, { headers: bearer, body: { inputTokens: 5, outputTokens: 5 } });
    expect(r2.status).toBe(200);
    expect(r2.json.inserted).toBe(false);
    expect((await h.call('POST', `/api/v1/internal/runs/${runId}/cost`, { body: {} })).status).toBe(401);
    const bf = await h.call('POST', '/api/v1/treasury/llm-costs/backfill', { token: owner, body: {} });
    expect(bf.status).toBe(200);
    const bf2 = await h.call('POST', '/api/v1/treasury/llm-costs/backfill', { token: owner, body: {} });
    expect(bf2.json.inserted).toBe(0);
    const costs = await h.call('GET', `/api/v1/treasury/llm-costs?companyId=${cid}`, { token: tokens.accountant });
    expect(costs.status).toBe(200);
    expect(costs.json.total.rubMinor).toBeGreaterThan(0);
    expect(costs.json.byAgent.length).toBeGreaterThan(0);
    expect(costs.json.unattributedRuns).toBe(0);
  });
});

describe('4-role RBAC on management endpoints', () => {
  it('accountant and auditor are read-only; director is limited to its company scope', async () => {
    for (const role of ['accountant', 'auditor']) {
      expect((await h.call('POST', `/api/v1/companies/${cid}/agents/${ceo}/chat/messages`, { token: tokens[role], body: { body: 'привет' } })).status).toBe(403);
      expect((await h.call('POST', `/api/v1/companies/${cid}/artifacts/review`, { token: tokens[role], body: { path: 'docs/plan.md', verdict: 'approved' } })).status).toBe(403);
      expect((await h.call('POST', `/api/v1/companies/${cid}/tasks`, { token: tokens[role], body: { title: 'x' } })).status).toBe(403);
      expect((await h.call('POST', '/api/v1/treasury/llm-costs/backfill', { token: tokens[role], body: {} })).status).toBe(403);
      for (const path of [`/api/v1/companies/${cid}/tasks`, `/api/v1/companies/${cid}/artifacts`, `/api/v1/companies/${cid}/agents/${ceo}/chat`, '/api/v1/treasury/llm-costs']) {
        expect((await h.call('GET', path, { token: tokens[role] })).status).toBe(200);
      }
    }
    expect((await h.call('POST', '/api/v1/treasury/llm-costs/backfill', { token: tokens.director, body: {} })).status).toBe(403);
    expect((await h.call('POST', `/api/v1/companies/${cid}/tasks`, { token: tokens.director, body: { title: 'Задача директора' } })).status).toBe(201);
    expect((await h.call('GET', `/api/v1/companies/${cid}/tasks`, { token: tokens.directorOther })).status).toBe(404);
    expect((await h.call('POST', `/api/v1/companies/${cid}/tasks`, { token: tokens.directorOther, body: { title: 'чужая' } })).status).toBe(404);
    expect((await h.call('GET', `/api/v1/companies/${cid}/tasks`)).status).toBe(401);
  });
});

describe('db cost helpers', () => {
  it('insertCostAttribution works without initiatives and summarizes', async () => {
    const r = await D.insertCostAttribution(h.db, { companyId: other, runId: 'manual-1', inputTokens: 1_000_000, outputTokens: 0 });
    expect(r.inserted).toBe(true);
    expect(Number(r.row.rub_minor)).toBe(834);
    expect(r.row.initiative_id).toBeNull();
    const again = await D.insertCostAttribution(h.db, { companyId: other, runId: 'manual-1', inputTokens: 1, outputTokens: 1 });
    expect(again.inserted).toBe(false);
    const s = await D.getLlmCostsSummary(h.db, { companyIds: [other] });
    expect(s.total.rubMinor).toBe(834);
    expect(s.byCompany[0]?.companyId).toBe(other);
  });
});
