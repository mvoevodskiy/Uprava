import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { CompanySecretStore, companyUidGid, safeChown } from './isolation';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export type RunnerAgentStatus = 'active' | 'paused' | 'terminated';
export type RunnerRunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface RunnerCompany {
  id: string;
  name: string;
  description: string;
  budgetMonthlyCents: number | null;
  /** Daily budget (UTC day). null = fall back to the runner default, then unlimited. */
  budgetDailyCents: number | null;
  /** Lifetime spend (all periods), kept for backward compatibility. */
  spentCents: number;
  /** Spend per UTC month, key `YYYY-MM`. */
  spentByMonth: Record<string, number>;
  /** Spend per UTC day, key `YYYY-MM-DD`. */
  spentByDay: Record<string, number>;
  createdAt: string;
}

export interface RunnerAgent {
  id: string;
  companyId: string;
  name: string;
  role: string;
  title: string;
  reportsTo: string | null;
  capabilities: string;
  status: RunnerAgentStatus;
  budgetMonthlyCents: number | null;
  budgetDailyCents: number | null;
  spentCents: number;
  spentByMonth: Record<string, number>;
  spentByDay: Record<string, number>;
  skills: Array<{ documentVersionId: string; contentHash: string; syncedAt: string; content?: string; title?: string; version?: number }>;
  createdAt: string;
}

export interface RunnerIssue {
  id: string;
  companyId: string;
  title: string;
  description: string;
  assigneeAgentId: string | null;
  status: 'open' | 'cancelled' | 'done';
  comments: Array<{ body: string; createdAt: string }>;
  createdAt: string;
}

export interface RunnerEvent {
  seq: number;
  runId: string;
  eventType: string;
  message?: string;
  payload?: Record<string, unknown>;
  createdAt: string;
}

export interface RunnerRun {
  id: string;
  companyId: string;
  agentId: string;
  status: RunnerRunStatus;
  workDir: string;
  payload: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  events: RunnerEvent[];
  recoveryAttempts?: number;
}

interface PersistedState {
  companies: Record<string, RunnerCompany>;
  agents: Record<string, RunnerAgent>;
  issues: Record<string, RunnerIssue>;
  runs: Record<string, RunnerRun>;
  idempotency: Record<string, { status: number; body: unknown }>;
}

const SAFE_ID = /^[a-zA-Z0-9._-]+$/;

export type BudgetPeriod = 'daily' | 'monthly';
export type BudgetScope = 'company' | 'agent';

export interface BudgetViolation {
  error: 'budget_exceeded';
  period: BudgetPeriod;
  scope: BudgetScope;
  limitCents: number;
  spentCents: number;
  /** UTC period key: `YYYY-MM-DD` for daily, `YYYY-MM` for monthly. */
  periodKey: string;
  message: string;
}

export interface RunnerStoreOptions {
  /** Default daily budget applied to companies/agents without their own budgetDailyCents. null = unlimited. */
  defaultDailyBudgetCents?: number | null;
  /** Clock injection for deterministic tests of day/month rollover. */
  now?: () => Date;
  /** Path to the 0600 per-company secrets file (defaults to secrets.json next to stateFile). */
  secretsFile?: string;
}

export function utcMonthKey(d: Date): string {
  return d.toISOString().slice(0, 7);
}

export function utcDayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

type Budgeted = Pick<RunnerCompany, 'spentCents' | 'spentByMonth' | 'spentByDay'>;

/**
 * Fills period buckets for records persisted before period accounting existed.
 * Legacy lifetime spend is attributed to the current period (conservative: it can only block, never under-count).
 */
function normalizeBudgeted(e: Budgeted & { budgetDailyCents?: number | null }, now: Date): void {
  if (e.budgetDailyCents === undefined) e.budgetDailyCents = null;
  if (!e.spentByMonth || typeof e.spentByMonth !== 'object') {
    e.spentByMonth = e.spentCents > 0 ? { [utcMonthKey(now)]: e.spentCents } : {};
  }
  if (!e.spentByDay || typeof e.spentByDay !== 'object') {
    e.spentByDay = e.spentCents > 0 ? { [utcDayKey(now)]: e.spentCents } : {};
  }
}

export class RunnerStore {
  private state: PersistedState = {
    companies: {},
    agents: {},
    issues: {},
    runs: {},
    idempotency: {},
  };

  private readonly defaultDailyBudgetCents: number | null;
  private readonly now: () => Date;
  private readonly secretStore: CompanySecretStore;

  constructor(
    readonly workRoot: string,
    private readonly stateFile?: string,
    options: RunnerStoreOptions = {},
  ) {
    this.defaultDailyBudgetCents = options.defaultDailyBudgetCents ?? null;
    this.now = options.now ?? (() => new Date());
    const resolvedSecretsFile = options.secretsFile ?? (stateFile ? join(dirname(stateFile), 'secrets.json') : join(workRoot, '.secrets.json'));
    this.secretStore = new CompanySecretStore(resolvedSecretsFile);
    mkdirSync(workRoot, { recursive: true });
    if (stateFile) {
      try {
        const raw = readFileSync(stateFile, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        this.state = {
          companies: parsed.companies ?? {},
          agents: parsed.agents ?? {},
          issues: parsed.issues ?? {},
          runs: parsed.runs ?? {},
          idempotency: parsed.idempotency ?? {},
        };
      } catch {
        // Fresh state file on first boot
      }
    }
    const now = this.now();
    for (const c of Object.values(this.state.companies)) normalizeBudgeted(c, now);
    for (const a of Object.values(this.state.agents)) normalizeBudgeted(a, now);
  }

  private flush(): void {
    if (!this.stateFile) return;
    mkdirSync(dirname(this.stateFile), { recursive: true });
    const tmp = `${this.stateFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    renameSync(tmp, this.stateFile);
  }

  getIdempotent(key: string): { status: number; body: unknown } | undefined {
    return this.state.idempotency[key];
  }

  setIdempotent(key: string, status: number, body: unknown): void {
    this.state.idempotency[key] = { status, body };
    this.flush();
  }

  listCompanies(): RunnerCompany[] {
    return Object.values(this.state.companies);
  }

  getCompany(id: string): RunnerCompany | undefined {
    return this.state.companies[id];
  }

  createCompany(name: string, description: string): RunnerCompany {
    const existing = this.listCompanies().find((c) => c.name === name);
    if (existing) return existing;
    const company: RunnerCompany = {
      id: `cmp_${randomUUID().slice(0, 12)}`,
      name,
      description,
      budgetMonthlyCents: null,
      budgetDailyCents: null,
      spentCents: 0,
      spentByMonth: {},
      spentByDay: {},
      createdAt: new Date().toISOString(),
    };
    this.state.companies[company.id] = company;
    this.flush();
    return company;
  }

  setCompanyBudget(companyId: string, cents: number): RunnerCompany | undefined {
    const c = this.state.companies[companyId];
    if (!c) return undefined;
    c.budgetMonthlyCents = cents;
    this.flush();
    return c;
  }

  setCompanyDailyBudget(companyId: string, cents: number | null): RunnerCompany | undefined {
    const c = this.state.companies[companyId];
    if (!c) return undefined;
    c.budgetDailyCents = cents;
    this.flush();
    return c;
  }

  setAgentDailyBudget(agentId: string, cents: number | null): RunnerAgent | undefined {
    const a = this.state.agents[agentId];
    if (!a) return undefined;
    a.budgetDailyCents = cents;
    this.flush();
    return a;
  }

  /** Current period spend snapshot for a company or agent (UTC keys). */
  budgetStatus(target: RunnerCompany | RunnerAgent) {
    const now = this.now();
    const month = utcMonthKey(now);
    const day = utcDayKey(now);
    return {
      month,
      day,
      spentMonthlyCents: target.spentByMonth[month] ?? 0,
      spentDailyCents: target.spentByDay[day] ?? 0,
      budgetMonthlyCents: target.budgetMonthlyCents,
      budgetDailyCents: target.budgetDailyCents ?? this.defaultDailyBudgetCents,
    };
  }

  /**
   * Hard budget gate for new runs. Checks daily limits first, then monthly, company before agent.
   * A limit is exhausted when period spend >= limit (limit 0 blocks immediately).
   */
  checkBudget(company: RunnerCompany, agent: RunnerAgent): BudgetViolation | null {
    const now = this.now();
    const month = utcMonthKey(now);
    const day = utcDayKey(now);
    const checks: Array<{ scope: BudgetScope; e: RunnerCompany | RunnerAgent }> = [
      { scope: 'company', e: company },
      { scope: 'agent', e: agent },
    ];
    for (const { scope, e } of checks) {
      const dailyLimit = e.budgetDailyCents ?? this.defaultDailyBudgetCents;
      const spentDaily = e.spentByDay[day] ?? 0;
      if (dailyLimit !== null && dailyLimit !== undefined && spentDaily >= dailyLimit) {
        return {
          error: 'budget_exceeded', period: 'daily', scope, limitCents: dailyLimit, spentCents: spentDaily, periodKey: day,
          message: `${scope} daily budget exhausted for ${day} (UTC): spent ${spentDaily}c of ${dailyLimit}c`,
        };
      }
    }
    for (const { scope, e } of checks) {
      const spentMonthly = e.spentByMonth[month] ?? 0;
      if (e.budgetMonthlyCents !== null && spentMonthly >= e.budgetMonthlyCents) {
        return {
          error: 'budget_exceeded', period: 'monthly', scope, limitCents: e.budgetMonthlyCents, spentCents: spentMonthly, periodKey: month,
          message: `${scope} monthly budget exhausted for ${month} (UTC): spent ${spentMonthly}c of ${e.budgetMonthlyCents}c`,
        };
      }
    }
    return null;
  }

  listAgents(companyId: string): RunnerAgent[] {
    return Object.values(this.state.agents).filter((a) => a.companyId === companyId);
  }

  getAgent(id: string): RunnerAgent | undefined {
    return this.state.agents[id];
  }

  hireAgent(input: {
    companyId: string;
    name: string;
    role: string;
    title: string;
    reportsTo: string | null;
    capabilities: string;
  }): RunnerAgent {
    const agent: RunnerAgent = {
      id: `agt_${randomUUID().slice(0, 12)}`,
      companyId: input.companyId,
      name: input.name,
      role: input.role,
      title: input.title,
      reportsTo: input.reportsTo,
      capabilities: input.capabilities,
      status: 'active',
      budgetMonthlyCents: null,
      budgetDailyCents: null,
      spentCents: 0,
      spentByMonth: {},
      spentByDay: {},
      skills: [],
      createdAt: new Date().toISOString(),
    };
    this.state.agents[agent.id] = agent;
    this.flush();
    return agent;
  }

  setAgentStatus(agentId: string, status: RunnerAgentStatus): RunnerAgent | undefined {
    const a = this.state.agents[agentId];
    if (!a) return undefined;
    a.status = status;
    this.flush();
    return a;
  }

  setAgentBudget(agentId: string, cents: number): RunnerAgent | undefined {
    const a = this.state.agents[agentId];
    if (!a) return undefined;
    a.budgetMonthlyCents = cents;
    this.flush();
    return a;
  }

  syncSkill(agentId: string, documentVersionId: string, contentHash: string, extra: { content?: string; title?: string; version?: number } = {}): RunnerAgent | undefined {
    const a = this.state.agents[agentId];
    if (!a) return undefined;
    a.skills ??= [];
    a.skills.push({
      documentVersionId, contentHash, syncedAt: new Date().toISOString(),
      ...(typeof extra.content === 'string' ? { content: extra.content } : {}),
      ...(typeof extra.title === 'string' ? { title: extra.title } : {}),
      ...(typeof extra.version === 'number' ? { version: extra.version } : {}),
    });
    this.flush();
    return a;
  }

  /** Latest synced compiled skill of an agent (the active deployed version), if any. */
  activeSkill(agentId: string): { documentVersionId: string; contentHash: string; content?: string; title?: string; version?: number } | undefined {
    const a = this.state.agents[agentId];
    return a?.skills?.length ? a.skills[a.skills.length - 1] : undefined;
  }

  createIssue(input: {
    companyId: string;
    title: string;
    description: string;
    assigneeAgentId: string | null;
  }): RunnerIssue {
    const issue: RunnerIssue = {
      id: `iss_${randomUUID().slice(0, 12)}`,
      companyId: input.companyId,
      title: input.title,
      description: input.description,
      assigneeAgentId: input.assigneeAgentId,
      status: 'open',
      comments: [],
      createdAt: new Date().toISOString(),
    };
    this.state.issues[issue.id] = issue;
    this.flush();
    return issue;
  }

  getIssue(id: string): RunnerIssue | undefined {
    return this.state.issues[id];
  }

  commentIssue(issueId: string, body: string): RunnerIssue | undefined {
    const iss = this.state.issues[issueId];
    if (!iss) return undefined;
    iss.comments.push({ body, createdAt: new Date().toISOString() });
    this.flush();
    return iss;
  }

  updateIssueStatus(issueId: string, status: 'open' | 'cancelled' | 'done'): RunnerIssue | undefined {
    const iss = this.state.issues[issueId];
    if (!iss) return undefined;
    iss.status = status;
    this.flush();
    return iss;
  }

  /** Lists sorted secret key names for a company (never values). */
  listCompanySecretKeys(companyId: string): string[] {
    return this.secretStore.listKeys(companyId);
  }

  /** Internal executor lookup: returns a shallow copy of scoped secrets for companyId only. */
  getCompanySecrets(companyId: string): Record<string, string> {
    return this.secretStore.getSecrets(companyId);
  }

  /** Sets/merges validated secrets for companyId and persists with 0600 permissions. */
  setCompanySecrets(companyId: string, entries: Record<string, string>): string[] {
    return this.secretStore.setSecrets(companyId, entries);
  }

  /** Deletes one secret key for companyId. */
  deleteCompanySecret(companyId: string, key: string): { deleted: boolean; keys: string[] } {
    return this.secretStore.deleteSecret(companyId, key);
  }

  /** Clears all secrets for companyId. */
  clearCompanySecrets(companyId: string): void {
    this.secretStore.clearSecrets(companyId);
  }

  /** Creates the shared per-company workspace directory (<workRoot>/<companyId>/shared) with 0700 mode and company UID/GID. */
  ensureCompanySharedDir(companyId: string): string {
    if (!SAFE_ID.test(companyId)) {
      throw new Error('Invalid companyId for workspace isolation');
    }
    const base = resolve(this.workRoot);
    const companyDir = resolve(join(base, companyId));
    const sharedDir = resolve(join(companyDir, 'shared'));
    if (!companyDir.startsWith(`${base}/`) || !sharedDir.startsWith(`${companyDir}/`)) {
      throw new Error('Workspace path escaped workRoot');
    }
    const { uid, gid } = companyUidGid(companyId);
    mkdirSync(companyDir, { recursive: true, mode: 0o700 });
    chmodSync(companyDir, 0o700);
    safeChown(companyDir, uid, gid);
    mkdirSync(sharedDir, { recursive: true, mode: 0o700 });
    chmodSync(sharedDir, 0o700);
    safeChown(sharedDir, uid, gid);
    return sharedDir;
  }

  /** Creates an isolated per-company/per-run directory under workRoot with 0700 mode and deterministic company UID/GID. */
  ensureRunWorkDir(companyId: string, runId: string): string {
    if (!SAFE_ID.test(companyId) || !SAFE_ID.test(runId)) {
      throw new Error('Invalid companyId or runId for workspace isolation');
    }
    const base = resolve(this.workRoot);
    const companyDir = resolve(join(base, companyId));
    const dir = resolve(join(companyDir, runId));
    if (!companyDir.startsWith(`${base}/`) || !dir.startsWith(`${companyDir}/`)) {
      throw new Error('Workspace path escaped workRoot');
    }
    const { uid, gid } = companyUidGid(companyId);
    mkdirSync(companyDir, { recursive: true, mode: 0o700 });
    chmodSync(companyDir, 0o700);
    safeChown(companyDir, uid, gid);
    this.ensureCompanySharedDir(companyId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    safeChown(dir, uid, gid);
    return dir;
  }

  createRun(companyId: string, agentId: string, payload: Record<string, unknown>): RunnerRun {
    const id = `run_${randomUUID().slice(0, 12)}`;
    const workDir = this.ensureRunWorkDir(companyId, id);
    const now = new Date().toISOString();
    const run: RunnerRun = {
      id,
      companyId,
      agentId,
      status: 'queued',
      workDir,
      payload,
      createdAt: now,
      updatedAt: now,
      events: [{ seq: 1, runId: id, eventType: 'queued', createdAt: now }],
    };
    this.state.runs[id] = run;
    this.flush();
    return run;
  }

  getRun(runId: string): RunnerRun | undefined {
    return this.state.runs[runId];
  }

  listInterruptedRuns(): RunnerRun[] {
    return Object.values(this.state.runs).filter(
      (r) => r.status === 'queued' || r.status === 'running',
    );
  }

  incrementRecoveryAttempts(runId: string): number {
    const r = this.state.runs[runId];
    if (!r) return 0;
    r.recoveryAttempts = (r.recoveryAttempts ?? 0) + 1;
    r.updatedAt = this.now().toISOString();
    this.flush();
    return r.recoveryAttempts;
  }

  updateRunPayload(runId: string, patch: Record<string, unknown>): RunnerRun | undefined {
    const r = this.state.runs[runId];
    if (!r) return undefined;
    r.payload = { ...r.payload, ...patch };
    r.updatedAt = this.now().toISOString();
    this.flush();
    return r;
  }

  listActiveRunsForAgent(agentId: string): RunnerRun[] {
    return Object.values(this.state.runs).filter(
      (r) => r.agentId === agentId && (r.status === 'queued' || r.status === 'running'),
    );
  }

  appendEvent(runId: string, eventType: string, message?: string, payload?: Record<string, unknown>): RunnerEvent | undefined {
    const r = this.state.runs[runId];
    if (!r) return undefined;
    const seq = (r.events.at(-1)?.seq ?? 0) + 1;
    const ev: RunnerEvent = { seq, runId, eventType, message, payload, createdAt: this.now().toISOString() };
    r.events.push(ev);
    r.updatedAt = ev.createdAt;
    if (eventType === 'cost' && typeof payload?.costCents === 'number') {
      const c = this.state.companies[r.companyId];
      const a = this.state.agents[r.agentId];
      const at = new Date(ev.createdAt);
      const month = utcMonthKey(at);
      const day = utcDayKey(at);
      for (const e of [c, a]) {
        if (!e) continue;
        e.spentCents += payload.costCents;
        e.spentByMonth[month] = (e.spentByMonth[month] ?? 0) + payload.costCents;
        e.spentByDay[day] = (e.spentByDay[day] ?? 0) + payload.costCents;
      }
    }
    this.flush();
    return ev;
  }

  setRunStatus(runId: string, status: RunnerRunStatus): RunnerRun | undefined {
    const r = this.state.runs[runId];
    if (!r) return undefined;
    r.status = status;
    r.updatedAt = new Date().toISOString();
    this.flush();
    return r;
  }
}
