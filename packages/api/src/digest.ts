/**
 * Holding digests and operational blocker notifications (ROADMAP 6.3).
 *
 * - Digest: companies (active / stopped), open decision cards, agent runs (active / failed), budget spend for the month
 *   and the latest bank reconciliation with its anomalies — all read from the real database.
 * - GET  /api/v1/telegram/digest/preview — builds the digest without sending (owner only).
 * - POST /api/v1/telegram/digest/send    — sends the digest to the owner chat; when the bot is not configured it
 *   records the attempt as `not_configured` and returns that status (HTTP 200), never fails.
 * - Scheduler: sends the digest at every time in the `digest.times` setting (portal timezone), checks blockers every
 *   minute and notifies about critical ones (reconciliation anomaly, budget refusal, overdue card) with deduplication
 *   (`telegram.blockers.repeat` — the same blocker is not repeated within this interval).
 * Every attempt is stored in telegram_notifications. Works without a configured bot (preview + recorded status).
 */
import type { Hono } from 'hono';
import * as D from '@uprava/db';
import type { Deps, Env } from './context';
import type { Helpers } from './routes';
import { logEvent } from './metrics';
import { createTelegramService, TelegramApiError } from './telegram';

export interface DigestCompany { id: string; slug: string; name: string; state: 'active' | 'stopped'; agentsActive: number; agentsPaused: number; agentsTerminated: number }
export interface DigestRun { runId: string; status: string; agentId: string | null; companyId: string | null; startedAt: string }
export interface Blocker { key: string; kind: 'reconciliation_anomaly' | 'reconciliation_failed' | 'budget_rejected' | 'card_overdue'; severity: 'warning' | 'critical'; text: string }

export interface HoldingDigest {
  generatedAt: string;
  timeZone: string;
  holding: string;
  companies: DigestCompany[];
  cards: { open: number; awaitingSecondTap: number; overdue: number; items: Array<{ code: string; type: string; status: string; amountMinor: number | null; expiresAt: string }> };
  runs: { active: number; failed: number; finished: number; cancelled: number; checked: number; failedItems: DigestRun[] };
  budget: { monthStart: string; totalBudgetMinor: number; totalSpentMinor: number; companies: D.CompanyBudgetSnapshot[] };
  reconciliation: null | { id: string; status: string; trigger: string; adapter: string; finishedAt: string; opsUnmatched: number; anomaliesCount: number; anomalies: D.ReconciliationAnomaly[]; error: string | null };
  blockers: Blocker[];
  text: string;
}

export type NotificationStatus = 'sent' | 'not_configured' | 'no_chat' | 'disabled' | 'failed';
export interface NotificationResult { kind: 'digest' | 'blocker'; trigger: 'schedule' | 'manual'; status: NotificationStatus; configured: boolean; delivered: boolean; dedupKey: string | null; messageId: number | null; error: string | null; text: string }

const OPEN = ['PENDING', 'AWAITING_SECOND_TAP'];
const iso = (d: Date | string) => new Date(d).toISOString();

function utcMonthBounds(d: Date): { start: Date; end: Date } {
  return { start: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)), end: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) };
}

/** Local date (YYYY-MM-DD) and HH:MM in a timezone. */
export function localDateTime(d: Date, timeZone: string): { date: string; hm: string } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { date: `${g('year')}-${g('month')}-${g('day')}`, hm: `${g('hour')}:${g('minute')}` };
}

const rub = (minor: number) => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format(minor / 100);

export function createDigestService(deps: Deps, now: () => Date) {
  const { db } = deps;
  const tg = createTelegramService(deps, now);

  async function portalTz(): Promise<string> {
    const tz = await D.resolveTimezone(db, deps.ownerId);
    return tz.effectiveTimezone || 'Europe/Moscow';
  }

  async function collect(): Promise<HoldingDigest> {
    const at = now();
    const timeZone = await portalTz();
    const holding = (await D.one<{ name: string }>(db, 'SELECT name FROM holdings WHERE id = $1', [deps.holdingId]))?.name ?? '';

    // Companies: stopped = has agents and none of them is active.
    const comp = await db.query<{ id: string; slug: string; name: string; active: string; paused: string; terminated: string }>(`
      SELECT c.id, c.slug, c.name,
             count(a.id) FILTER (WHERE a.status = 'active') AS active,
             count(a.id) FILTER (WHERE a.status = 'paused') AS paused,
             count(a.id) FILTER (WHERE a.status = 'terminated') AS terminated
        FROM companies c LEFT JOIN agents a ON a.company_id = c.id
       WHERE c.holding_id = $1 GROUP BY c.id ORDER BY c.slug`, [deps.holdingId]);
    const companies: DigestCompany[] = comp.map((c) => {
      const agentsActive = Number(c.active); const agentsPaused = Number(c.paused); const agentsTerminated = Number(c.terminated);
      const stopped = agentsActive === 0 && agentsPaused + agentsTerminated > 0;
      return { id: c.id, slug: c.slug, name: c.name, state: stopped ? 'stopped' : 'active', agentsActive, agentsPaused, agentsTerminated };
    });

    // Cards
    const cards = await db.query<{ code: string; card_type: string; status: string; amount_minor: string | null; expires_at: Date }>(`
      SELECT code, card_type, status, amount_minor, expires_at FROM decision_cards
       WHERE status = 'EXPIRED' OR (status IN ('PENDING','AWAITING_SECOND_TAP') )
       ORDER BY expires_at LIMIT 500`);
    const openCards = cards.filter((c) => OPEN.includes(c.status) && new Date(c.expires_at) > at);
    const overdueCards = cards.filter((c) => c.status === 'EXPIRED' || (OPEN.includes(c.status) && new Date(c.expires_at) <= at));

    // Runs: latest run.start audit records, status from the execution runtime.
    const starts = await db.query<{ object_id: string; company_id: string | null; payload: { agentId?: string } | null; occurred_at: Date }>(`
      SELECT DISTINCT ON (object_id) object_id, company_id, payload, occurred_at FROM audit_log
       WHERE action = 'run.start' AND object_type = 'run' AND object_id IS NOT NULL
       ORDER BY object_id, id DESC`);
    starts.sort((a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime());
    const runs: DigestRun[] = [];
    for (const r of starts.slice(0, 100)) {
      const h = await deps.exec.run.get(r.object_id as never).catch(() => undefined);
      runs.push({ runId: r.object_id, status: h?.status ?? 'unknown', agentId: r.payload?.agentId ?? null, companyId: r.company_id, startedAt: iso(r.occurred_at) });
    }
    const count = (s: string) => runs.filter((r) => r.status === s).length;

    // Budget for the current month
    const { start, end } = utcMonthBounds(at);
    const budgets = await D.companyMonthlySpend(db, deps.holdingId, start, end);

    // Last bank reconciliation
    const rec = await D.latestReconciliationRun(db, deps.holdingId);

    // Blockers
    const blockers: Blocker[] = [];
    if (rec && rec.status === 'failed') {
      blockers.push({ key: `blocker:reconciliation_failed:${rec.id}`, kind: 'reconciliation_failed', severity: 'critical', text: `Банковская сверка ${rec.id.slice(0, 8)} завершилась ошибкой${rec.error ? `: ${rec.error.slice(0, 160)}` : ''}` });
    }
    if (rec && rec.status === 'completed') {
      for (const a of rec.anomalies ?? []) {
        if (a.severity !== 'critical') continue;
        const obj = a.companyId ?? a.operationId ?? a.accountSuffix ?? '-';
        blockers.push({ key: `blocker:reconciliation_anomaly:${rec.id}:${a.kind}:${obj}`, kind: 'reconciliation_anomaly', severity: 'critical', text: `Аномалия сверки (${a.kind}): ${a.message}` });
      }
    }
    const rejected = await db.query<{ id: string; display_name: string; company_id: string; last_heartbeat_at: Date | null }>(`
      SELECT id, display_name, company_id, last_heartbeat_at FROM agents WHERE heartbeat_last_result = 'rejected_budget' AND status <> 'terminated'`);
    for (const a of rejected) {
      blockers.push({ key: `blocker:budget_rejected:${a.id}:${a.last_heartbeat_at ? new Date(a.last_heartbeat_at).getTime() : 0}`, kind: 'budget_rejected', severity: 'critical', text: `Запуск агента «${a.display_name}» отклонён по бюджету` });
    }
    for (const c of overdueCards) {
      blockers.push({ key: `blocker:card_overdue:${c.code}`, kind: 'card_overdue', severity: 'critical', text: `Карточка ${c.code} (${c.card_type}) просрочена без решения` });
    }

    const d: HoldingDigest = {
      generatedAt: at.toISOString(), timeZone, holding,
      companies,
      cards: {
        open: openCards.length, awaitingSecondTap: openCards.filter((c) => c.status === 'AWAITING_SECOND_TAP').length, overdue: overdueCards.length,
        items: openCards.slice(0, 10).map((c) => ({ code: c.code, type: c.card_type, status: c.status, amountMinor: c.amount_minor == null ? null : Number(c.amount_minor), expiresAt: iso(c.expires_at) })),
      },
      runs: { active: count('queued') + count('running'), failed: count('failed'), finished: count('finished'), cancelled: count('cancelled'), checked: runs.length, failedItems: runs.filter((r) => r.status === 'failed').slice(0, 5) },
      budget: {
        monthStart: start.toISOString().slice(0, 10),
        totalBudgetMinor: budgets.reduce((s, b) => s + Number(b.monthlyBudgetMinor), 0),
        totalSpentMinor: budgets.reduce((s, b) => s + Number(b.spentMinor), 0),
        companies: budgets,
      },
      reconciliation: rec ? { id: rec.id, status: rec.status, trigger: rec.trigger, adapter: rec.adapter, finishedAt: iso(rec.finished_at), opsUnmatched: rec.ops_unmatched, anomaliesCount: rec.anomalies_count, anomalies: rec.anomalies ?? [], error: rec.error } : null,
      blockers,
      text: '',
    };
    d.text = renderDigest(d);
    return d;
  }

  function renderDigest(d: HoldingDigest): string {
    const when = new Intl.DateTimeFormat('ru-RU', { timeZone: d.timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(d.generatedAt));
    const L: string[] = [`Дайджест холдинга «${d.holding}» — ${when}`];
    const stopped = d.companies.filter((c) => c.state === 'stopped');
    L.push('', `Компании: ${d.companies.length}, активных ${d.companies.length - stopped.length}, остановленных ${stopped.length}`);
    for (const c of d.companies) L.push(`• ${c.name} — ${c.state === 'stopped' ? 'остановлена' : 'активна'} (агенты: активных ${c.agentsActive}, на паузе ${c.agentsPaused}, завершено ${c.agentsTerminated})`);
    L.push('', `Открытые карточки решений: ${d.cards.open}${d.cards.awaitingSecondTap ? ` (ждут второго нажатия: ${d.cards.awaitingSecondTap})` : ''}; просрочено: ${d.cards.overdue}`);
    for (const c of d.cards.items) L.push(`• ${c.code} ${c.type}${c.amountMinor != null ? ` ${rub(c.amountMinor)}` : ''}`);
    L.push('', `Прогоны агентов (последние ${d.runs.checked}): активных ${d.runs.active}, упавших ${d.runs.failed}, завершённых ${d.runs.finished}, отменённых ${d.runs.cancelled}`);
    L.push('', `Бюджет месяца с ${d.budget.monthStart}: израсходовано ${rub(d.budget.totalSpentMinor)} из ${rub(d.budget.totalBudgetMinor)}`);
    for (const b of d.budget.companies) L.push(`• ${b.name}: ${rub(Number(b.spentMinor))} из ${rub(Number(b.monthlyBudgetMinor))} (${Math.round(Number(b.utilizationPct))}%)`);
    const r = d.reconciliation;
    L.push('', r ? `Последняя банковская сверка: ${r.status === 'completed' ? 'выполнена' : 'ошибка'}, ${new Intl.DateTimeFormat('ru-RU', { timeZone: d.timeZone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(r.finishedAt))}; несопоставленных операций ${r.opsUnmatched}, аномалий ${r.anomaliesCount}` : 'Банковская сверка ещё не выполнялась');
    L.push('', d.blockers.length ? `Блокеры (${d.blockers.length}):` : 'Критических блокеров нет');
    for (const b of d.blockers.slice(0, 15)) L.push(`• ${b.text}`);
    return L.join('\n').slice(0, 4000);
  }

  async function record(n: { kind: 'digest' | 'blocker'; trigger: 'schedule' | 'manual'; dedupKey: string | null; status: NotificationStatus; chatId: number | null; messageId: number | null; body: string; error: string | null }) {
    await db.query(`INSERT INTO telegram_notifications(kind, trigger, dedup_key, status, chat_id, message_id, body, error, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [n.kind, n.trigger, n.dedupKey, n.status, n.chatId, n.messageId, n.body, n.error, now()]);
  }

  /** Sends a text to the owner chat and records the attempt. Never throws because the bot is missing. */
  async function deliver(kind: 'digest' | 'blocker', trigger: 'schedule' | 'manual', text: string, dedupKey: string | null, disabled = false): Promise<NotificationResult> {
    const base = { kind, trigger, dedupKey, configured: !!deps.telegram, messageId: null as number | null, error: null as string | null, text };
    let status: NotificationStatus; let chatId: number | null = null; let messageId: number | null = null; let error: string | null = null;
    if (disabled) status = 'disabled';
    else if (!deps.telegram) status = 'not_configured';
    else {
      const chat = await tg.ownerChatId();
      if (chat === undefined) status = 'no_chat';
      else {
        chatId = chat;
        try {
          const sent = await deps.telegram.client.call<{ message_id: number }>('sendMessage', { chat_id: chat, text, link_preview_options: { is_disabled: true } });
          messageId = Number(sent.message_id); status = 'sent';
        } catch (e) {
          status = 'failed';
          error = e instanceof TelegramApiError ? `${e.method}: ${e.errorCode} ${e.description}` : e instanceof Error ? e.name : 'error';
        }
      }
    }
    await record({ kind, trigger, dedupKey, status, chatId, messageId, body: text, error });
    if (status === 'failed') logEvent('warn', 'telegram_notification_failed', { kind, error });
    return { ...base, status, delivered: status === 'sent', messageId, error };
  }

  async function sendDigest(trigger: 'schedule' | 'manual', dedupKey: string | null = null): Promise<NotificationResult & { digest: HoldingDigest }> {
    const digest = await collect();
    const disabled = trigger === 'schedule' && !(await D.getSetting<boolean>(db, 'telegram.digest.enabled'));
    const r = await deliver('digest', trigger, digest.text, dedupKey, disabled);
    return { ...r, digest };
  }

  async function lastFor(dedupKey: string, statuses: NotificationStatus[]): Promise<Date | undefined> {
    const row = await D.one<{ created_at: Date }>(db, `SELECT created_at FROM telegram_notifications WHERE dedup_key = $1 AND status = ANY($2::text[]) ORDER BY created_at DESC LIMIT 1`, [dedupKey, statuses]);
    return row ? new Date(row.created_at) : undefined;
  }

  /** Notifies about current critical blockers; the same blocker key is not repeated within telegram.blockers.repeat. */
  async function checkBlockers(blockers?: Blocker[]): Promise<{ checked: number; notified: NotificationResult[]; suppressed: number; disabled: boolean }> {
    const list = blockers ?? (await collect()).blockers;
    const enabled = await D.getSetting<boolean>(db, 'telegram.blockers.enabled');
    if (!enabled) return { checked: list.length, notified: [], suppressed: 0, disabled: true };
    const repeatMs = Number(await D.getSetting<number>(db, 'telegram.blockers.repeat')) * 1000;
    const notified: NotificationResult[] = []; let suppressed = 0;
    for (const b of list) {
      const last = await lastFor(b.key, ['sent', 'not_configured', 'no_chat', 'failed']);
      // a failed send is retried after 5 minutes at most, not on every tick
      if (last && now().getTime() - last.getTime() < repeatMs) { suppressed++; continue; }
      const text = `Блокер в Управе\n${b.text}`;
      notified.push(await deliver('blocker', 'schedule', text, b.key));
    }
    return { checked: list.length, notified, suppressed, disabled: false };
  }

  /** One scheduler tick: digest slots from digest.times (a slot is sent once; missed slots are caught up within 60 min). */
  async function tick(): Promise<{ digestSlots: string[]; blockers: Awaited<ReturnType<typeof checkBlockers>> }> {
    const digestSlots: string[] = [];
    const times = (await D.getSetting<string[]>(db, 'digest.times')) ?? [];
    const tz = await portalTz();
    const local = localDateTime(now(), tz);
    const toMin = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
    for (const slot of times) {
      if (!/^\d{2}:\d{2}$/.test(slot)) continue;
      const late = toMin(local.hm) - toMin(slot);
      if (late < 0 || late > 60) continue;
      const key = `digest:${local.date}:${slot}`;
      const done = await D.one<{ id: string }>(db, `SELECT id FROM telegram_notifications WHERE dedup_key = $1 AND status <> 'failed' LIMIT 1`, [key]);
      if (done) continue;
      const failedRecently = await lastFor(key, ['failed']);
      if (failedRecently && now().getTime() - failedRecently.getTime() < 5 * 60_000) continue;
      await sendDigest('schedule', key);
      digestSlots.push(slot);
    }
    const blockers = await checkBlockers();
    return { digestSlots, blockers };
  }

  async function recent(limit = 20) {
    return db.query(`SELECT id, kind, trigger, dedup_key, status, message_id, error, created_at FROM telegram_notifications ORDER BY created_at DESC LIMIT $1`, [limit]);
  }

  async function scheduleInfo() {
    return {
      digestEnabled: await D.getSetting<boolean>(db, 'telegram.digest.enabled'),
      digestTimes: await D.getSetting<string[]>(db, 'digest.times'),
      blockersEnabled: await D.getSetting<boolean>(db, 'telegram.blockers.enabled'),
      blockerRepeatSeconds: Number(await D.getSetting<number>(db, 'telegram.blockers.repeat')),
      timeZone: await portalTz(),
    };
  }

  return { collect, sendDigest, checkBlockers, tick, recent, scheduleInfo };
}
export type DigestService = ReturnType<typeof createDigestService>;

export class DigestScheduler {
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  readonly svc: DigestService;
  constructor(deps: Deps, now: () => Date) { this.svc = createDigestService(deps, now); }
  start(intervalMs = 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.busy) return; this.busy = true;
      this.svc.tick().catch((e) => logEvent('warn', 'digest_tick_failed', { error: e instanceof Error ? e.name : 'error' })).finally(() => { this.busy = false; });
    }, Math.max(5_000, intervalMs));
    this.timer.unref();
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }
}

export function registerDigestRoutes(app: Hono<Env>, svc: DigestService, h: Pick<Helpers, 'requireOwner' | 'audit'>, deps: Deps): void {
  const { requireOwner, audit } = h;
  app.get('/api/v1/telegram/digest/preview', async (c) => {
    requireOwner(c.get('actor'));
    const digest = await svc.collect();
    return c.json({ configured: !!deps.telegram, schedule: await svc.scheduleInfo(), digest, recent: await svc.recent() });
  });
  app.post('/api/v1/telegram/digest/send', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const r = await svc.sendDigest('manual');
    await audit(deps.db, a, 'telegram.digest.send', 'telegram', null, { payload: { status: r.status, delivered: r.delivered, blockers: r.digest.blockers.length } });
    return c.json(r);
  });
  app.post('/api/v1/telegram/blockers/check', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const r = await svc.checkBlockers();
    await audit(deps.db, a, 'telegram.blockers.check', 'telegram', null, { payload: { checked: r.checked, notified: r.notified.length, suppressed: r.suppressed, disabled: r.disabled } });
    return c.json(r);
  });
}
