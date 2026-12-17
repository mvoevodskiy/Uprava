import { beforeAll, describe, expect, it } from 'vitest';
import * as D from '@uprava/db';
import { makeHarness, type Harness } from './harness';
import { BankReconciliationScheduler } from '../src/reconciliation';
import { createBankProvider } from '../src/bank-provider';
import { InMemorySecretStore } from '../src/context';

let h: Harness;
let owner: string;
let companyId: string;
const OUR = '40702810000000000001';

beforeAll(async () => {
  h = await makeHarness();
  owner = await h.ownerWeb();
  companyId = (
    await h.call('POST', '/api/v1/companies', {
      token: owner,
      body: { slug: 'gamma', name: 'Гамма', role: 'operating', monthlyBudgetMinor: 100_000_00 },
    })
  ).json.id;
}, 60_000);

describe('bank automatic reconciliation and budget control (4.4)', () => {
  it('runs clean reconciliation, separates own funds from unused overdraft, exposes status and metrics', async () => {
    h.bankMock.accounts[0]!.balanceMinor = 166_348;
    h.bankMock.accounts[0]!.availableMinor = 166_348;
    h.bankMock.accounts[0]!.overdraftMinor = 1_000_000;
    h.bankMock.accounts[0]!.availableWithOverdraftMinor = 1_166_348;

    const runRes = await h.call('POST', '/api/v1/bank/reconciliation/run', { token: owner });
    expect(runRes.status).toBe(200);
    const run = runRes.json.run;
    expect(run.status).toBe('completed');
    expect(run.trigger).toBe('manual');
    expect(run.accounts_checked).toBe(1);
    expect(run.own_balance_minor).toBe(166_348);
    expect(run.overdraft_minor).toBe(1_000_000);
    expect(run.anomalies_count).toBe(0);
    expect(run.company_budgets).toHaveLength(1);
    expect(run.company_budgets[0]).toMatchObject({
      companyId,
      monthlyBudgetMinor: 100_000_00,
      spentMinor: 0,
      utilizationPct: 0,
    });

    const stRes = await h.call('GET', '/api/v1/bank/reconciliation/status', { token: owner });
    expect(stRes.status).toBe(200);
    expect(stRes.json.latest.id).toBe(run.id);
    expect(stRes.json.items.length).toBeGreaterThanOrEqual(1);

    const metricsRes = await h.call('GET', '/metrics');
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.text).toContain('uprava_bank_reconcile_runs_total{trigger="manual",result="completed"} 1');
    expect(metricsRes.text).toContain('uprava_bank_reconcile_anomalies 0');
    expect(metricsRes.text).toContain('uprava_bank_own_balance_minor 166348');
  });

  it('detects unmatched outgoing debits and overdraft usage anomalies', async () => {
    const today = new Date().toISOString().slice(0, 10);
    h.bankMock.accounts[0]!.availableMinor = -50_000;
    h.bankMock.operations.push({
      source: 'api',
      sourceFormat: 'mock',
      operationId: 'unmatched-deb-1',
      accountNumber: OUR,
      operationDate: today,
      direction: 'debit',
      amountMinor: 12_500_00,
      currency: '643',
      documentNumber: '999',
      purpose: 'Несанкционированное списание',
      counterparty: { name: 'Неизвестный контрагент' },
    });

    const runRes = await h.call('POST', '/api/v1/bank/reconciliation/run', { token: owner });
    expect(runRes.status).toBe(200);
    const run = runRes.json.run;
    expect(run.anomalies_count).toBeGreaterThanOrEqual(2);
    const kinds = run.anomalies.map((a: any) => a.kind);
    expect(kinds).toContain('overdraft_used');
    expect(kinds).toContain('unmatched_debit');

    const metricsRes = await h.call('GET', '/metrics');
    expect(metricsRes.text).toContain(`uprava_bank_reconcile_anomalies ${run.anomalies_count}`);

    // Restore positive own balance
    h.bankMock.accounts[0]!.availableMinor = 166_348;
  });

  it('detects company budget warning (>=80%) and budget exceeded (>=100%)', async () => {
    // Seed a queued bank payment at 85% of monthly budget (85_000_00 / 100_000_00)
    await h.db.query(
      `INSERT INTO bank_payments(idempotency_key, request_hash, company_id, from_account, recipient, purpose, amount_minor, document_number, status, adapter, created_by)
       VALUES ('rec-warn-1', repeat('a', 64), $1, $2, '{"name":"Vendor"}'::jsonb, 'Серверы', 8500000, 1001, 'executed', 'mock', $3)`,
      [companyId, OUR, h.ownerId],
    );
    const bankProv = createBankProvider({ db: h.db, env: {}, secrets: new InMemorySecretStore() });
    const sched = new BankReconciliationScheduler(
      { db: h.db, bank: bankProv, holdingId: h.holdingId },
      () => new Date(),
      { intervalMs: 0, lookbackDays: 14, budgetWarnPct: 80 },
    );
    const rWarn = await sched.runOnce('scheduler');
    expect(rWarn.anomalies.some((a) => a.kind === 'budget_warning' && a.companyId === companyId)).toBe(true);
    expect(rWarn.company_budgets[0]!.utilizationPct).toBe(85);

    // Push spend to 105% of monthly budget
    await h.db.query(
      `INSERT INTO bank_payments(idempotency_key, request_hash, company_id, from_account, recipient, purpose, amount_minor, document_number, status, adapter, created_by)
       VALUES ('rec-exc-1', repeat('b', 64), $1, $2, '{"name":"Vendor"}'::jsonb, 'Доп. ресурсы', 2000000, 1002, 'executed', 'mock', $3)`,
      [companyId, OUR, h.ownerId],
    );
    const rExc = await sched.runOnce('scheduler');
    expect(rExc.anomalies.some((a) => a.kind === 'budget_exceeded' && a.companyId === companyId)).toBe(true);
    expect(rExc.company_budgets[0]!.utilizationPct).toBe(105);

    // Audit log captured reconciliation runs
    const auditRows = await h.db.query<{ action: string }>(
      `SELECT action FROM audit_log WHERE action = 'bank.reconciliation.run'`,
    );
    expect(auditRows.length).toBeGreaterThanOrEqual(4);
  });

  it('rejects unauthenticated access to reconciliation endpoints', async () => {
    expect((await h.call('GET', '/api/v1/bank/reconciliation/status')).status).toBe(401);
    expect((await h.call('POST', '/api/v1/bank/reconciliation/run')).status).toBe(401);
  });
});
