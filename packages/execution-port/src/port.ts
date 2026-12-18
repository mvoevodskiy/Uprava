import type {
  AgentSpec, AgentStatus, ExecAgentId, ExecCompanyId, ExecIssueId, ExecRunId,
  Identity, IssueSpec, RunEvent, RunHandle, RunRequest,
} from './types';

/**
 * The single seam between governance and execution (v0.5 Δ1).
 * Every mutating command takes an idempotency key; a repeat has no second effect.
 */
export interface ExecutionPort {
  readonly adapterName: string;
  readonly adapterVersion: string;

  health(): Promise<{ ok: boolean; detail?: string }>;

  company: {
    ensure(input: { idempotencyKey: string; slug: string; name: string }): Promise<ExecCompanyId>;
  };

  agent: {
    hire(input: { idempotencyKey: string; spec: AgentSpec; reportsTo?: ExecAgentId }): Promise<ExecAgentId>;
    setStatus(input: { idempotencyKey: string; agentId: ExecAgentId; status: AgentStatus }): Promise<void>;
    tree(companyRef: ExecCompanyId): Promise<Array<{ agentId: ExecAgentId; roleKey: string; reportsTo?: ExecAgentId; status: AgentStatus }>>;
  };

  issue: {
    create(spec: IssueSpec): Promise<ExecIssueId>;
    comment(input: { idempotencyKey: string; issueId: ExecIssueId; body: string }): Promise<void>;
    cancel(input: { idempotencyKey: string; issueId: ExecIssueId }): Promise<void>;
  };

  run: {
    start(req: RunRequest): Promise<RunHandle>;
    get(runId: ExecRunId): Promise<RunHandle>;
    cancel(input: { idempotencyKey: string; runId: ExecRunId }): Promise<void>;
    /** Ordered events after `afterSeq` (exclusive). At-least-once delivery. */
    events(runId: ExecRunId, afterSeq?: number): Promise<RunEvent[]>;
  };

  budget: {
    set(input: { idempotencyKey: string; scope: { companyRef: ExecCompanyId; agentId?: ExecAgentId }; usdCents: number }): Promise<void>;
  };

  skill: {
    /** Deploys a compiled skill version; `content` carries the compiled text so the runner can put it into the model prompt. */
    deploy(input: { idempotencyKey: string; agentId: ExecAgentId; documentVersionId: string; contentHash: string; content?: string; title?: string; version?: number }): Promise<void>;
  };

  identity: {
    whoami(sessionToken: string): Promise<Identity | null>;
  };
}

/** Adapter factory contract: Paperclip (pinned) or own engine implement this. */
export interface ExecutionAdapterFactory<Config> {
  readonly name: string;
  create(config: Config): ExecutionPort;
}
