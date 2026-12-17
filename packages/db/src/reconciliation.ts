/** Bank reconciliation runs and company monthly budget tracking (ROADMAP 4.4). */
import { json, one, type Queryable } from './client';
import type { BankOperationRow } from './bank';

export type ReconciliationAnomalyKind =
  | 'unmatched_debit'
  | 'budget_warning'
  | 'budget_exceeded'
  | 'overdraft_used';

export interface ReconciliationAnomaly {
  kind: ReconciliationAnomalyKind;
  severity: 'warning' | 'critical';
  message: string;
  companyId?: string;
  accountSuffix?: string;
  amountMinor?: number;
  budgetMinor?: number;
  utilizationPct?: number;
  operationId?: string;
}

export interface CompanyBudgetSnapshot {
  companyId: string;
  slug: string;
  name: string;
  monthlyBudgetMinor: number;
  spentMinor: number;
  utilizationPct: number;
}

export interface BankReconciliationRunRow {
  id: string;
  holding_id: string;
  trigger: 'scheduler' | 'manual';
  adapter: string;
  status: 'completed' | 'failed';
  accounts_checked: number;
  own_balance_minor: number;
  overdraft_minor: number;
  ops_fetched: number;
  ops_inserted: number;
  ops_matched: number;
  ops_unmatched: number;
  anomalies_count: number;
  anomalies: ReconciliationAnomaly[];
  company_budgets: CompanyBudgetSnapshot[];
  error: string | null;
  started_at: Date;
  finished_at: Date;
}

export interface NewReconciliationRun {
  holdingId: string;
  trigger: 'scheduler' | 'manual';
  adapter: string;
  status: 'completed' | 'failed';
  accountsChecked: number;
  ownBalanceMinor: number;
  overdraftMinor: number;
  opsFetched: number;
  opsInserted: number;
  opsMatched: number;
  opsUnmatched: number;
  anomalies: ReconciliationAnomaly[];
  companyBudgets: CompanyBudgetSnapshot[];
  error?: string | null;
  startedAt: Date;
  finishedAt: Date;
}

function normalizeRun(r: BankReconciliationRunRow): BankReconciliationRunRow {
  return {
    ...r,
    own_balance_minor: Number(r.own_balance_minor),
    overdraft_minor: Number(r.overdraft_minor),
    anomalies: Array.isArray(r.anomalies) ? r.anomalies : [],
    company_budgets: Array.isArray(r.company_budgets) ? r.company_budgets : [],
  };
}

export async function recordReconciliationRun(
  q: Queryable,
  run: NewReconciliationRun,
): Promise<BankReconciliationRunRow> {
  const row = await one<BankReconciliationRunRow>(
    q,
    `INSERT INTO bank_reconciliation_runs(
      holding_id, trigger, adapter, status, accounts_checked, own_balance_minor, overdraft_minor,
      ops_fetched, ops_inserted, ops_matched, ops_unmatched, anomalies_count, anomalies, company_budgets,
      error, started_at, finished_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15,$16,$17)
    RETURNING *`,
    [
      run.holdingId,
      run.trigger,
      run.adapter,
      run.status,
      run.accountsChecked,
      run.ownBalanceMinor,
      run.overdraftMinor,
      run.opsFetched,
      run.opsInserted,
      run.opsMatched,
      run.opsUnmatched,
      run.anomalies.length,
      json(run.anomalies),
      json(run.companyBudgets),
      run.error ?? null,
      run.startedAt.toISOString(),
      run.finishedAt.toISOString(),
    ],
  );
  return normalizeRun(row!);
}

export async function listReconciliationRuns(
  q: Queryable,
  holdingId: string,
  limit = 10,
): Promise<BankReconciliationRunRow[]> {
  const rows = await q.query<BankReconciliationRunRow>(
    `SELECT * FROM bank_reconciliation_runs WHERE holding_id = $1 ORDER BY started_at DESC LIMIT $2`,
    [holdingId, Math.min(Math.max(limit, 1), 100)],
  );
  return rows.map(normalizeRun);
}

export async function latestReconciliationRun(
  q: Queryable,
  holdingId: string,
): Promise<BankReconciliationRunRow | null> {
  const row = await one<BankReconciliationRunRow>(
    q,
    `SELECT * FROM bank_reconciliation_runs WHERE holding_id = $1 ORDER BY started_at DESC LIMIT 1`,
    [holdingId],
  );
  return row ? normalizeRun(row) : null;
}

/**
 * Computes current-month company spend from bank_payments (queued/sent/executed) plus non-bank ledger debits
 * against each company's subaccount, avoiding double counting of settled bank payments.
 */
export async function companyMonthlySpend(
  q: Queryable,
  holdingId: string,
  monthStart: Date,
  monthEnd: Date,
): Promise<CompanyBudgetSnapshot[]> {
  const rows = await q.query<{
    company_id: string;
    slug: string;
    name: string;
    monthly_budget_minor: string | number;
    bank_spend: string | number;
    ledger_spend: string | number;
  }>(
    `SELECT
      c.id AS company_id,
      c.slug,
      c.name,
      c.monthly_budget_minor,
      COALESCE((
        SELECT SUM(bp.amount_minor)
        FROM bank_payments bp
        WHERE bp.company_id = c.id
          AND bp.status IN ('queued', 'sent', 'executed')
          AND bp.created_at >= $2
          AND bp.created_at < $3
      ), 0) AS bank_spend,
      COALESCE((
        SELECT SUM(-e.amount_minor)
        FROM ledger_entries e
        JOIN transactions t ON t.id = e.transaction_id
        JOIN treasury_accounts a ON a.id = e.account_id
        WHERE a.company_id = c.id
          AND a.kind = 'company_subaccount'
          AND e.amount_minor < 0
          AND t.kind <> 'bank_payment'
          AND t.created_at >= $2
          AND t.created_at < $3
      ), 0) AS ledger_spend
    FROM companies c
    WHERE c.holding_id = $1
    ORDER BY c.created_at, c.slug`,
    [holdingId, monthStart.toISOString(), monthEnd.toISOString()],
  );
  return rows.map((r) => {
    const budget = Number(r.monthly_budget_minor);
    const spent = Number(r.bank_spend) + Number(r.ledger_spend);
    const utilizationPct = budget > 0 ? Math.round((spent / budget) * 10_000) / 100 : 0;
    return {
      companyId: r.company_id,
      slug: r.slug,
      name: r.name,
      monthlyBudgetMinor: budget,
      spentMinor: spent,
      utilizationPct,
    };
  });
}

export async function listUnmatchedDebits(
  q: Queryable,
  since: Date,
  limit = 100,
): Promise<BankOperationRow[]> {
  return q.query<BankOperationRow>(
    `SELECT * FROM bank_operations
     WHERE direction = 'debit'
       AND match_status = 'unmatched'
       AND operation_date >= $1
     ORDER BY operation_date DESC, created_at DESC
     LIMIT $2`,
    [since.toISOString(), Math.min(Math.max(limit, 1), 500)],
  );
}
