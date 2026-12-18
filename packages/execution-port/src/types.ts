/**
 * ExecutionPort contracts (spec v0.5 Δ1).
 * The governance layer talks to the execution layer (Paperclip adapter or own engine)
 * only through these types. Governance keeps `exec*Id` references, never copies.
 */

export type ExecRef<K extends string> = string & { readonly __exec: K };
export type ExecCompanyId = ExecRef<'company'>;
export type ExecAgentId = ExecRef<'agent'>;
export type ExecIssueId = ExecRef<'issue'>;
export type ExecRunId = ExecRef<'run'>;

/** Subscription binding levels; lowest set level wins [v0.4, 06]. */
export type BindingLevel = 'holding' | 'company' | 'project' | 'initiative';
export type Provider = 'claude_code' | 'codex' | 'cursor';

export interface SubscriptionBinding {
  level: BindingLevel;
  provider: Provider;
  /** `cli_subscription` uses the host login; `api_key` references a secret (never the value). */
  login: { kind: 'cli_subscription' } | { kind: 'api_key'; secretRef: string };
}

/** Tools the run may call through the Uprava Tool Gateway. Adapters never widen it. */
export interface ToolPolicy {
  allowedTools: readonly string[];
  deniedTools: readonly string[];
  network: 'none' | 'model_only' | 'allowlist';
  networkAllowlist?: readonly string[];
  /** Max review rounds etc. — values come from settings, not code. */
  maxReviewRounds: number;
  /** Runner never receives DATABASE_URL [v0.4, 09]. Literal type makes it unrepresentable. */
  databaseAccess: false;
}

export interface AgentSpec {
  execAgentId?: ExecAgentId;
  companyRef: ExecCompanyId;
  roleKey: string;
  displayName: string;
  /** Accepted role-document version deployed as the agent's Skill copy. */
  documentVersionId: string;
  documentContentHash: string;
  binding: SubscriptionBinding;
  isTemporary: boolean;
}

export interface RunRequest {
  idempotencyKey: string;
  agent: AgentSpec;
  issueId?: ExecIssueId;
  /** Governance initiative the cost will be attributed to (cost without initiative is not stored). */
  initiativeId: string;
  prompt: string;
  /** Compiled skill text deployed to the agent; the runner adds it to the model system prompt. */
  compiledSkill?: string;
  skillTitle?: string;
  skillVersion?: number;
  toolPolicy: ToolPolicy;
  budgetUsdCents?: number;
  wallClockLimitSeconds: number;
}

interface RunEventBase {
  runId: ExecRunId;
  /** Monotonic per run; governance dedupes on (runId, seq). */
  seq: number;
  at: string; // ISO-8601 with offset
}

export type RunEvent =
  | (RunEventBase & { type: 'RunQueued' })
  | (RunEventBase & { type: 'RunStarted' })
  | (RunEventBase & { type: 'Transcript'; chunk: string })
  | (RunEventBase & { type: 'ToolCall'; tool: string; allowed: boolean; phase?: 'call' | 'result' | 'fallback'; success?: boolean; summary?: string })
  | (RunEventBase & { type: 'CostEvent'; costEventId: string; usdMicros: number; tokensIn: number; tokensOut: number })
  | (RunEventBase & { type: 'BudgetWarn'; percent: number })
  | (RunEventBase & { type: 'BudgetPause' })
  | (RunEventBase & { type: 'RunFinished'; summary: string })
  | (RunEventBase & { type: 'RunFailed'; reason: string; retryable: boolean })
  | (RunEventBase & { type: 'RunCancelled' });

export type RunStatus = 'queued' | 'running' | 'finished' | 'failed' | 'cancelled';

export interface RunHandle {
  runId: ExecRunId;
  status: RunStatus;
  /** true when the same idempotency key was already used (no second effect). */
  deduplicated: boolean;
}

export type AgentStatus = 'active' | 'paused' | 'terminated';

export interface IssueSpec {
  idempotencyKey: string;
  companyRef: ExecCompanyId;
  title: string;
  body: string;
  assignee?: ExecAgentId;
  executionPolicy?: { reviewerRoleKey?: string; requireApproval: boolean; maxRounds: number };
}

export interface Identity {
  personRef: string;
  displayName: string;
}

export class ExecutionPortError extends Error {
  constructor(
    readonly code:
      | 'not_found'
      | 'idempotency_conflict'
      | 'policy_widening'
      | 'invalid_state'
      | 'unavailable'
      | 'unauthorized'
      | 'timeout'
      | 'isolation_violation',
    message: string,
  ) {
    super(message);
    this.name = 'ExecutionPortError';
  }
}
