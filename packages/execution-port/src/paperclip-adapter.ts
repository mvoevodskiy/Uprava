/**
 * PaperclipExecutionAdapter — ExecutionPort over Paperclip's REST/SSE API (pinned v2026.1207.x).
 * Grounded in /api/openapi.json of the evaluated instance (paperclip-evaluation.md):
 *   POST /api/companies · POST /api/companies/{id}/agent-hires · GET /api/companies/{id}/agents
 *   POST /api/agents/{id}/pause|resume|terminate · POST /api/agents/{id}/wakeup (202, body.idempotencyKey)
 *   GET  /api/heartbeat-runs/{id} · POST /api/heartbeat-runs/{id}/cancel · GET /api/heartbeat-runs/{id}/events?afterSeq
 *   GET  /api/companies/{id}/events/stream (SSE) · POST /api/companies/{id}/issues · PATCH /api/companies|agents/{id}/budgets
 *   POST /api/agents/{id}/skills/sync · GET /api/health
 * Isolation: the adapter validates ToolPolicy before dispatch and refuses any payload that carries
 * database credentials or secret-looking values; Uprava's DB URL is never part of the request.
 */
import type { ExecutionPort } from './port';
import {
  ExecutionPortError, type AgentSpec, type AgentStatus, type ExecAgentId, type ExecCompanyId, type ExecIssueId, type ExecRunId,
  type IssueSpec, type RunEvent, type RunHandle, type RunRequest, type RunStatus, type ToolPolicy,
} from './types';

export interface PaperclipConfig {
  baseUrl: string;
  /** Board API key value, or a reference resolved through `resolveSecret` (preferred). */
  apiToken?: string;
  apiTokenRef?: string;
  resolveSecret?: (ref: string) => string | undefined | Promise<string | undefined>;
  timeoutMs?: number;
  /** Prefix for company names in Paperclip, e.g. "uprava:" — keeps our companies apart in a shared instance. */
  companyPrefix?: string;
  /** SSE first, polling fallback (ms between polls). */
  pollIntervalMs?: number;
  fetch?: typeof fetch;
}

const ROLE_MAP: Record<string, string> = { ceo: 'ceo', cto: 'cto', cmo: 'cmo', cfo: 'cfo', designer: 'designer', qa: 'qa', devops: 'devops', researcher: 'researcher', pm: 'pm', engineer: 'engineer', security: 'security' };
const SECRET_KEY = /(database_url|db_url|password|passwd|secret|token|private_key|api_key|apikey|credential)/i;
const SECRET_VALUE = /(postgres(ql)?:\/\/[^\s]*@|mysql:\/\/[^\s]*@|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[A-Za-z0-9]{16,})/;

/** Refuses widening or contradictory tool policies before anything reaches the runner. */
export function validateToolPolicy(p: ToolPolicy): void {
  const fail = (m: string) => { throw new ExecutionPortError('policy_widening', m); };
  if ((p as { databaseAccess: unknown }).databaseAccess !== false) fail('databaseAccess must be false');
  if (p.allowedTools.includes('*')) fail('wildcard tool allow is forbidden');
  const overlap = p.allowedTools.filter((t) => p.deniedTools.includes(t));
  if (overlap.length) fail(`tools both allowed and denied: ${overlap.join(', ')}`);
  if (p.network === 'allowlist' && !(p.networkAllowlist?.length)) fail('network allowlist is empty');
  if (p.network !== 'allowlist' && p.networkAllowlist?.length) fail('networkAllowlist given without network=allowlist');
  if (!Number.isSafeInteger(p.maxReviewRounds) || p.maxReviewRounds < 0) fail('maxReviewRounds must be a non-negative integer');
}

/** Walks the dispatch payload: no secret-named keys with values, no credential-looking strings. */
export function assertNoSecrets(v: unknown, path = 'payload'): void {
  if (typeof v === 'string') { if (SECRET_VALUE.test(v)) throw new ExecutionPortError('isolation_violation', `${path} looks like a credential`); return; }
  if (Array.isArray(v)) { v.forEach((x, i) => assertNoSecrets(x, `${path}[${i}]`)); return; }
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (SECRET_KEY.test(k) && x !== null && x !== undefined && x !== false && !/Ref$|_ref$/.test(k)) throw new ExecutionPortError('isolation_violation', `${path}.${k} must not be sent to the runner`);
      assertNoSecrets(x, `${path}.${k}`);
    }
  }
}

export function mapRunStatus(s: string): RunStatus {
  switch (s) {
    case 'queued': case 'pending': case 'scheduled': return 'queued';
    case 'running': case 'started': case 'in_progress': return 'running';
    case 'succeeded': case 'success': case 'completed': case 'finished': case 'done': return 'finished';
    case 'cancelled': case 'canceled': return 'cancelled';
    default: return 'failed'; // failed, timed_out, error, unknown → closed, never "running"
  }
}

/** Maps a heartbeat_run_events row ({seq, eventType, message, payload, createdAt}) to a RunEvent. */
export function mapRunEvent(runId: ExecRunId, e: Record<string, any>): RunEvent | null {
  const seq = Number(e.seq);
  if (!Number.isSafeInteger(seq)) return null;
  const at = String(e.createdAt ?? e.at ?? new Date().toISOString());
  const t = String(e.eventType ?? e.type ?? '').toLowerCase();
  const p = (e.payload ?? {}) as Record<string, any>;
  const base = { runId, seq, at };
  if (t.includes('queued')) return { ...base, type: 'RunQueued' };
  if (t.includes('start')) return { ...base, type: 'RunStarted' };
  if (t.includes('cost')) return { ...base, type: 'CostEvent', costEventId: String(p.costEventId ?? p.id ?? `${runId}:${seq}`), usdMicros: Number(p.usdMicros ?? (p.costCents ?? 0) * 10_000), tokensIn: Number(p.inputTokens ?? p.tokensIn ?? 0), tokensOut: Number(p.outputTokens ?? p.tokensOut ?? 0) };
  if (t.includes('tool')) return {
    ...base,
    type: 'ToolCall',
    tool: String(p.tool ?? p.name ?? (t.includes('fallback') ? 'fallback' : 'unknown')),
    allowed: p.allowed !== false,
    ...(t.includes('result') ? { phase: 'result' as const } : t.includes('call') ? { phase: 'call' as const } : t.includes('fallback') ? { phase: 'fallback' as const } : {}),
    ...(typeof p.success === 'boolean' ? { success: p.success } : {}),
    ...(e.message ? { summary: String(e.message) } : {}),
  };
  if (t.includes('budget') && t.includes('pause')) return { ...base, type: 'BudgetPause' };
  if (t.includes('budget')) return { ...base, type: 'BudgetWarn', percent: Number(p.percent ?? 0) };
  if (t.includes('cancel')) return { ...base, type: 'RunCancelled' };
  if (t.includes('fail') || t.includes('error') || t.includes('timed_out')) return { ...base, type: 'RunFailed', reason: String(e.message ?? p.reason ?? t), retryable: p.retryable === true };
  if (t.includes('succeed') || t.includes('finish') || t.includes('complete')) return { ...base, type: 'RunFinished', summary: String(e.message ?? p.summary ?? '') };
  if (t === 'context_compacted' || t === 'llm_retry') return null;
  return { ...base, type: 'Transcript', chunk: String(e.message ?? p.text ?? '') };
}

export class PaperclipExecutionAdapter implements ExecutionPort {
  readonly adapterName = 'paperclip';
  readonly adapterVersion = '2026.1207';
  private readonly base: string;
  private readonly timeoutMs: number;
  private readonly prefix: string;
  private readonly f: typeof fetch;
  /** runId → companyId, for the company SSE stream. */
  private readonly runCompany = new Map<string, string>();

  constructor(private readonly cfg: PaperclipConfig) {
    if (!/^https?:\/\//.test(cfg.baseUrl)) throw new ExecutionPortError('unavailable', 'baseUrl must be http(s)');
    this.base = cfg.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = cfg.timeoutMs ?? 10_000;
    this.prefix = cfg.companyPrefix ?? '';
    this.f = cfg.fetch ?? fetch;
  }

  private async token(): Promise<string | undefined> {
    if (this.cfg.apiTokenRef) {
      const v = await this.cfg.resolveSecret?.(this.cfg.apiTokenRef);
      if (!v) throw new ExecutionPortError('unauthorized', `secret ${this.cfg.apiTokenRef} is not available`);
      return v;
    }
    return this.cfg.apiToken;
  }

  private async req<T = any>(method: string, path: string, body?: unknown, opts: { idempotencyKey?: string; signal?: AbortSignal; accept?: string } = {}): Promise<T> {
    const headers: Record<string, string> = { accept: opts.accept ?? 'application/json' };
    const tok = await this.token();
    if (tok) headers.authorization = `Bearer ${tok}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new Error('timeout')), this.timeoutMs);
    opts.signal?.addEventListener('abort', () => ac.abort(opts.signal?.reason), { once: true });
    let res: Response;
    try {
      res = await this.f(`${this.base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ac.signal });
    } catch (e) {
      clearTimeout(timer);
      if (ac.signal.aborted && !opts.signal?.aborted) throw new ExecutionPortError('timeout', `${method} ${path}: no answer in ${this.timeoutMs} ms`);
      throw new ExecutionPortError('unavailable', `${method} ${path}: ${(e as Error).message}`);
    }
    clearTimeout(timer);
    if (res.status === 401 || res.status === 403) throw new ExecutionPortError('unauthorized', `${method} ${path}: ${res.status}`);
    if (res.status === 404) throw new ExecutionPortError('not_found', `${method} ${path}: not found`);
    if (res.status === 409) throw new ExecutionPortError('idempotency_conflict', `${method} ${path}: conflict`);
    if (res.status >= 400) throw new ExecutionPortError(res.status >= 500 ? 'unavailable' : 'invalid_state', `${method} ${path}: ${res.status} ${(await res.text()).slice(0, 200)}`);
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async health() {
    try { const r = await this.req<{ status?: string; ok?: boolean }>('GET', '/api/health'); return { ok: r?.ok === true || r?.status === 'ok' }; }
    catch (e) { return { ok: false, detail: (e as Error).message }; }
  }

  company = {
    ensure: async (input: { idempotencyKey: string; slug: string; name: string }): Promise<ExecCompanyId> => {
      const name = `${this.prefix}${input.name}`;
      const list = await this.req<any>('GET', '/api/companies');
      const items: any[] = Array.isArray(list) ? list : list?.companies ?? list?.items ?? [];
      const found = items.find((c) => c.name === name);
      if (found) return String(found.id) as ExecCompanyId;
      const r = await this.req<any>('POST', '/api/companies', { name, description: `uprava:${input.slug}` }, { idempotencyKey: input.idempotencyKey });
      return String(r.id ?? r.company?.id) as ExecCompanyId;
    },
  };

  agent = {
    hire: async (input: { idempotencyKey: string; spec: AgentSpec; reportsTo?: ExecAgentId }): Promise<ExecAgentId> => {
      const s = input.spec;
      if (s.binding.login.kind === 'api_key') assertNoSecrets({ secretRef: s.binding.login.secretRef });
      const r = await this.req<any>('POST', `/api/companies/${enc(s.companyRef)}/agent-hires`, {
        name: s.displayName, role: ROLE_MAP[s.roleKey] ?? 'general', title: s.roleKey, reportsTo: input.reportsTo ?? null,
        capabilities: `uprava-doc:${s.documentVersionId}:${s.documentContentHash}`,
      }, { idempotencyKey: input.idempotencyKey });
      return String(r.agent?.id ?? r.id) as ExecAgentId;
    },
    setStatus: async (input: { idempotencyKey: string; agentId: ExecAgentId; status: AgentStatus }) => {
      const op = input.status === 'active' ? 'resume' : input.status === 'paused' ? 'pause' : 'terminate';
      await this.req('POST', `/api/agents/${enc(input.agentId)}/${op}`, {}, { idempotencyKey: input.idempotencyKey });
    },
    tree: async (companyRef: ExecCompanyId) => {
      const r = await this.req<any>('GET', `/api/companies/${enc(companyRef)}/agents`);
      const items: any[] = Array.isArray(r) ? r : r?.agents ?? r?.items ?? [];
      return items.map((a) => ({ agentId: String(a.id) as ExecAgentId, roleKey: String(a.title ?? a.role ?? ''), reportsTo: a.reportsTo ? (String(a.reportsTo) as ExecAgentId) : undefined,
        status: (a.status === 'paused' ? 'paused' : a.status === 'terminated' ? 'terminated' : 'active') as AgentStatus }));
    },
  };

  issue = {
    create: async (spec: IssueSpec): Promise<ExecIssueId> => {
      const r = await this.req<any>('POST', `/api/companies/${enc(spec.companyRef)}/issues`, { title: spec.title, description: spec.body, assigneeAgentId: spec.assignee ?? null, executionPolicy: spec.executionPolicy ?? null }, { idempotencyKey: spec.idempotencyKey });
      return String(r.id ?? r.issue?.id) as ExecIssueId;
    },
    comment: async (input: { idempotencyKey: string; issueId: ExecIssueId; body: string }) => {
      await this.req('POST', `/api/issues/${enc(input.issueId)}/comments`, { body: input.body }, { idempotencyKey: input.idempotencyKey });
    },
    cancel: async (input: { idempotencyKey: string; issueId: ExecIssueId }) => {
      await this.req('PATCH', `/api/issues/${enc(input.issueId)}`, { status: 'cancelled' }, { idempotencyKey: input.idempotencyKey });
    },
  };

  run = {
    start: async (req: RunRequest): Promise<RunHandle> => {
      validateToolPolicy(req.toolPolicy);
      if (!req.agent.execAgentId) throw new ExecutionPortError('invalid_state', 'agent is not hired in Paperclip yet');
      if (!req.idempotencyKey) throw new ExecutionPortError('invalid_state', 'idempotencyKey required');
      const payload = {
        prompt: req.prompt, initiativeId: req.initiativeId, issueId: req.issueId ?? null, toolPolicy: req.toolPolicy,
        wallClockLimitSeconds: req.wallClockLimitSeconds, budgetUsdCents: req.budgetUsdCents ?? null, documentVersionId: req.agent.documentVersionId,
        documentContentHash: req.agent.documentContentHash,
        ...(req.compiledSkill ? { compiledSkill: req.compiledSkill, skillTitle: req.skillTitle ?? null, skillVersion: req.skillVersion ?? null } : {}),
      };
      assertNoSecrets(payload);
      const r = await this.req<any>('POST', `/api/agents/${enc(req.agent.execAgentId)}/wakeup`, {
        source: 'on_demand', triggerDetail: 'manual', reason: `uprava:${req.initiativeId}`, payload, idempotencyKey: req.idempotencyKey, forceFreshSession: false,
      }, { idempotencyKey: req.idempotencyKey });
      const run = r.run ?? r;
      const runId = String(run.id ?? run.runId) as ExecRunId;
      if (run.companyId) this.runCompany.set(runId, String(run.companyId));
      else this.runCompany.set(runId, String(req.agent.companyRef));
      return { runId, status: mapRunStatus(String(run.status ?? 'queued')), deduplicated: r.deduplicated === true || r.idempotentReplay === true || r.replayed === true };
    },
    get: async (runId: ExecRunId): Promise<RunHandle> => {
      const r = await this.req<any>('GET', `/api/heartbeat-runs/${enc(runId)}`);
      const run = r.run ?? r;
      if (run.companyId) this.runCompany.set(runId, String(run.companyId));
      return { runId, status: mapRunStatus(String(run.status)), deduplicated: false };
    },
    cancel: async (input: { idempotencyKey: string; runId: ExecRunId }) => {
      await this.req('POST', `/api/heartbeat-runs/${enc(input.runId)}/cancel`, {}, { idempotencyKey: input.idempotencyKey });
    },
    events: async (runId: ExecRunId, afterSeq = 0): Promise<RunEvent[]> => {
      const r = await this.req<any>('GET', `/api/heartbeat-runs/${enc(runId)}/events?afterSeq=${afterSeq}&limit=500`);
      const items: any[] = Array.isArray(r) ? r : r?.events ?? r?.items ?? [];
      return items.map((e) => mapRunEvent(runId, e)).filter((e): e is RunEvent => !!e && e.seq > afterSeq).sort((a, b) => a.seq - b.seq);
    },
  };

  /**
   * Live events for one run: SSE company stream filtered by runId; on any SSE failure falls back to polling
   * /heartbeat-runs/{id}/events. Ends after a terminal event. Dedupe by seq (at-least-once upstream).
   */
  async *stream(runId: ExecRunId, opts: { afterSeq?: number; signal?: AbortSignal; sse?: boolean } = {}): AsyncGenerator<RunEvent> {
    let last = opts.afterSeq ?? 0;
    const terminal = (e: RunEvent) => e.type === 'RunFinished' || e.type === 'RunFailed' || e.type === 'RunCancelled';
    if (opts.sse !== false) {
      try {
        for await (const e of this.sse(runId, last, opts.signal)) {
          if (e.seq <= last) continue;
          last = e.seq; yield e;
          if (terminal(e)) return;
        }
      } catch (e) {
        if (opts.signal?.aborted) return;
        if (e instanceof ExecutionPortError && e.code === 'unauthorized') throw e;
      }
    }
    while (!opts.signal?.aborted) {
      const batch = await this.run.events(runId, last);
      for (const e of batch) { last = e.seq; yield e; if (terminal(e)) return; }
      const h = await this.run.get(runId);
      if (h.status !== 'queued' && h.status !== 'running' && batch.length === 0) return;
      await sleep(this.cfg.pollIntervalMs ?? 1000, opts.signal);
    }
  }

  private async *sse(runId: ExecRunId, afterSeq: number, signal?: AbortSignal): AsyncGenerator<RunEvent> {
    const company = this.runCompany.get(runId) ?? (await this.run.get(runId), this.runCompany.get(runId));
    if (!company) throw new ExecutionPortError('not_found', 'run company unknown');
    const headers: Record<string, string> = { accept: 'text/event-stream' };
    const tok = await this.token();
    if (tok) headers.authorization = `Bearer ${tok}`;
    const ac = new AbortController();
    signal?.addEventListener('abort', () => ac.abort(), { once: true });
    const connectTimer = setTimeout(() => ac.abort(new Error('timeout')), this.timeoutMs);
    let res: Response;
    try { res = await this.f(`${this.base}/api/companies/${enc(company)}/events/stream?after=${afterSeq}`, { headers, signal: ac.signal }); }
    finally { clearTimeout(connectTimer); }
    if (res.status === 401 || res.status === 403) throw new ExecutionPortError('unauthorized', 'events stream: unauthorized');
    if (!res.ok || !res.body) throw new ExecutionPortError('unavailable', `events stream: ${res.status}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
          if (!data) continue;
          let msg: any; try { msg = JSON.parse(data); } catch { continue; }
          const ev = msg.event ?? msg.data ?? msg;
          if (String(ev.runId ?? ev.run_id ?? '') !== String(runId)) continue;
          const mapped = mapRunEvent(runId, ev);
          if (mapped) yield mapped;
        }
      }
    } finally { ac.abort(); }
  }

  budget = {
    set: async (input: { idempotencyKey: string; scope: { companyRef: ExecCompanyId; agentId?: ExecAgentId }; usdCents: number }) => {
      const path = input.scope.agentId ? `/api/agents/${enc(input.scope.agentId)}/budgets` : `/api/companies/${enc(input.scope.companyRef)}/budgets`;
      await this.req('PATCH', path, { budgetMonthlyCents: input.usdCents }, { idempotencyKey: input.idempotencyKey });
    },
  };

  skill = {
    deploy: async (input: { idempotencyKey: string; agentId: ExecAgentId; documentVersionId: string; contentHash: string; content?: string; title?: string; version?: number }) => {
      await this.req('POST', `/api/agents/${enc(input.agentId)}/skills/sync`, {
        source: 'uprava', documentVersionId: input.documentVersionId, contentHash: input.contentHash,
        ...(input.content !== undefined ? { content: input.content } : {}), ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.version !== undefined ? { version: input.version } : {}),
      }, { idempotencyKey: input.idempotencyKey });
    },
  };

  identity = {
    whoami: async (_sessionToken: string) => null, // Uprava owns sign-in (Δ3); Paperclip identities are not used for people.
  };
}

const enc = (s: string) => encodeURIComponent(s);
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((r) => { const t = setTimeout(r, ms); signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });
