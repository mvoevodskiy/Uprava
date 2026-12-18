import { createHash } from 'node:crypto';
import type { ExecutionPort } from './port';
import {
  ExecutionPortError,
  type AgentSpec, type AgentStatus, type ExecAgentId, type ExecCompanyId, type ExecIssueId,
  type ExecRunId, type Identity, type IssueSpec, type RunEvent, type RunHandle, type RunRequest,
} from './types';

type EventBody = RunEvent extends infer E ? (E extends RunEvent ? Omit<E, 'runId' | 'seq' | 'at'> : never) : never;

interface MockOptions {
  /** Fixed clock for deterministic tests. */
  now?: () => Date;
  /** Simulated cost per run in USD micros. */
  usdMicrosPerRun?: number;
  sessions?: Record<string, Identity>;
  /** When true, run.start() leaves runs in 'running' state so cancel/kill-switch paths can be tested. */
  keepRunsActive?: boolean;
}

/**
 * Deterministic in-memory ExecutionPort for CI and the local stand
 * ([v0.4, 09]: "раннер можно заменить заглушкой адаптера").
 * A run completes synchronously: Queued → Started → Transcript → Cost → Finished.
 */
export class MockExecutionAdapter implements ExecutionPort {
  readonly adapterName = 'mock';
  readonly adapterVersion = '0.5.0';

  private seq = 0;
  private readonly idem = new Map<string, { hash: string; result: unknown }>();
  private readonly companies = new Map<ExecCompanyId, { slug: string; name: string }>();
  private readonly agents = new Map<ExecAgentId, { spec: AgentSpec; reportsTo?: ExecAgentId; status: AgentStatus; skill?: string }>();
  private readonly issues = new Map<ExecIssueId, IssueSpec & { status: 'open' | 'cancelled'; comments: string[] }>();
  private readonly runs = new Map<ExecRunId, { status: RunHandle['status']; events: RunEvent[] }>();
  /** Test helper: requests received by run.start, in order. */
  readonly startedRuns: RunRequest[] = [];
  readonly budgets = new Map<string, number>();
  /** Test helper: compiled skill text last deployed per agent. */
  readonly skillTexts = new Map<string, string>();
  private readonly now: () => Date;
  private readonly usdMicrosPerRun: number;
  private readonly sessions: Record<string, Identity>;
  private readonly keepRunsActive: boolean;

  constructor(opts: MockOptions = {}) {
    this.now = opts.now ?? (() => new Date('2026-12-12T09:00:00+03:00'));
    this.usdMicrosPerRun = opts.usdMicrosPerRun ?? 12_500;
    this.sessions = opts.sessions ?? {};
    this.keepRunsActive = opts.keepRunsActive ?? false;
  }

  private id<K extends string>(prefix: string): string & { readonly __exec: K } {
    this.seq += 1;
    return `${prefix}_${String(this.seq).padStart(4, '0')}` as string & { readonly __exec: K };
  }

  /** Same key + same payload → same result; same key + other payload → conflict. */
  private once<T>(key: string, payload: unknown, fn: () => T): { result: T; dup: boolean } {
    const hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const prev = this.idem.get(key);
    if (prev) {
      if (prev.hash !== hash) throw new ExecutionPortError('idempotency_conflict', `key ${key} reused with another payload`);
      return { result: prev.result as T, dup: true };
    }
    const result = fn();
    this.idem.set(key, { hash, result });
    return { result, dup: false };
  }

  async health() { return { ok: true }; }

  company = {
    ensure: async (input: { idempotencyKey: string; slug: string; name: string }) => {
      const existing = [...this.companies].find(([, c]) => c.slug === input.slug);
      if (existing) return existing[0];
      return this.once(input.idempotencyKey, input, () => {
        const id = this.id<'company'>('co');
        this.companies.set(id, { slug: input.slug, name: input.name });
        return id;
      }).result;
    },
  };

  agent = {
    hire: async (input: { idempotencyKey: string; spec: AgentSpec; reportsTo?: ExecAgentId }) => {
      if (!this.companies.has(input.spec.companyRef)) throw new ExecutionPortError('not_found', 'company');
      return this.once(input.idempotencyKey, input, () => {
        const id = this.id<'agent'>('ag');
        this.agents.set(id, { spec: input.spec, reportsTo: input.reportsTo, status: 'active', skill: input.spec.documentContentHash });
        return id;
      }).result;
    },
    setStatus: async (input: { idempotencyKey: string; agentId: ExecAgentId; status: AgentStatus }) => {
      const a = this.agents.get(input.agentId);
      if (!a) throw new ExecutionPortError('not_found', 'agent');
      if (a.status === 'terminated') throw new ExecutionPortError('invalid_state', 'agent terminated');
      this.once(input.idempotencyKey, input, () => { a.status = input.status; });
    },
    tree: async (companyRef: ExecCompanyId) =>
      [...this.agents].filter(([, a]) => a.spec.companyRef === companyRef)
        .map(([agentId, a]) => ({ agentId, roleKey: a.spec.roleKey, reportsTo: a.reportsTo, status: a.status })),
  };

  issue = {
    create: async (spec: IssueSpec) => {
      if (!this.companies.has(spec.companyRef)) throw new ExecutionPortError('not_found', 'company');
      return this.once(spec.idempotencyKey, spec, () => {
        const id = this.id<'issue'>('is');
        this.issues.set(id, { ...spec, status: 'open', comments: [] });
        return id;
      }).result;
    },
    comment: async (input: { idempotencyKey: string; issueId: ExecIssueId; body: string }) => {
      const i = this.issues.get(input.issueId);
      if (!i) throw new ExecutionPortError('not_found', 'issue');
      this.once(input.idempotencyKey, input, () => { i.comments.push(input.body); });
    },
    cancel: async (input: { idempotencyKey: string; issueId: ExecIssueId }) => {
      const i = this.issues.get(input.issueId);
      if (!i) throw new ExecutionPortError('not_found', 'issue');
      this.once(input.idempotencyKey, input, () => { i.status = 'cancelled'; });
    },
  };

  run = {
    start: async (req: RunRequest): Promise<RunHandle> => {
      if (req.toolPolicy.databaseAccess !== false) throw new ExecutionPortError('policy_widening', 'runner must not get DB access');
      const overlap = req.toolPolicy.allowedTools.filter((t) => req.toolPolicy.deniedTools.includes(t));
      if (overlap.length) throw new ExecutionPortError('policy_widening', `tools both allowed and denied: ${overlap.join(',')}`);
      this.startedRuns.push(req);
      const { result, dup } = this.once(req.idempotencyKey, req, () => {
        const runId = this.id<'run'>('run');
        const at = this.now().toISOString();
        let s = 0;
        const ev = (e: EventBody) => ({ ...e, runId, seq: ++s, at }) as RunEvent;
        const events: RunEvent[] = this.keepRunsActive
          ? [ev({ type: 'RunQueued' }), ev({ type: 'RunStarted' })]
          : [
              ev({ type: 'RunQueued' }),
              ev({ type: 'RunStarted' }),
              ev({ type: 'Transcript', chunk: `mock run for ${req.agent.roleKey}: ${req.prompt}` }),
              ev({ type: 'CostEvent', costEventId: `ce_${runId}`, usdMicros: this.usdMicrosPerRun, tokensIn: 1000, tokensOut: 200 }),
              ev({ type: 'RunFinished', summary: 'done' }),
            ];
        this.runs.set(runId, { status: this.keepRunsActive ? 'running' : 'finished', events });
        return runId;
      });
      return { runId: result, status: this.runs.get(result)!.status, deduplicated: dup };
    },
    get: async (runId: ExecRunId): Promise<RunHandle> => {
      const r = this.runs.get(runId);
      if (!r) throw new ExecutionPortError('not_found', 'run');
      return { runId, status: r.status, deduplicated: false };
    },
    cancel: async (input: { idempotencyKey: string; runId: ExecRunId }) => {
      const r = this.runs.get(input.runId);
      if (!r) throw new ExecutionPortError('not_found', 'run');
      if (r.status === 'finished' || r.status === 'failed') return; // nothing to cancel
      this.once(input.idempotencyKey, input, () => {
        r.status = 'cancelled';
        r.events.push({ type: 'RunCancelled', runId: input.runId, seq: r.events.length + 1, at: this.now().toISOString() });
      });
    },
    events: async (runId: ExecRunId, afterSeq = 0) => {
      const r = this.runs.get(runId);
      if (!r) throw new ExecutionPortError('not_found', 'run');
      return r.events.filter((e) => e.seq > afterSeq);
    },
  };

  budget = {
    set: async (input: { idempotencyKey: string; scope: { companyRef: ExecCompanyId; agentId?: ExecAgentId }; usdCents: number }) => {
      if (input.usdCents < 0) throw new ExecutionPortError('invalid_state', 'negative budget');
      this.once(input.idempotencyKey, input, () => {
        this.budgets.set(`${input.scope.companyRef}/${input.scope.agentId ?? '*'}`, input.usdCents);
      });
    },
  };

  skill = {
    deploy: async (input: { idempotencyKey: string; agentId: ExecAgentId; documentVersionId: string; contentHash: string; content?: string }) => {
      const a = this.agents.get(input.agentId);
      if (!a) throw new ExecutionPortError('not_found', 'agent');
      this.once(input.idempotencyKey, input, () => { a.skill = input.contentHash; if (input.content !== undefined) this.skillTexts.set(input.agentId, input.content); });
    },
  };

  identity = {
    whoami: async (sessionToken: string) => this.sessions[sessionToken] ?? null,
  };

  /** Test helper: the Skill content hash currently deployed on an agent. */
  skillOf(agentId: ExecAgentId): string | undefined {
    return this.agents.get(agentId)?.skill;
  }
}
