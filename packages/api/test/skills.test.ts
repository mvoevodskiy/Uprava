import { beforeAll, describe, expect, it } from 'vitest';
import { makeHarness, type Harness } from './harness';
import { MemoryMailer } from '../src/mailer';

let h: Harness; let mail: MemoryMailer; let owner: string;
const tokens: Record<string, string> = {};
let companyId: string; let agentId: string; let initiativeId: string;
let documentId: string; let v1: any; let v2: any;

const V1 = '# CTO skill v1\n\nAnswer with a short plan: goal, steps, risks.';
const V2 = '# CTO skill v2\n\nAnswer as a table: task | result | acceptance criteria. Always list open questions.';

async function join(email: string, role: string, password: string) {
  const r = await h.call('POST', '/api/v1/team/invitations', { token: owner, body: { email, role, fullName: 'Тест ' + role } });
  expect(r.status).toBe(201);
  const letter = [...mail.sent].reverse().find((m) => m.to === email && m.text.includes('#/invite?token='));
  const token = decodeURIComponent(/#\/invite\?token=([A-Za-z0-9_\-%]+)/.exec(letter!.text)![1]!);
  const acc = await h.call('POST', '/api/v1/auth/invite/accept', { body: { token, password } });
  expect(acc.status).toBe(200);
  return acc.json.token as string;
}

async function auditFor(action: string, objectId: string) {
  return h.db.query<{ action: string; payload: Record<string, any> }>(
    'SELECT action, payload FROM audit_log WHERE action = $1 AND object_id = $2 ORDER BY id', [action, objectId]);
}

beforeAll(async () => {
  mail = new MemoryMailer();
  h = await makeHarness({ mailer: mail, publicUrl: 'https://uprava.example.ru' });
  owner = await h.ownerWeb();
  companyId = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'skills-co', name: 'Навыки', monthlyBudgetMinor: 100_000_00 } })).json.id;
  agentId = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId, roleKey: 'cto', displayName: 'CTO Навыков' } })).json.id;
  initiativeId = (await h.call('POST', '/api/v1/initiatives', { token: owner, body: { companyId, type: 'INTERNAL_CAPABILITY', title: 'Skills initiative' } })).json.id;
  tokens.director = await join('sk-director@example.ru', 'director', 'director-pass-1');
  tokens.accountant = await join('sk-accountant@example.ru', 'accountant', 'accountant-pass-1');
  tokens.auditor = await join('sk-auditor@example.ru', 'auditor', 'auditor-pass-1');
}, 120_000);

describe('compiled skills lifecycle', () => {
  it('agent has no active skill before deployment', async () => {
    const a = (await h.call('GET', '/api/v1/agents', { token: owner })).json.items.find((x: any) => x.id === agentId);
    expect(a.activeSkill).toBeNull();
  });

  it('creates a skill with compiled v1 (proposed)', async () => {
    const r = await h.call('POST', '/api/v1/skills', { token: owner, body: { companyId, role: 'cto', title: 'Навык CTO', content: V1 + '   \r\n' } });
    expect(r.status).toBe(201);
    documentId = r.json.document.id;
    v1 = r.json.version;
    expect(v1).toMatchObject({ version: 1, status: 'proposed', content: V1 + '\n' });
    expect(v1.contentHash).toMatch(/^[0-9a-f]{64}$/);
    const dup = await h.call('POST', '/api/v1/skills', { token: owner, body: { companyId, role: 'cto', title: 'Dup', content: 'x' } });
    expect(dup.status).toBe(409);
    const list = await h.call('GET', `/api/v1/skills?companyId=${companyId}`, { token: owner });
    expect(list.status).toBe(200);
    expect(list.json.items.map((d: any) => d.id)).toContain(documentId);
  });

  it('director creates v2 with changelog', async () => {
    const r = await h.call('POST', `/api/v1/skills/${documentId}/versions`, { token: tokens.director, body: { content: V2, changelog: 'Табличный формат ответа' } });
    expect(r.status).toBe(201);
    v2 = r.json.version;
    expect(v2).toMatchObject({ version: 2, status: 'proposed', changelog: 'Табличный формат ответа' });
  });

  it('deploying a draft version is rejected', async () => {
    const r = await h.call('POST', `/api/v1/agents/${agentId}/skill`, { token: owner, body: { versionId: v1.id } });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('skill.version_not_accepted');
  });

  it('owner approves own version (self-approval), director cannot self-approve v2, owner approves v2', async () => {
    const a = await h.call('POST', `/api/v1/skills/versions/${v1.id}/approve`, { token: owner, body: {} });
    expect(a.status).toBe(200);
    expect(a.json.version.status).toBe('accepted');
    const log = await auditFor('skill.version.approve', v1.id);
    expect(log).toHaveLength(1);
    expect(log[0]!.payload).toMatchObject({ selfApproved: true, version: 1 });
    const selfDeny = await h.call('POST', `/api/v1/skills/versions/${v2.id}/approve`, { token: tokens.director, body: {} });
    expect(selfDeny.status).toBe(403);
    expect(selfDeny.json.error.code).toBe('skill.self_approve_forbidden');
    const b = await h.call('POST', `/api/v1/skills/versions/${v2.id}/approve`, { token: owner, body: {} });
    expect(b.status).toBe(200);
    expect(b.json.version.status).toBe('accepted');
  });

  it('deploys v1 to the agent: skill.deploy to the runtime with the full text, activeSkill in agents list', async () => {
    const r = await h.call('POST', `/api/v1/agents/${agentId}/skill`, { token: owner, body: { versionId: v1.id } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ agentId, deployed: true, skill: { versionId: v1.id, documentId, title: 'Навык CTO', version: 1, roleKey: 'cto' } });
    const agent = await h.db.query<{ exec_agent_id: string }>('SELECT exec_agent_id FROM agents WHERE id = $1', [agentId]);
    expect(h.exec.skillTexts.get(agent[0]!.exec_agent_id)).toBe(V1 + '\n');
    const log = await auditFor('skill.deploy', agentId);
    expect(log).toHaveLength(1);
    expect(log[0]!.payload).toMatchObject({ versionId: v1.id, version: 1 });
    const a = (await h.call('GET', '/api/v1/agents', { token: owner })).json.items.find((x: any) => x.id === agentId);
    expect(a.activeSkill).toMatchObject({ versionId: v1.id, documentId, title: 'Навык CTO', version: 1, roleKey: 'cto', contentHash: v1.contentHash });
    expect(a.activeSkill.deployedAt).toBeTruthy();
    const s = await h.call('GET', `/api/v1/agents/${agentId}/skill`, { token: owner });
    expect(s.json.skill.content).toBe(V1 + '\n');
  });

  it('run uses the deployed compiled skill v1 and returns prompt, skill and outputText', async () => {
    const r = await h.call('POST', '/api/v1/runs', { token: owner, body: { agentId, initiativeId, prompt: 'Составь план релиза' } });
    expect(r.status).toBe(201);
    const started = h.exec.startedRuns.at(-1)!;
    expect(started.agent.documentVersionId).toBe(v1.id);
    expect(started.agent.documentContentHash).toBe(v1.contentHash);
    expect(started.compiledSkill).toBe(V1 + '\n');
    expect(started).toMatchObject({ skillTitle: 'Навык CTO', skillVersion: 1 });
    const log = await auditFor('run.start', r.json.runId);
    expect(log[0]!.payload).toMatchObject({ prompt: 'Составь план релиза', documentVersionId: v1.id, skillTitle: 'Навык CTO', skillVersion: 1 });
    const one = await h.call('GET', `/api/v1/runs/${r.json.runId}`, { token: owner });
    expect(one.status).toBe(200);
    expect(one.json).toMatchObject({ prompt: 'Составь план релиза', documentVersionId: v1.id, skillTitle: 'Навык CTO', skillVersion: 1, agentId });
    expect(one.json.outputText).toContain('Составь план релиза');
    const list = (await h.call('GET', '/api/v1/runs', { token: owner })).json.items.find((x: any) => x.runId === r.json.runId);
    expect(list).toMatchObject({ prompt: 'Составь план релиза', documentVersionId: v1.id, skillVersion: 1 });
    expect(list.outputText).toContain('mock run');
  });

  it('after deploying v2 the next run carries the new compiled text', async () => {
    expect((await h.call('POST', `/api/v1/agents/${agentId}/skill`, { token: tokens.director, body: { versionId: v2.id } })).status).toBe(200);
    const r = await h.call('POST', '/api/v1/runs', { token: owner, body: { agentId, initiativeId, prompt: 'Оцени риски' } });
    expect(r.status).toBe(201);
    const started = h.exec.startedRuns.at(-1)!;
    expect(started.compiledSkill).toBe(V2.trim() + '\n');
    expect(started.agent.documentVersionId).toBe(v2.id);
    const one = await h.call('GET', `/api/v1/runs/${r.json.runId}`, { token: owner });
    expect(one.json).toMatchObject({ documentVersionId: v2.id, skillVersion: 2, prompt: 'Оцени риски' });
  });

  it('heartbeat run records the compiled skill and heartbeat prompt', async () => {
    await h.call('PATCH', `/api/v1/agents/${agentId}/heartbeat`, { token: owner, body: { heartbeatPrompt: 'Проверь блокеры недели' } });
    const r = await h.call('POST', `/api/v1/agents/${agentId}/heartbeat`, { token: owner, body: {} });
    expect(r.status).toBe(201);
    const started = h.exec.startedRuns.at(-1)!;
    expect(started.prompt).toBe('Проверь блокеры недели');
    expect(started.compiledSkill).toBe(V2.trim() + '\n');
    const one = await h.call('GET', `/api/v1/runs/${r.json.runId}`, { token: owner });
    expect(one.json).toMatchObject({ prompt: 'Проверь блокеры недели', skillVersion: 2 });
  });

  it('run without a deployed skill falls back to unassigned', async () => {
    const other = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId, roleKey: 'cfo', displayName: 'CFO без навыка' } })).json.id;
    const r = await h.call('POST', '/api/v1/runs', { token: owner, body: { agentId: other, initiativeId, prompt: 'Без навыка' } });
    expect(r.status).toBe(201);
    expect(h.exec.startedRuns.at(-1)!.agent.documentVersionId).toBe('unassigned');
    expect(h.exec.startedRuns.at(-1)!.compiledSkill).toBeUndefined();
    const one = await h.call('GET', `/api/v1/runs/${r.json.runId}`, { token: owner });
    expect(one.json).toMatchObject({ documentVersionId: 'unassigned', skillTitle: null, skillVersion: null });
  });

  it('RBAC: accountant and auditor cannot manage skills (403), can read the list', async () => {
    for (const role of ['accountant', 'auditor']) {
      const t = tokens[role]!;
      expect((await h.call('POST', '/api/v1/skills', { token: t, body: { companyId, role: 'cfo', title: 'x', content: 'y' } })).status).toBe(403);
      expect((await h.call('POST', `/api/v1/skills/${documentId}/versions`, { token: t, body: { content: 'z' } })).status).toBe(403);
      expect((await h.call('POST', `/api/v1/skills/versions/${v1.id}/approve`, { token: t, body: {} })).status).toBe(403);
      expect((await h.call('POST', `/api/v1/agents/${agentId}/skill`, { token: t, body: { versionId: v1.id } })).status).toBe(403);
      expect((await h.call('GET', '/api/v1/skills', { token: t })).status).toBe(200);
    }
    expect((await h.call('GET', '/api/v1/skills')).status).toBe(401);
  });
});
