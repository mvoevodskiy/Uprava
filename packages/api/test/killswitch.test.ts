import { describe, expect, it } from 'vitest';
import { makeHarness } from './harness';

async function seedCompanyAgentInitiative(h: Awaited<ReturnType<typeof makeHarness>>, owner: string) {
  const co = (await h.call('POST', '/api/v1/companies', {
    token: owner,
    body: { slug: 'killtest-co', name: 'KillTest Co', role: 'operating', monthlyBudgetMinor: 100_000_00 },
  })).json;
  const ag = (await h.call('POST', '/api/v1/agents', {
    token: owner,
    body: { companyId: co.id, roleKey: 'cto', displayName: 'CTO Runner' },
  })).json;
  const ini = (await h.call('POST', '/api/v1/initiatives', {
    token: owner,
    body: { companyId: co.id, type: 'CLIENT_DELIVERY', title: 'Kill Switch Drill' },
  })).json;
  return { co, ag, ini };
}

describe('Kill Switch API (/runs/:id/cancel and /agents/:id/kill)', () => {
  it('cancels an active run, writes audit, and is idempotent on repeat', async () => {
    const h = await makeHarness({ keepRunsActive: true });
    const owner = await h.ownerWeb();
    const { co, ag, ini } = await seedCompanyAgentInitiative(h, owner);
    const observer = await h.observer([co.id]);

    // 401 without token
    const noAuth = await h.call('POST', '/api/v1/runs/run-missing/cancel', { body: {} });
    expect(noAuth.status).toBe(401);

    // 403 for observer
    const obsRes = await h.call('POST', '/api/v1/runs/run-missing/cancel', { token: observer, body: {} });
    expect(obsRes.status).toBe(403);

    // 404 for unknown run
    const missing = await h.call('POST', '/api/v1/runs/run-does-not-exist/cancel', { token: owner, body: {} });
    expect(missing.status).toBe(404);

    // Start a run
    const started = await h.call('POST', '/api/v1/runs', {
      token: owner,
      body: { agentId: ag.id, initiativeId: ini.id, prompt: 'Long-running task' },
    });
    expect(started.status).toBe(201);
    const runId = started.json.runId as string;

    // Cancel the run via Kill Switch
    const cancelled = await h.call('POST', `/api/v1/runs/${runId}/cancel`, {
      token: owner,
      body: { reason: 'operator emergency stop' },
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.json.runId).toBe(runId);
    expect(cancelled.json.status).toBe('cancelled');
    expect(cancelled.json.cancelled).toBe(true);
    expect(cancelled.json.alreadyTerminal).toBe(false);
    expect(typeof cancelled.json.cancelledAt).toBe('string');

    // Run state & events reflect cancellation
    const getRun = await h.call('GET', `/api/v1/runs/${runId}`, { token: owner });
    expect(getRun.status).toBe(200);
    expect(getRun.json.status).toBe('cancelled');
    expect(getRun.json.events.some((e: { type: string }) => e.type === 'RunCancelled')).toBe(true);

    // Second cancel is idempotent (200, alreadyTerminal: true)
    const repeat = await h.call('POST', `/api/v1/runs/${runId}/cancel`, { token: owner, body: {} });
    expect(repeat.status).toBe(200);
    expect(repeat.json.status).toBe('cancelled');
    expect(repeat.json.cancelled).toBe(true);
    expect(repeat.json.alreadyTerminal).toBe(true);

    // Audit log recorded run.cancel
    const audit = await h.call('GET', `/api/v1/audit?objectType=run&objectId=${runId}`, { token: owner });
    expect(audit.status).toBe(200);
    expect(audit.json.items.some((e: { action: string }) => e.action === 'run.cancel')).toBe(true);
  });

  it('kills an agent, revokes all active agent tokens, and enforces auth', async () => {
    const h = await makeHarness();
    const owner = await h.ownerWeb();
    const { ag, ini } = await seedCompanyAgentInitiative(h, owner);

    // Issue agent token and confirm it works
    const tokRes = await h.call('POST', `/api/v1/agents/${ag.id}/token`, { token: owner });
    expect(tokRes.status).toBe(201);
    const agentToken = tokRes.json.token as string;
    const beforeKill = await h.call('GET', `/api/v1/agents/${ag.id}`, { token: agentToken });
    expect(beforeKill.status).toBe(200);

    // Start a run so exec_agent_id is bound
    const started = await h.call('POST', '/api/v1/runs', {
      token: owner,
      body: { agentId: ag.id, initiativeId: ini.id, prompt: 'Work before kill' },
    });
    expect(started.status).toBe(201);

    // 401 without auth, 403 for agent itself, 422 for bad mode
    expect((await h.call('POST', `/api/v1/agents/${ag.id}/kill`, { body: {} })).status).toBe(401);
    expect((await h.call('POST', `/api/v1/agents/${ag.id}/kill`, { token: agentToken, body: {} })).status).toBe(403);
    expect((await h.call('POST', `/api/v1/agents/${ag.id}/kill`, { token: owner, body: { mode: 'explode' } })).status).toBe(422);

    // Kill (pause) agent
    const killed = await h.call('POST', `/api/v1/agents/${ag.id}/kill`, {
      token: owner,
      body: { mode: 'pause', reason: 'runaway loop' },
    });
    expect(killed.status).toBe(200);
    expect(killed.json.agentId).toBe(ag.id);
    expect(killed.json.status).toBe('paused');
    expect(killed.json.revokedTokens).toBe(1);

    // Agent token is now revoked (401)
    const afterKill = await h.call('GET', `/api/v1/agents/${ag.id}`, { token: agentToken });
    expect(afterKill.status).toBe(401);

    // Terminate mode also works and is idempotent on repeat
    const term = await h.call('POST', `/api/v1/agents/${ag.id}/kill`, {
      token: owner,
      body: { mode: 'terminate' },
    });
    expect(term.status).toBe(200);
    expect(term.json.status).toBe('terminated');

    const termAgain = await h.call('POST', `/api/v1/agents/${ag.id}/kill`, {
      token: owner,
      body: { mode: 'pause' },
    });
    expect(termAgain.status).toBe(200);
    expect(termAgain.json.status).toBe('terminated');
  });
});
