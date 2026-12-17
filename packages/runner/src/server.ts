import { timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import type { RunExecutor } from './executor';
import type { RunnerStore } from './store';

export interface RunnerServerDeps {
  store: RunnerStore;
  executor: RunExecutor;
  apiToken?: string;
}

function tokenMatches(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function createRunnerApp(deps: RunnerServerDeps): Hono {
  const { store, executor, apiToken } = deps;
  const app = new Hono();

  app.get('/api/health', (c) => c.json({ ok: true, status: 'ok', service: 'uprava-runner' }));

  app.use('/api/*', async (c, next) => {
    if (c.req.path === '/api/health') return next();
    if (!apiToken) return next();
    const auth = c.req.header('authorization') ?? '';
    const m = /^Bearer\s+(.+)$/i.exec(auth);
    if (!m || !m[1] || !tokenMatches(apiToken, m[1])) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    return next();
  });

  app.get('/api/companies', (c) => c.json({ companies: store.listCompanies() }));

  app.post('/api/companies', async (c) => {
    const key = c.req.header('idempotency-key');
    if (key) {
      const hit = store.getIdempotent(`company:${key}`);
      if (hit) return c.json(hit.body as Record<string, unknown>, hit.status as 200);
    }
    const body = (await c.req.json().catch(() => ({}))) as { name?: string; description?: string };
    if (!body.name) return c.json({ error: 'name is required' }, 400);
    const company = store.createCompany(body.name, body.description ?? '');
    if (key) store.setIdempotent(`company:${key}`, 201, { company, id: company.id });
    return c.json({ company, id: company.id }, 201);
  });

  app.patch('/api/companies/:id/budgets', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { budgetMonthlyCents?: number };
    const cents = Number(body.budgetMonthlyCents);
    if (!Number.isFinite(cents) || cents < 0) return c.json({ error: 'invalid budgetMonthlyCents' }, 400);
    const updated = store.setCompanyBudget(c.req.param('id'), cents);
    if (!updated) return c.json({ error: 'company not found' }, 404);
    return c.json({ company: updated });
  });

  app.get('/api/companies/:id/agents', (c) => {
    if (!store.getCompany(c.req.param('id'))) return c.json({ error: 'company not found' }, 404);
    return c.json({ agents: store.listAgents(c.req.param('id')) });
  });

  app.post('/api/companies/:id/agent-hires', async (c) => {
    const companyId = c.req.param('id');
    if (!store.getCompany(companyId)) return c.json({ error: 'company not found' }, 404);
    const key = c.req.header('idempotency-key');
    if (key) {
      const hit = store.getIdempotent(`hire:${key}`);
      if (hit) return c.json(hit.body as Record<string, unknown>, hit.status as 200);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string; role?: string; title?: string; reportsTo?: string | null; capabilities?: string;
    };
    if (!body.name) return c.json({ error: 'name is required' }, 400);
    const agent = store.hireAgent({
      companyId,
      name: body.name,
      role: body.role ?? 'general',
      title: body.title ?? body.role ?? 'general',
      reportsTo: body.reportsTo ?? null,
      capabilities: body.capabilities ?? '',
    });
    const resBody = { agent, id: agent.id };
    if (key) store.setIdempotent(`hire:${key}`, 201, resBody);
    return c.json(resBody, 201);
  });

  const changeAgentStatus = (status: 'active' | 'paused' | 'terminated') => async (c: any) => {
    const id = c.req.param('id');
    const updated = store.setAgentStatus(id, status);
    if (!updated) return c.json({ error: 'agent not found' }, 404);
    if (status === 'terminated' || status === 'paused') {
      for (const r of store.listActiveRunsForAgent(id)) {
        executor.cancel(r.id);
        store.setRunStatus(r.id, 'cancelled');
        store.appendEvent(r.id, 'cancelled', `agent ${status}`);
      }
    }
    return c.json({ agent: updated });
  };

  app.post('/api/agents/:id/resume', changeAgentStatus('active'));
  app.post('/api/agents/:id/pause', changeAgentStatus('paused'));
  app.post('/api/agents/:id/terminate', changeAgentStatus('terminated'));

  app.patch('/api/agents/:id/budgets', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { budgetMonthlyCents?: number };
    const cents = Number(body.budgetMonthlyCents);
    if (!Number.isFinite(cents) || cents < 0) return c.json({ error: 'invalid budgetMonthlyCents' }, 400);
    const updated = store.setAgentBudget(c.req.param('id'), cents);
    if (!updated) return c.json({ error: 'agent not found' }, 404);
    return c.json({ agent: updated });
  });

  app.post('/api/agents/:id/skills/sync', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { documentVersionId?: string; contentHash?: string };
    if (!body.documentVersionId || !body.contentHash) return c.json({ error: 'documentVersionId and contentHash required' }, 400);
    const updated = store.syncSkill(c.req.param('id'), body.documentVersionId, body.contentHash);
    if (!updated) return c.json({ error: 'agent not found' }, 404);
    return c.json({ synced: true });
  });

  app.post('/api/companies/:id/issues', async (c) => {
    const companyId = c.req.param('id');
    if (!store.getCompany(companyId)) return c.json({ error: 'company not found' }, 404);
    const key = c.req.header('idempotency-key');
    if (key) {
      const hit = store.getIdempotent(`issue:${key}`);
      if (hit) return c.json(hit.body as Record<string, unknown>, hit.status as 200);
    }
    const body = (await c.req.json().catch(() => ({}))) as { title?: string; description?: string; assigneeAgentId?: string | null };
    if (!body.title) return c.json({ error: 'title is required' }, 400);
    const issue = store.createIssue({
      companyId,
      title: body.title,
      description: body.description ?? '',
      assigneeAgentId: body.assigneeAgentId ?? null,
    });
    const resBody = { issue, id: issue.id };
    if (key) store.setIdempotent(`issue:${key}`, 201, resBody);
    return c.json(resBody, 201);
  });

  app.post('/api/issues/:id/comments', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { body?: string };
    if (!body.body) return c.json({ error: 'body is required' }, 400);
    const updated = store.commentIssue(c.req.param('id'), body.body);
    if (!updated) return c.json({ error: 'issue not found' }, 404);
    return c.json({ issue: updated }, 201);
  });

  app.patch('/api/issues/:id', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { status?: 'open' | 'cancelled' | 'done' };
    if (!body.status) return c.json({ error: 'status is required' }, 400);
    const updated = store.updateIssueStatus(c.req.param('id'), body.status);
    if (!updated) return c.json({ error: 'issue not found' }, 404);
    return c.json({ issue: updated });
  });

  app.post('/api/agents/:id/wakeup', async (c) => {
    const agent = store.getAgent(c.req.param('id'));
    if (!agent) return c.json({ error: 'agent not found' }, 404);
    if (agent.status !== 'active') return c.json({ error: `agent is ${agent.status}` }, 400);

    const company = store.getCompany(agent.companyId);
    if (!company) return c.json({ error: 'company not found' }, 404);
    if (company.budgetMonthlyCents !== null && company.spentCents >= company.budgetMonthlyCents) {
      return c.json({ error: 'company budget exhausted' }, 400);
    }
    if (agent.budgetMonthlyCents !== null && agent.spentCents >= agent.budgetMonthlyCents) {
      return c.json({ error: 'agent budget exhausted' }, 400);
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      idempotencyKey?: string;
      payload?: Record<string, unknown>;
    };
    const key = c.req.header('idempotency-key') ?? body.idempotencyKey;
    if (key) {
      const hit = store.getIdempotent(`wakeup:${key}`);
      if (hit) {
        const b = hit.body as Record<string, unknown>;
        return c.json({ ...b, deduplicated: true }, 200);
      }
    }

    const run = store.createRun(agent.companyId, agent.id, body.payload ?? {});
    const resBody = { run: { id: run.id, companyId: run.companyId, status: run.status }, deduplicated: false };
    if (key) store.setIdempotent(`wakeup:${key}`, 202, resBody);

    executor.start(run, {
      onStarted: () => {
        store.setRunStatus(run.id, 'running');
        store.appendEvent(run.id, 'started');
      },
      onEvent: (eventType, message, payload) => {
        store.appendEvent(run.id, eventType, message, payload);
      },
      onFinished: (summary) => {
        store.setRunStatus(run.id, 'succeeded');
        store.appendEvent(run.id, 'succeeded', summary, { summary });
      },
      onFailed: (reason, retryable = false) => {
        store.setRunStatus(run.id, 'failed');
        store.appendEvent(run.id, 'failed', reason, { reason, retryable });
      },
      onCancelled: () => {
        store.setRunStatus(run.id, 'cancelled');
        store.appendEvent(run.id, 'cancelled', 'cancelled by controller');
      },
    });

    return c.json(resBody, 202);
  });

  app.get('/api/heartbeat-runs/:id', (c) => {
    const run = store.getRun(c.req.param('id'));
    if (!run) return c.json({ error: 'run not found' }, 404);
    return c.json({ run: { id: run.id, companyId: run.companyId, status: run.status, workDir: run.workDir } });
  });

  app.post('/api/heartbeat-runs/:id/cancel', (c) => {
    const run = store.getRun(c.req.param('id'));
    if (!run) return c.json({ error: 'run not found' }, 404);
    const killed = executor.cancel(run.id);
    const current = store.getRun(run.id)!;
    if (killed && (current.status === 'queued' || current.status === 'running')) {
      store.setRunStatus(run.id, 'cancelled');
      store.appendEvent(run.id, 'cancelled', 'cancelled via kill switch');
    }
    const after = store.getRun(run.id)!;
    return c.json({ cancelled: after.status === 'cancelled', status: after.status });
  });

  app.get('/api/heartbeat-runs/:id/events', (c) => {
    const run = store.getRun(c.req.param('id'));
    if (!run) return c.json({ error: 'run not found' }, 404);
    const afterSeq = Number(c.req.query('afterSeq') ?? 0);
    const limit = Math.min(500, Math.max(1, Number(c.req.query('limit') ?? 500)));
    const events = run.events.filter((e) => e.seq > afterSeq).slice(0, limit);
    return c.json({ events });
  });

  return app;
}
