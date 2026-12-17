import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export type RunnerAgentStatus = 'active' | 'paused' | 'terminated';
export type RunnerRunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface RunnerCompany {
  id: string;
  name: string;
  description: string;
  budgetMonthlyCents: number | null;
  spentCents: number;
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
  spentCents: number;
  skills: Array<{ documentVersionId: string; contentHash: string; syncedAt: string }>;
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
}

interface PersistedState {
  companies: Record<string, RunnerCompany>;
  agents: Record<string, RunnerAgent>;
  issues: Record<string, RunnerIssue>;
  runs: Record<string, RunnerRun>;
  idempotency: Record<string, { status: number; body: unknown }>;
}

const SAFE_ID = /^[a-zA-Z0-9._-]+$/;

export class RunnerStore {
  private state: PersistedState = {
    companies: {},
    agents: {},
    issues: {},
    runs: {},
    idempotency: {},
  };

  constructor(
    readonly workRoot: string,
    private readonly stateFile?: string,
  ) {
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
      spentCents: 0,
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
      spentCents: 0,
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

  syncSkill(agentId: string, documentVersionId: string, contentHash: string): RunnerAgent | undefined {
    const a = this.state.agents[agentId];
    if (!a) return undefined;
    a.skills.push({ documentVersionId, contentHash, syncedAt: new Date().toISOString() });
    this.flush();
    return a;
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

  /** Creates an isolated per-company/per-run directory under workRoot, guarding against path traversal. */
  ensureRunWorkDir(companyId: string, runId: string): string {
    if (!SAFE_ID.test(companyId) || !SAFE_ID.test(runId)) {
      throw new Error('Invalid companyId or runId for workspace isolation');
    }
    const base = resolve(this.workRoot);
    const dir = resolve(join(base, companyId, runId));
    if (!dir.startsWith(`${base}/`)) {
      throw new Error('Workspace path escaped workRoot');
    }
    mkdirSync(dir, { recursive: true, mode: 0o750 });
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

  listActiveRunsForAgent(agentId: string): RunnerRun[] {
    return Object.values(this.state.runs).filter(
      (r) => r.agentId === agentId && (r.status === 'queued' || r.status === 'running'),
    );
  }

  appendEvent(runId: string, eventType: string, message?: string, payload?: Record<string, unknown>): RunnerEvent | undefined {
    const r = this.state.runs[runId];
    if (!r) return undefined;
    const seq = (r.events.at(-1)?.seq ?? 0) + 1;
    const ev: RunnerEvent = { seq, runId, eventType, message, payload, createdAt: new Date().toISOString() };
    r.events.push(ev);
    r.updatedAt = ev.createdAt;
    if (eventType === 'cost' && typeof payload?.costCents === 'number') {
      const c = this.state.companies[r.companyId];
      const a = this.state.agents[r.agentId];
      if (c) c.spentCents += payload.costCents;
      if (a) a.spentCents += payload.costCents;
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
