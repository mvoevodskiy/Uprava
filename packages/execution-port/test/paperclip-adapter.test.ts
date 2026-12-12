import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PaperclipExecutionAdapter, ExecutionPortError, type AgentSpec, type ExecAgentId, type ExecCompanyId, type ExecRunId, type RunEvent, type RunRequest } from '../src/index';

/** Minimal stand-in for Paperclip's REST + SSE surface (paths from the pinned openapi.json). */
class MockPaperclip {
  server!: Server;
  url = '';
  token = 'board-key-test';
  companies: Array<{ id: string; name: string }> = [];
  agents: Array<{ id: string; companyId: string; name: string; title: string; status: string; reportsTo: string | null }> = [];
  runs = new Map<string, { id: string; companyId: string; agentId: string; status: string; key: string; body: string }>();
  events = new Map<string, Array<Record<string, unknown>>>();
  requests: Array<{ method: string; path: string; body: any; headers: IncomingMessage['headers'] }> = [];
  delayMs = 0;
  sseEnabled = true;
  sseClients = new Set<ServerResponse>();
  seq = 0;

  async start() {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  async stop() { for (const c of this.sseClients) c.destroy(); this.server.closeAllConnections(); await new Promise((r) => this.server.close(r)); }

  emit(runId: string, eventType: string, extra: Record<string, unknown> = {}) {
    const run = this.runs.get(runId)!;
    const list = this.events.get(runId) ?? [];
    const ev = { runId, seq: list.length + 1, eventType, createdAt: new Date().toISOString(), ...extra };
    list.push(ev); this.events.set(runId, list);
    if (eventType.includes('succeeded')) run.status = 'succeeded';
    if (eventType.includes('cancel')) run.status = 'cancelled';
    for (const c of this.sseClients) c.write(`event: heartbeat.run.event\ndata: ${JSON.stringify({ companyId: run.companyId, event: ev })}\n\n`);
  }

  private json(res: ServerResponse, status: number, body: unknown) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString();
    const body = raw ? JSON.parse(raw) : undefined;
    const u = new URL(req.url!, this.url);
    const path = u.pathname;
    this.requests.push({ method: req.method!, path, body, headers: req.headers });
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    if (path === '/api/health') return this.json(res, 200, { status: 'ok' });
    if (req.headers.authorization !== `Bearer ${this.token}`) return this.json(res, 401, { error: 'unauthorized' });
    let m: RegExpMatchArray | null;
    if (path === '/api/companies' && req.method === 'GET') return this.json(res, 200, this.companies);
    if (path === '/api/companies' && req.method === 'POST') { const c = { id: `co-${this.companies.length + 1}`, name: body.name }; this.companies.push(c); return this.json(res, 201, c); }
    if ((m = path.match(/^\/api\/companies\/([^/]+)\/agent-hires$/))) {
      const a = { id: `ag-${this.agents.length + 1}`, companyId: m[1]!, name: body.name, title: body.title, status: 'idle', reportsTo: body.reportsTo };
      this.agents.push(a); return this.json(res, 201, { agent: a, approval: null });
    }
    if ((m = path.match(/^\/api\/companies\/([^/]+)\/agents$/))) return this.json(res, 200, this.agents.filter((a) => a.companyId === m![1]));
    if ((m = path.match(/^\/api\/agents\/([^/]+)\/(pause|resume|terminate)$/))) { const a = this.agents.find((x) => x.id === m![1]); if (!a) return this.json(res, 404, {}); a.status = m[2] === 'pause' ? 'paused' : m[2] === 'terminate' ? 'terminated' : 'idle'; return this.json(res, 200, a); }
    if ((m = path.match(/^\/api\/agents\/([^/]+)\/wakeup$/))) {
      const a = this.agents.find((x) => x.id === m![1]); if (!a) return this.json(res, 404, {});
      const key = body.idempotencyKey as string;
      const prev = [...this.runs.values()].find((r) => r.key === key);
      if (prev) { if (prev.body !== JSON.stringify(body.payload)) return this.json(res, 409, { error: 'idempotency conflict' }); return this.json(res, 202, { ...prev, deduplicated: true }); }
      const run = { id: `run-${this.runs.size + 1}`, companyId: a.companyId, agentId: a.id, status: 'queued', key, body: JSON.stringify(body.payload) };
      this.runs.set(run.id, run); this.emit(run.id, 'run.queued');
      return this.json(res, 202, run);
    }
    if ((m = path.match(/^\/api\/heartbeat-runs\/([^/]+)$/))) { const r = this.runs.get(m[1]!); return r ? this.json(res, 200, r) : this.json(res, 404, {}); }
    if ((m = path.match(/^\/api\/heartbeat-runs\/([^/]+)\/cancel$/))) { const r = this.runs.get(m[1]!); if (!r) return this.json(res, 404, {}); this.emit(r.id, 'run.cancelled'); return this.json(res, 200, r); }
    if ((m = path.match(/^\/api\/heartbeat-runs\/([^/]+)\/events$/))) {
      const after = Number(u.searchParams.get('afterSeq') ?? 0);
      return this.json(res, 200, (this.events.get(m[1]!) ?? []).filter((e) => (e.seq as number) > after));
    }
    if ((m = path.match(/^\/api\/companies\/([^/]+)\/events\/stream$/))) {
      if (!this.sseEnabled) return this.json(res, 503, { error: 'stream disabled' });
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write(': connected\n\n');
      this.sseClients.add(res); req.on('close', () => this.sseClients.delete(res));
      return;
    }
    if ((m = path.match(/^\/api\/companies\/([^/]+)\/issues$/))) return this.json(res, 201, { id: 'iss-1', title: body.title });
    if ((m = path.match(/^\/api\/(companies|agents)\/([^/]+)\/budgets$/))) return this.json(res, 200, { budgetMonthlyCents: body.budgetMonthlyCents });
    return this.json(res, 404, { error: 'no route' });
  }
}

let pc: MockPaperclip;
beforeEach(async () => { pc = new MockPaperclip(); await pc.start(); });
afterEach(async () => { await pc.stop(); });

const secrets: Record<string, string> = { 'vault://paperclip/board': 'board-key-test' };
const adapter = (over: Partial<ConstructorParameters<typeof PaperclipExecutionAdapter>[0]> = {}) =>
  new PaperclipExecutionAdapter({ baseUrl: pc.url, apiTokenRef: 'vault://paperclip/board', resolveSecret: (r) => secrets[r], timeoutMs: 2000, companyPrefix: 'uprava:', pollIntervalMs: 20, ...over });

async function hired(a: PaperclipExecutionAdapter) {
  const co = await a.company.ensure({ idempotencyKey: 'co-1', slug: 'alpha', name: 'Альфа' });
  const spec: AgentSpec = { companyRef: co, roleKey: 'cto', displayName: 'CTO', documentVersionId: 'dv1', documentContentHash: 'h1',
    binding: { level: 'holding', provider: 'cursor', login: { kind: 'cli_subscription' } }, isTemporary: false };
  const agentId = await a.agent.hire({ idempotencyKey: 'hire-1', spec });
  return { co, spec: { ...spec, execAgentId: agentId } };
}
const runReq = (spec: AgentSpec, key = 'run-key-1', prompt = 'implement feature'): RunRequest => ({
  idempotencyKey: key, agent: spec, initiativeId: 'ini-1', prompt, wallClockLimitSeconds: 600,
  toolPolicy: { allowedTools: ['coding.execute'], deniedTools: ['payment.create_invoice'], network: 'model_only', maxReviewRounds: 3, databaseAccess: false },
});
const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof ExecutionPortError ? e.code : String(e); } };

describe('PaperclipExecutionAdapter (mock HTTP/SSE server)', () => {
  it('health, company sync with prefix (idempotent), agent hire and tree', async () => {
    const a = adapter();
    expect(await a.health()).toEqual({ ok: true });
    const { co, spec } = await hired(a);
    expect(pc.companies).toEqual([{ id: co, name: 'uprava:Альфа' }]);
    expect(await a.company.ensure({ idempotencyKey: 'co-2', slug: 'alpha', name: 'Альфа' })).toBe(co);
    expect(pc.companies).toHaveLength(1);
    const hire = pc.requests.find((r) => r.path.endsWith('/agent-hires'))!;
    expect(hire.body).toMatchObject({ name: 'CTO', role: 'cto' });
    expect(hire.headers['idempotency-key']).toBe('hire-1');
    await a.agent.setStatus({ idempotencyKey: 'p1', agentId: spec.execAgentId!, status: 'paused' });
    expect(await a.agent.tree(co)).toEqual([{ agentId: spec.execAgentId, roleKey: 'cto', reportsTo: undefined, status: 'paused' }]);
  });

  it('submits a run via wakeup with Bearer token and idempotency key; no secrets on the wire', async () => {
    const a = adapter();
    const { spec } = await hired(a);
    const h = await a.run.start(runReq(spec));
    expect(h).toEqual({ runId: 'run-1', status: 'queued', deduplicated: false });
    const w = pc.requests.find((r) => r.path.endsWith('/wakeup'))!;
    expect(w.headers.authorization).toBe('Bearer board-key-test');
    expect(w.headers['idempotency-key']).toBe('run-key-1');
    expect(w.body).toMatchObject({ source: 'on_demand', idempotencyKey: 'run-key-1', payload: { prompt: 'implement feature', initiativeId: 'ini-1' } });
    expect(JSON.stringify(w.body)).not.toMatch(/DATABASE_URL|postgres:\/\//i);
  });

  it('idempotent retry returns the same run without a second effect; changed payload → conflict', async () => {
    const a = adapter();
    const { spec } = await hired(a);
    const first = await a.run.start(runReq(spec));
    const again = await a.run.start(runReq(spec));
    expect(again.runId).toBe(first.runId);
    expect(again.deduplicated).toBe(true);
    expect(pc.runs.size).toBe(1);
    expect(await code(a.run.start(runReq(spec, 'run-key-1', 'other prompt')))).toBe('idempotency_conflict');
  });

  it('status mapping and polling events after seq', async () => {
    const a = adapter();
    const { spec } = await hired(a);
    const h = await a.run.start(runReq(spec));
    pc.emit(h.runId, 'run.started');
    pc.emit(h.runId, 'log', { message: 'hello' });
    pc.emit(h.runId, 'cost', { payload: { costEventId: 'c1', usdMicros: 1200, inputTokens: 10, outputTokens: 5 } });
    pc.emit(h.runId, 'run.succeeded', { message: 'done' });
    expect((await a.run.get(h.runId)).status).toBe('finished');
    const ev = await a.run.events(h.runId);
    expect(ev.map((e) => e.type)).toEqual(['RunQueued', 'RunStarted', 'Transcript', 'CostEvent', 'RunFinished']);
    expect(ev[3]).toMatchObject({ costEventId: 'c1', usdMicros: 1200, tokensIn: 10, tokensOut: 5 });
    expect((await a.run.events(h.runId, 3)).map((e) => e.seq)).toEqual([4, 5]);
  });

  it('streams run events over SSE until a terminal event', async () => {
    const a = adapter();
    const { spec } = await hired(a);
    const h = await a.run.start(runReq(spec));
    const got: RunEvent[] = [];
    const done = (async () => { for await (const e of a.stream(h.runId, { afterSeq: 1 })) got.push(e); })();
    await waitFor(() => pc.sseClients.size === 1);
    pc.emit(h.runId, 'run.started');
    pc.emit(h.runId, 'log', { message: 'chunk' });
    pc.emit('run-1', 'run.succeeded', { message: 'ok' });
    await done;
    expect(got.map((e) => [e.seq, e.type])).toEqual([[2, 'RunStarted'], [3, 'Transcript'], [4, 'RunFinished']]);
    expect(pc.requests.some((r) => r.path.endsWith('/events/stream') && r.headers.accept === 'text/event-stream')).toBe(true);
  });

  it('falls back to polling when SSE is unavailable', async () => {
    const a = adapter();
    const { spec } = await hired(a);
    const h = await a.run.start(runReq(spec));
    pc.sseEnabled = false;
    pc.emit(h.runId, 'run.started');
    setTimeout(() => pc.emit(h.runId, 'run.succeeded'), 60);
    const got: RunEvent[] = [];
    for await (const e of a.stream(h.runId)) got.push(e);
    expect(got.map((e) => e.type)).toEqual(['RunQueued', 'RunStarted', 'RunFinished']);
    expect(pc.requests.filter((r) => r.path.endsWith('/events')).length).toBeGreaterThan(1);
  });

  it('cancels a run', async () => {
    const a = adapter();
    const { spec } = await hired(a);
    const h = await a.run.start(runReq(spec));
    await a.run.cancel({ idempotencyKey: 'cancel-1', runId: h.runId });
    expect((await a.run.get(h.runId)).status).toBe('cancelled');
    expect((await a.run.events(h.runId)).at(-1)?.type).toBe('RunCancelled');
    expect(await code(a.run.cancel({ idempotencyKey: 'c2', runId: 'nope' as ExecRunId }))).toBe('not_found');
  });

  it('auth errors: wrong token → unauthorized; missing secret ref → unauthorized without a request', async () => {
    expect(await code(adapter({ apiTokenRef: undefined, apiToken: 'wrong' }).company.ensure({ idempotencyKey: 'k', slug: 's', name: 'n' }))).toBe('unauthorized');
    const before = pc.requests.length;
    expect(await code(adapter({ apiTokenRef: 'vault://missing' }).company.ensure({ idempotencyKey: 'k', slug: 's', name: 'n' }))).toBe('unauthorized');
    expect(pc.requests.length).toBe(before);
  });

  it('timeout → timeout error; unreachable host → unavailable; health reports false', async () => {
    pc.delayMs = 300;
    const a = adapter({ timeoutMs: 50 });
    expect(await code(a.company.ensure({ idempotencyKey: 'k', slug: 's', name: 'n' }))).toBe('timeout');
    expect((await a.health()).ok).toBe(false);
    pc.delayMs = 0;
    const dead = adapter({ baseUrl: 'http://127.0.0.1:1' });
    expect(await code(dead.agent.tree('co-x' as ExecCompanyId))).toBe('unavailable');
  });

  it('isolation: tool policy validated before dispatch; credentials never reach the runner', async () => {
    const a = adapter();
    const { spec } = await hired(a);
    const n = pc.requests.length;
    const bad = (p: Partial<RunRequest['toolPolicy']>) => ({ ...runReq(spec, `k-${Math.random()}`), toolPolicy: { ...runReq(spec).toolPolicy, ...p } as RunRequest['toolPolicy'] });
    expect(await code(a.run.start(bad({ databaseAccess: true as unknown as false })))).toBe('policy_widening');
    expect(await code(a.run.start(bad({ allowedTools: ['*'] })))).toBe('policy_widening');
    expect(await code(a.run.start(bad({ allowedTools: ['x'], deniedTools: ['x'] })))).toBe('policy_widening');
    expect(await code(a.run.start(bad({ network: 'allowlist', networkAllowlist: [] })))).toBe('policy_widening');
    expect(await code(a.run.start(runReq(spec, 'k-db', 'use postgres://uprava:pw@db:5432/uprava')))).toBe('isolation_violation');
    expect(await code(a.run.start(runReq(spec, 'k-key', 'key sk-abcdefghijklmnopqrstuv')))).toBe('isolation_violation');
    expect(await code(a.run.start({ ...runReq(spec, 'k-nohire'), agent: { ...spec, execAgentId: undefined as unknown as ExecAgentId } }))).toBe('invalid_state');
    expect(pc.requests.length).toBe(n);
  });

  it('issues and budgets map to Paperclip endpoints', async () => {
    const a = adapter();
    const { co, spec } = await hired(a);
    expect(await a.issue.create({ idempotencyKey: 'i1', companyRef: co, title: 'T', body: 'B', assignee: spec.execAgentId })).toBe('iss-1');
    await a.budget.set({ idempotencyKey: 'b1', scope: { companyRef: co }, usdCents: 5000 });
    await a.budget.set({ idempotencyKey: 'b2', scope: { companyRef: co, agentId: spec.execAgentId }, usdCents: 700 });
    expect(pc.requests.filter((r) => r.path.endsWith('/budgets')).map((r) => [r.method, r.path, r.body.budgetMonthlyCents]))
      .toEqual([['PATCH', `/api/companies/${co}/budgets`, 5000], ['PATCH', `/api/agents/${spec.execAgentId}/budgets`, 700]]);
  });
});

async function waitFor(f: () => boolean, ms = 2000) { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('waitFor timeout'); await new Promise((r) => setTimeout(r, 10)); } }
