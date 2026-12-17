import { describe, expect, it } from 'vitest';
import { makeHarness, type Harness } from './harness';
import { HeartbeatScheduler } from '../src/heartbeat';

let seq = 0;
async function seed(h: Harness, owner: string) {
  seq += 1;
  const co = (await h.call('POST', '/api/v1/companies', {
    token: owner,
    body: { slug: `hb-co-${seq}`, name: `Heartbeat Co ${seq}`, role: 'operating', monthlyBudgetMinor: 100_000_00 },
  })).json;
  const ag = (await h.call('POST', '/api/v1/agents', {
    token: owner,
    body: { companyId: co.id, roleKey: 'cto', displayName: `HB CTO ${seq}` },
  })).json;
  const ini = (await h.call('POST', '/api/v1/initiatives', {
    token: owner,
    body: { companyId: co.id, type: 'INTERNAL_CAPABILITY', title: `HB initiative ${seq}` },
  })).json;
  return { co, ag, ini };
}

const schedulerFor = (h: Harness) => new HeartbeatScheduler({ db: h.db, exec: h.exec } as never, () => new Date(Date.now()));

async function auditActions(h: Harness, agentId: string) {
  const rows = await h.db.query<{ action: string; payload: Record<string, unknown>; actor_kind: string }>(
    `SELECT action, payload, actor_kind FROM audit_log WHERE (object_type = 'agent' AND object_id = $1) OR (action = 'run.start' AND payload->>'agentId' = $1) ORDER BY id`, [agentId]);
  return rows;
}

async function heartbeatRuns(h: Harness, owner: string, agentId: string) {
  const runs = (await h.call('GET', '/api/v1/runs', { token: owner })).json.items as Array<{ runId: string; agentId: string; status: string }>;
  return runs.filter((r) => r.agentId === agentId);
}

describe('Heartbeat / Scheduler (ROADMAP 3.3)', () => {
  it('configures heartbeat via PATCH, returns fields in GET /agents, validates and requires owner', async () => {
    const h = await makeHarness();
    const owner = await h.ownerWeb();
    const { co, ag } = await seed(h, owner);
    const observer = await h.observer([co.id]);

    const before = (await h.call('GET', `/api/v1/agents/${ag.id}`, { token: owner })).json;
    expect(before).toMatchObject({ heartbeatEnabled: false, heartbeatIntervalSeconds: 3600, nextHeartbeatAt: null });

    expect((await h.call('PATCH', `/api/v1/agents/${ag.id}/heartbeat`, { body: { heartbeatEnabled: true } })).status).toBe(401);
    expect((await h.call('PATCH', `/api/v1/agents/${ag.id}/heartbeat`, { token: observer, body: { heartbeatEnabled: true } })).status).toBe(403);
    expect((await h.call('PATCH', `/api/v1/agents/${ag.id}/heartbeat`, { token: owner, body: { heartbeatIntervalSeconds: 5 } })).status).toBe(422);
    expect((await h.call('PATCH', `/api/v1/agents/${ag.id}/heartbeat`, { token: owner, body: { heartbeatEnabled: 'yes' } })).status).toBe(422);
    expect((await h.call('PATCH', `/api/v1/agents/${ag.id}/heartbeat`, { token: owner, body: {} })).status).toBe(422);

    const on = await h.call('PATCH', `/api/v1/agents/${ag.id}/heartbeat`, {
      token: owner, body: { heartbeatEnabled: true, heartbeatIntervalSeconds: 15, heartbeatPrompt: 'Check the backlog' },
    });
    expect(on.status).toBe(200);
    expect(on.json).toMatchObject({ heartbeatEnabled: true, heartbeatIntervalSeconds: 15, heartbeatPrompt: 'Check the backlog' });
    expect(new Date(on.json.nextHeartbeatAt).getTime()).toBeGreaterThan(Date.now() + 10_000);

    // same settings through PATCH /agents/:id
    const viaAgent = await h.call('PATCH', `/api/v1/agents/${ag.id}`, { token: owner, body: { heartbeatIntervalSeconds: 30 } });
    expect(viaAgent.status).toBe(200);
    expect(viaAgent.json).toMatchObject({ heartbeatEnabled: true, heartbeatIntervalSeconds: 30 });

    const list = (await h.call('GET', '/api/v1/agents', { token: owner })).json.items.find((a: { id: string }) => a.id === ag.id);
    expect(list).toMatchObject({ heartbeatEnabled: true, heartbeatIntervalSeconds: 30 });
    const hb = await h.call('GET', `/api/v1/agents/${ag.id}/heartbeat`, { token: observer });
    expect(hb.status).toBe(200);
    expect(hb.json.heartbeatEnabled).toBe(true);

    const off = await h.call('PATCH', `/api/v1/agents/${ag.id}/heartbeat`, { token: owner, body: { heartbeatEnabled: false } });
    expect(off.json).toMatchObject({ heartbeatEnabled: false, nextHeartbeatAt: null });
    const audits = await auditActions(h, ag.id);
    expect(audits.filter((a) => a.action === 'agent.heartbeat.configure').length).toBe(3);
  });

  it('tick() starts a run for a due active agent, records audit with trigger=heartbeat, and reschedules', async () => {
    const h = await makeHarness();
    const owner = await h.ownerWeb();
    const { ag } = await seed(h, owner);
    const sched = schedulerFor(h);

    await h.call('PATCH', `/api/v1/agents/${ag.id}/heartbeat`, { token: owner, body: { heartbeatEnabled: true, heartbeatIntervalSeconds: 60 } });
    expect(await sched.tick()).toEqual([]); // not due yet

    await h.db.query(`UPDATE agents SET next_heartbeat_at = now() - interval '1 second' WHERE id = $1`, [ag.id]);
    const out = await sched.tick();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ agentId: ag.id, result: 'started' });
    const runId = (out[0] as { runId: string }).runId;

    const runs = await heartbeatRuns(h, owner, ag.id);
    expect(runs.map((r) => r.runId)).toContain(runId);
    expect((await h.call('GET', `/api/v1/runs/${runId}`, { token: owner })).json.status).toBe('finished');

    const audits = await auditActions(h, ag.id);
    const start = audits.find((a) => a.action === 'run.start');
    expect(start?.payload).toMatchObject({ trigger: 'heartbeat', agentId: ag.id });
    expect(start?.actor_kind).toBe('system');
    expect(audits.find((a) => a.action === 'agent.heartbeat.triggered')?.payload).toMatchObject({ trigger: 'schedule', runId });

    const after = (await h.call('GET', `/api/v1/agents/${ag.id}/heartbeat`, { token: owner })).json;
    expect(after.heartbeatLastRunId).toBe(runId);
    expect(after.heartbeatLastResult).toBe('started');
    expect(new Date(after.nextHeartbeatAt).getTime()).toBeGreaterThan(Date.now() + 30_000);
    expect(await sched.tick()).toEqual([]); // rescheduled, not due
  });

  it('skips the tick when the agent already has an active run (overlap protection)', async () => {
    const h = await makeHarness({ keepRunsActive: true });
    const owner = await h.ownerWeb();
    const { ag, ini } = await seed(h, owner);
    const sched = schedulerFor(h);

    const manual = await h.call('POST', '/api/v1/runs', { token: owner, body: { agentId: ag.id, initiativeId: ini.id, prompt: 'long task' } });
    expect(manual.status).toBe(201);
    await h.call('PATCH', `/api/v1/agents/${ag.id}/heartbeat`, { token: owner, body: { heartbeatEnabled: true, heartbeatIntervalSeconds: 15 } });
    await h.db.query(`UPDATE agents SET next_heartbeat_at = now() - interval '1 second' WHERE id = $1`, [ag.id]);

    const out = await sched.tick();
    expect(out).toEqual([{ agentId: ag.id, result: 'skipped', reason: 'overlap', activeRunId: manual.json.runId }]);
    expect(await heartbeatRuns(h, owner, ag.id)).toHaveLength(1);
    const audits = await auditActions(h, ag.id);
    expect(audits.filter((a) => a.action === 'agent.heartbeat.skipped')).toHaveLength(1);
    // slot moved forward: immediate next tick does not spam
    expect(await sched.tick()).toEqual([]);

    // manual trigger during an active run -> 409
    const trig = await h.call('POST', `/api/v1/agents/${ag.id}/heartbeat`, { token: owner, body: {} });
    expect(trig.status).toBe(409);
    expect(trig.json.error.code).toBe('heartbeat.overlap');

    // after the run is cancelled, the next due tick starts a heartbeat run
    await h.call('POST', `/api/v1/runs/${manual.json.runId}/cancel`, { token: owner, body: {} });
    await h.db.query(`UPDATE agents SET next_heartbeat_at = now() - interval '1 second' WHERE id = $1`, [ag.id]);
    const next = await sched.tick();
    expect(next[0]).toMatchObject({ result: 'started' });
  });

  it('does not start paused or terminated agents (Kill Switch) and rejects manual trigger with 409', async () => {
    const h = await makeHarness();
    const owner = await h.ownerWeb();
    const paused = (await seed(h, owner)).ag;
    const killed = (await seed(h, owner)).ag;
    const sched = schedulerFor(h);
    for (const a of [paused, killed]) {
      await h.call('PATCH', `/api/v1/agents/${a.id}/heartbeat`, { token: owner, body: { heartbeatEnabled: true, heartbeatIntervalSeconds: 15 } });
    }
    await h.call('POST', `/api/v1/agents/${paused.id}/kill`, { token: owner, body: { mode: 'pause' } });
    await h.call('POST', `/api/v1/agents/${killed.id}/kill`, { token: owner, body: { mode: 'terminate' } });
    await h.db.query(`UPDATE agents SET next_heartbeat_at = now() - interval '1 second' WHERE id = ANY($1::uuid[])`, [[paused.id, killed.id]]);

    expect(await sched.tick()).toEqual([]);
    expect(await heartbeatRuns(h, owner, paused.id)).toHaveLength(0);
    expect(await heartbeatRuns(h, owner, killed.id)).toHaveLength(0);
    expect((await h.call('GET', `/api/v1/agents/${killed.id}/heartbeat`, { token: owner })).json.heartbeatEnabled).toBe(false);

    for (const a of [paused, killed]) {
      const r = await h.call('POST', `/api/v1/agents/${a.id}/heartbeat`, { token: owner, body: {} });
      expect(r.status).toBe(409);
      expect(r.json.error.code).toBe('agent.not_active');
    }
    // resumed agent is picked up again by the schedule
    await h.call('PATCH', `/api/v1/agents/${paused.id}`, { token: owner, body: { status: 'active' } });
    await h.db.query(`UPDATE agents SET next_heartbeat_at = now() - interval '1 second' WHERE id = $1`, [paused.id]);
    expect((await sched.tick())[0]).toMatchObject({ agentId: paused.id, result: 'started' });
  });

  it('records runtime / budget refusal in audit without breaking the scheduler loop', async () => {
    const h = await makeHarness();
    const owner = await h.ownerWeb();
    const bad = (await seed(h, owner)).ag;
    const good = (await seed(h, owner)).ag;
    const sched = schedulerFor(h);
    for (const a of [bad, good]) {
      await h.call('PATCH', `/api/v1/agents/${a.id}/heartbeat`, { token: owner, body: { heartbeatEnabled: true, heartbeatIntervalSeconds: 15 } });
    }
    const original = h.exec.run.start;
    h.exec.run.start = async (req) => {
      if (req.agent.displayName === bad.display_name) throw new Error('POST /api/agents/x/wakeup: 402 {"error":"budget_exceeded","period":"daily"}');
      return original(req);
    };
    await h.db.query(`UPDATE agents SET next_heartbeat_at = now() - interval '2 second' WHERE id = $1`, [bad.id]);
    await h.db.query(`UPDATE agents SET next_heartbeat_at = now() - interval '1 second' WHERE id = $1`, [good.id]);

    const out = await sched.tick();
    expect(out.find((o) => o.agentId === bad.id)).toMatchObject({ result: 'failed', budgetExceeded: true });
    expect(out.find((o) => o.agentId === good.id)).toMatchObject({ result: 'started' });
    h.exec.run.start = original;

    const audits = await auditActions(h, bad.id);
    const rej = audits.find((a) => a.action === 'agent.heartbeat.rejected');
    expect(rej?.payload).toMatchObject({ budgetExceeded: true, trigger: 'schedule' });
    const hb = (await h.call('GET', `/api/v1/agents/${bad.id}/heartbeat`, { token: owner })).json;
    expect(hb.heartbeatLastResult).toBe('rejected_budget');
    expect(new Date(hb.nextHeartbeatAt).getTime()).toBeGreaterThan(Date.now());

    // manual trigger surfaces the refusal as 409 budget_exceeded
    h.exec.run.start = async () => { throw new Error('budget_exceeded monthly'); };
    const m = await h.call('POST', `/api/v1/agents/${bad.id}/heartbeat`, { token: owner, body: {} });
    expect(m.status).toBe(409);
    expect(m.json.error.code).toBe('heartbeat.budget_exceeded');
    h.exec.run.start = original;
  });

  it('manual trigger starts a heartbeat run for the owner and writes audit', async () => {
    const h = await makeHarness();
    const owner = await h.ownerWeb();
    const { co, ag } = await seed(h, owner);
    const observer = await h.observer([co.id]);
    expect((await h.call('POST', `/api/v1/agents/${ag.id}/heartbeat`, { token: observer, body: {} })).status).toBe(403);
    expect((await h.call('POST', `/api/v1/agents/00000000-0000-0000-0000-000000000000/heartbeat`, { token: owner, body: {} })).status).toBe(404);

    const r = await h.call('POST', `/api/v1/agents/${ag.id}/heartbeat`, { token: owner, body: {} });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ agentId: ag.id, result: 'started' });
    const audits = await auditActions(h, ag.id);
    expect(audits.find((a) => a.action === 'run.start')?.payload).toMatchObject({ trigger: 'heartbeat_manual' });
    expect(audits.find((a) => a.action === 'agent.heartbeat.triggered')?.payload).toMatchObject({ trigger: 'manual', runId: r.json.runId });
    // manual trigger on disabled heartbeat does not enable the schedule
    expect((await h.call('GET', `/api/v1/agents/${ag.id}/heartbeat`, { token: owner })).json).toMatchObject({ heartbeatEnabled: false, nextHeartbeatAt: null });
  });

  it('migration 009 is idempotent', async () => {
    const h = await makeHarness();
    const { readFileSync } = await import('node:fs');
    const sql = readFileSync(new URL('../../../db/migrations/009_agent_heartbeat.sql', import.meta.url), 'utf8');
    await h.db.exec(sql);
    await h.db.exec(sql);
    const cols = await h.db.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'agents' AND column_name LIKE '%heartbeat%'`);
    expect(cols.length).toBeGreaterThanOrEqual(5);
  });
});
