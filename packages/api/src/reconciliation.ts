/**
 * Automatic bank statement reconciliation and company budget anomaly control (ROADMAP 4.4).
 * Periodically pulls statements across active bank accounts, ingests operations idempotently,
 * compares company monthly spend against budgets, checks for unmatched outgoing debits and
 * overdraft consumption, records history in PostgreSQL and exposes Prometheus gauges/counters.
 */
import * as D from '@uprava/db';
import type { Actor, Deps } from './context';
import { logEvent, metricsFor } from './metrics';

export interface ReconciliationConfig {
  /** Background loop interval in ms; 0 disables the automatic timer (manual runs still work). */
  intervalMs: number;
  /** Statement lookback window in days (1..90). */
  lookbackDays: number;
  /** Warning threshold percentage of a company's monthly budget (1..100). */
  budgetWarnPct: number;
}

export function reconciliationConfigFromEnv(env: Record<string, string | undefined> = process.env): ReconciliationConfig {
  const rawInterval = env.UPRAVA_BANK_RECONCILE_INTERVAL_MS;
  const intervalMs = rawInterval === undefined || rawInterval.trim() === '' ? 900_000 : Math.max(0, Number(rawInterval) || 0);
  const lookbackDays = Math.min(90, Math.max(1, Number(env.UPRAVA_BANK_RECONCILE_LOOKBACK_DAYS ?? 14) || 14));
  const budgetWarnPct = Math.min(100, Math.max(1, Number(env.UPRAVA_BANK_BUDGET_WARN_PCT ?? 80) || 80));
  return { intervalMs, lookbackDays, budgetWarnPct };
}

function utcMonthBounds(d: Date): { start: Date; end: Date } {
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { start, end };
}

export class BankReconciliationScheduler {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  readonly config: ReconciliationConfig;

  constructor(
    private readonly deps: Pick<Deps, 'db' | 'bank' | 'holdingId'>,
    private readonly now: () => Date,
    config?: Partial<ReconciliationConfig>,
  ) {
    const base = reconciliationConfigFromEnv();
    this.config = {
      intervalMs: config?.intervalMs ?? base.intervalMs,
      lookbackDays: config?.lookbackDays ?? base.lookbackDays,
      budgetWarnPct: config?.budgetWarnPct ?? base.budgetWarnPct,
    };
  }

  start(): void {
    if (this.timer || this.config.intervalMs <= 0) return;
    const ms = Math.max(5_000, this.config.intervalMs);
    this.timer = setInterval(() => {
      void this.runOnce('scheduler').catch((e) => {
        logEvent('error', 'bank_reconciliation_failed', {
          trigger: 'scheduler',
          error: e instanceof Error ? e.message : String(e),
        });
      });
    }, ms);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  isActive(): boolean {
    return !!this.timer;
  }

  async runOnce(trigger: 'scheduler' | 'manual', actor?: Actor): Promise<D.BankReconciliationRunRow> {
    if (this.running) {
      const latest = await D.latestReconciliationRun(this.deps.db, this.deps.holdingId);
      if (latest) return latest;
    }
    this.running = true;
    const startedAt = this.now();
    const metrics = metricsFor(this.deps.db);
    let adapterKind = 'unknown';

    try {
      const bank = await this.deps.bank.get();
      adapterKind = bank.kind;
      const accounts = await bank.listAccounts();

      let ownBalanceMinor = 0;
      let overdraftMinor = 0;
      const anomalies: D.ReconciliationAnomaly[] = [];

      for (const acc of accounts) {
        if (acc.currency === '643' || acc.currency.toUpperCase() === 'RUB') {
          ownBalanceMinor += acc.availableMinor;
          overdraftMinor += acc.overdraftMinor ?? 0;
        }
        if (acc.availableMinor < 0) {
          anomalies.push({
            kind: 'overdraft_used',
            severity: 'critical',
            message: `Счёт *${acc.accountNumber.slice(-4)} ушёл в овердрафт: собственные средства ${(acc.availableMinor / 100).toFixed(2)} ₽`,
            accountSuffix: acc.accountNumber.slice(-4),
            amountMinor: acc.availableMinor,
          });
        }
      }

      const to = this.now();
      const from = new Date(to.getTime() - this.config.lookbackDays * 86_400_000);
      let opsFetched = 0;
      let opsInserted = 0;
      let opsMatched = 0;
      let opsUnmatched = 0;

      for (const acc of accounts) {
        let cursor: string | undefined;
        let pages = 0;
        do {
          const page = await bank.getStatement({ accountNumber: acc.accountNumber, from, cursor });
          const res = await this.deps.db.tx((q) => D.ingestBankOperations(q, this.deps.holdingId, page.operations));
          opsFetched += res.total;
          opsInserted += res.inserted;
          opsMatched += res.matched;
          opsUnmatched += res.unmatched;
          cursor = page.nextCursor;
          pages++;
        } while (cursor && pages < 10);
      }

      const unmatchedDebits = await D.listUnmatchedDebits(this.deps.db, from, 100);
      for (const op of unmatchedDebits) {
        anomalies.push({
          kind: 'unmatched_debit',
          severity: 'warning',
          message: `Несопоставленное списание ${(Number(op.amount_minor) / 100).toFixed(2)} ₽ по счёту *${op.account_number.slice(-4)}`,
          accountSuffix: op.account_number.slice(-4),
          amountMinor: Number(op.amount_minor),
          operationId: op.id,
        });
      }

      const { start: monthStart, end: monthEnd } = utcMonthBounds(to);
      const companyBudgets = await D.companyMonthlySpend(this.deps.db, this.deps.holdingId, monthStart, monthEnd);
      for (const cb of companyBudgets) {
        if (cb.monthlyBudgetMinor <= 0) continue;
        if (cb.utilizationPct >= 100) {
          anomalies.push({
            kind: 'budget_exceeded',
            severity: 'critical',
            message: `Компания «${cb.name}» исчерпала месячный бюджет (${cb.utilizationPct.toFixed(1)}%)`,
            companyId: cb.companyId,
            amountMinor: cb.spentMinor,
            budgetMinor: cb.monthlyBudgetMinor,
            utilizationPct: cb.utilizationPct,
          });
        } else if (cb.utilizationPct >= this.config.budgetWarnPct) {
          anomalies.push({
            kind: 'budget_warning',
            severity: 'warning',
            message: `Компания «${cb.name}» израсходовала ${cb.utilizationPct.toFixed(1)}% месячного бюджета`,
            companyId: cb.companyId,
            amountMinor: cb.spentMinor,
            budgetMinor: cb.monthlyBudgetMinor,
            utilizationPct: cb.utilizationPct,
          });
        }
      }

      const finishedAt = this.now();
      const row = await D.recordReconciliationRun(this.deps.db, {
        holdingId: this.deps.holdingId,
        trigger,
        adapter: adapterKind,
        status: 'completed',
        accountsChecked: accounts.length,
        ownBalanceMinor,
        overdraftMinor,
        opsFetched,
        opsInserted,
        opsMatched,
        opsUnmatched,
        anomalies,
        companyBudgets,
        startedAt,
        finishedAt,
      });

      metrics.bankReconcileRuns.inc({ trigger, result: 'completed' });
      metrics.bankReconcileAnomalies.set({}, anomalies.length);
      metrics.bankOwnBalanceMinor.set({}, ownBalanceMinor);
      metrics.bankReconcileLastSuccess.set({}, Math.floor(finishedAt.getTime() / 1000));

      await D.appendAudit(this.deps.db, {
        actorKind: actor ? actor.kind : 'system',
        actorId: actor ? actor.id : 'bank_reconciliation',
        action: 'bank.reconciliation.run',
        objectType: 'bank_reconciliation',
        objectId: row.id,
        decision: 'executed',
        channel: actor ? actor.channel : 'system',
        payload: {
          trigger,
          adapter: adapterKind,
          accountsChecked: accounts.length,
          ownBalanceMinor,
          overdraftMinor,
          opsFetched,
          opsInserted,
          anomaliesCount: anomalies.length,
        },
      });

      logEvent(anomalies.length > 0 ? 'warn' : 'info', 'bank_reconciliation_completed', {
        runId: row.id,
        trigger,
        adapter: adapterKind,
        accountsChecked: accounts.length,
        ownBalanceMinor,
        overdraftMinor,
        opsFetched,
        opsInserted,
        anomaliesCount: anomalies.length,
      });

      return row;
    } catch (err) {
      const finishedAt = this.now();
      const msg = err instanceof Error ? err.message : String(err);
      await D.recordReconciliationRun(this.deps.db, {
        holdingId: this.deps.holdingId,
        trigger,
        adapter: adapterKind,
        status: 'failed',
        accountsChecked: 0,
        ownBalanceMinor: 0,
        overdraftMinor: 0,
        opsFetched: 0,
        opsInserted: 0,
        opsMatched: 0,
        opsUnmatched: 0,
        anomalies: [],
        companyBudgets: [],
        error: msg,
        startedAt,
        finishedAt,
      }).catch(() => {});

      metrics.bankReconcileRuns.inc({ trigger, result: 'failed' });

      await D.appendAudit(this.deps.db, {
        actorKind: actor ? actor.kind : 'system',
        actorId: actor ? actor.id : 'bank_reconciliation',
        action: 'bank.reconciliation.run',
        objectType: 'bank_reconciliation',
        decision: 'failed',
        channel: actor ? actor.channel : 'system',
        payload: { trigger, adapter: adapterKind, error: msg },
      }).catch(() => {});

      throw err;
    } finally {
      this.running = false;
    }
  }
}
