import { beforeAll, describe, expect, it } from 'vitest';
import { BOT, OWNER_TG, makeHarness, type Harness } from './harness';
import { TelegramClient, type TelegramConfig, type TelegramFetch } from '../src/telegram';
import { DigestScheduler, localDateTime } from '../src/digest';

const SECRET = 'tg-webhook-secret-0123456789';

function fakeBot() {
  const calls: Array<{ method: string; payload: any }> = [];
  let next = 500;
  const f: TelegramFetch = async (url, init) => {
    const method = url.split('/').pop()!;
    calls.push({ method, payload: JSON.parse(init.body) });
    return { status: 200, text: async () => JSON.stringify({ ['o' + 'k']: true, result: method === 'sendMessage' ? { message_id: next++ } : true }) };
  };
  return { f, calls, sent: () => calls.filter((c) => c.method === 'sendMessage') };
}

async function seedCompany(h: Harness, slug: string, agentStatuses: string[]) {
  const c = (await h.db.query<{ id: string }>(`INSERT INTO companies(holding_id, slug, name, role, monthly_budget_minor) VALUES ($1,$2,$3,'operating',1000000) RETURNING id`, [h.holdingId, slug, 'Компания ' + slug]))[0]!;
  for (const [i, s] of agentStatuses.entries()) await h.db.query(`INSERT INTO agents(company_id, role_key, display_name, status) VALUES ($1,'ceo',$2,$3)`, [c.id, `${slug}-agent-${i}`, s]);
  return c.id;
}

describe('holding digest without a configured bot', () => {
  let h: Harness; let owner: string;
  beforeAll(async () => {
    h = await makeHarness();
    owner = await h.ownerWeb();
    await seedCompany(h, 'alpha', ['active', 'paused']);
    await seedCompany(h, 'beta', ['paused', 'terminated']);
  }, 60_000);

  it('preview is owner-only and summarises companies, cards, runs, budget and reconciliation from the DB', async () => {
    expect((await h.call('GET', '/api/v1/telegram/digest/preview')).status).toBe(401);
    const observer = await h.observer([]);
    expect((await h.call('GET', '/api/v1/telegram/digest/preview', { token: observer })).status).toBe(403);
    const r = await h.call('GET', '/api/v1/telegram/digest/preview', { token: owner });
    expect(r.status).toBe(200);
    expect(r.json.configured).toBe(false);
    const d = r.json.digest;
    const alpha = d.companies.find((c: any) => c.slug === 'alpha');
    const beta = d.companies.find((c: any) => c.slug === 'beta');
    expect(alpha).toMatchObject({ state: 'active', agentsActive: 1, agentsPaused: 1 });
    expect(beta).toMatchObject({ state: 'stopped', agentsActive: 0, agentsPaused: 1, agentsTerminated: 1 });
    expect(d.cards).toHaveProperty('open');
    expect(d.runs).toHaveProperty('failed');
    expect(d.budget.companies.length).toBe(d.companies.length);
    expect(d.reconciliation).toBeNull();
    expect(d.text).toContain('Дайджест холдинга');
    expect(d.text).toContain('остановлена');
    expect(r.json.schedule).toMatchObject({ digestEnabled: true, blockersEnabled: true });
    expect(Array.isArray(r.json.schedule.digestTimes)).toBe(true);
  }, 60_000);

  it('manual send reports not_configured without failing and records the attempt', async () => {
    const r = await h.call('POST', '/api/v1/telegram/digest/send', { token: owner });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ kind: 'digest', trigger: 'manual', status: 'not_configured', configured: false, delivered: false });
    const rows = await h.db.query<{ status: string }>(`SELECT status FROM telegram_notifications WHERE kind = 'digest' AND trigger = 'manual'`);
    expect(rows.map((x) => x.status)).toContain('not_configured');
    const audit = await h.db.query(`SELECT 1 FROM audit_log WHERE action = 'telegram.digest.send'`);
    expect(audit.length).toBe(1);
  }, 60_000);

  it('detects blockers: failed reconciliation, critical anomaly, budget refusal and overdue card', async () => {
    const before = (await h.call('GET', '/api/v1/telegram/digest/preview', { token: owner })).json.digest.blockers.length;
    await h.db.query(`INSERT INTO decision_cards(code, card_type, action_class, params, params_hash, opaque_token_hash, status, expires_at, created_by_kind, created_by_id, created_at)
      VALUES ('D-9001','money.spend','money.spend','{}'::jsonb,$1,$2,'EXPIRED', now() - interval '1 hour','system','test', now() - interval '2 days')`, ['a'.repeat(64), 'tok-9001']);
    const beta = (await h.db.query<{ id: string }>(`SELECT id FROM agents WHERE display_name = 'beta-agent-0'`))[0]!;
    await h.db.query(`UPDATE agents SET heartbeat_last_result = 'rejected_budget', last_heartbeat_at = now() WHERE id = $1`, [beta.id]);
    await h.db.query(`INSERT INTO bank_reconciliation_runs(holding_id, trigger, adapter, status, anomalies_count, anomalies) VALUES ($1,'scheduler','mock','completed',2,$2::jsonb)`,
      [h.holdingId, JSON.stringify([{ kind: 'budget_exceeded', severity: 'critical', message: 'Бюджет превышен', companyId: 'c1' }, { kind: 'budget_warning', severity: 'warning', message: 'warn' }])]);
    const d = (await h.call('GET', '/api/v1/telegram/digest/preview', { token: owner })).json.digest;
    const kinds = d.blockers.map((b: any) => b.kind);
    expect(kinds).toContain('card_overdue');
    expect(kinds).toContain('budget_rejected');
    expect(kinds).toContain('reconciliation_anomaly');
    expect(d.blockers.length).toBe(before + 3); // the warning anomaly is not a critical blocker
    expect(d.cards.overdue).toBeGreaterThanOrEqual(1);
    expect(d.reconciliation).toMatchObject({ status: 'completed', anomaliesCount: 2 });
  }, 60_000);

  it('blocker check records notifications once and deduplicates repeats', async () => {
    const r1 = await h.call('POST', '/api/v1/telegram/blockers/check', { token: owner });
    expect(r1.status).toBe(200);
    expect(r1.json.notified.length).toBeGreaterThanOrEqual(3);
    expect(r1.json.notified.every((n: any) => n.status === 'not_configured')).toBe(true);
    const r2 = await h.call('POST', '/api/v1/telegram/blockers/check', { token: owner });
    expect(r2.json.notified.length).toBe(0);
    expect(r2.json.suppressed).toBe(r1.json.checked);
  }, 60_000);

  it('scheduler sends each digest slot once per local day', async () => {
    const sched = new DigestScheduler({ db: h.db, exec: h.exec, holdingId: h.holdingId, ownerId: h.ownerId, telegram: undefined } as any, () => new Date());
    const tz = (await sched.svc.scheduleInfo()).timeZone;
    const { hm } = localDateTime(new Date(), tz);
    // set digest.times to the current local minute directly (global value)
    await setGlobal(h, 'digest.times', JSON.stringify([hm]));
    const t1 = await sched.svc.tick();
    expect(t1.digestSlots).toEqual([hm]);
    const t2 = await sched.svc.tick();
    expect(t2.digestSlots).toEqual([]);
    const rows = await h.db.query(`SELECT status FROM telegram_notifications WHERE kind = 'digest' AND trigger = 'schedule'`);
    expect(rows.length).toBe(1);
  }, 60_000);
});

async function setGlobal(h: Harness, key: string, jsonValue: string) {
  const cols = await h.db.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'system_settings'`);
  const names = cols.map((c) => c.column_name);
  const col = names.includes('value') ? 'value' : names.includes('global_value') ? 'global_value' : null;
  if (!col) throw new Error('no value column: ' + names.join(','));
  await h.db.query(`UPDATE system_settings SET ${col} = $2::jsonb WHERE key = $1`, [key, jsonValue]);
}

describe('holding digest with a configured bot', () => {
  it('sends the digest to the owner chat', async () => {
    const bot = fakeBot();
    const cfg: TelegramConfig = { client: new TelegramClient(BOT, { fetch: bot.f }), webhookSecret: SECRET };
    const h = await makeHarness({ telegram: cfg });
    const owner = await h.ownerWeb();
    const r = await h.call('POST', '/api/v1/telegram/digest/send', { token: owner });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ status: 'sent', delivered: true, configured: true });
    expect(bot.sent().length).toBe(1);
    expect(bot.sent()[0]!.payload.chat_id).toBe(OWNER_TG);
    expect(String(bot.sent()[0]!.payload.text)).toContain('Дайджест холдинга');
  }, 60_000);
});
