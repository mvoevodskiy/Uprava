/** Treasury: double-entry ledger, invoices, idempotent T-Bank webhooks, owner payout eligibility (Δ9). */
import { ownerShareMinor, type PaymentProvider } from '@uprava/core';
import { json, one, type Queryable } from './client';
import { DomainError, guarded, mapPgError } from './errors';
import { getSetting } from './settings';

export type AccountKind = 'holding_cash' | 'development_fund' | 'company_subaccount' | 'owner_payable' | 'psp_clearing' | 'external_expense';
export interface AccountRow { id: string; holding_id: string; kind: AccountKind; company_id: string | null; name: string; allow_negative: boolean }
export interface TxRow { id: string; idempotency_key: string; kind: string; company_id: string | null; initiative_id: string | null; card_id: string | null; reverses_id: string | null; memo: string | null; created_at: Date }

const HOLDING_ACCOUNTS: Array<[AccountKind, string, boolean]> = [
  ['holding_cash', 'Касса холдинга', false],
  ['development_fund', 'Фонд развития', false],
  ['owner_payable', 'К выплате владельцу', false],
  ['psp_clearing', 'Расчёты с Т-Банком', true],
  ['external_expense', 'Внешние расходы', true],
];

export async function ensureHoldingAccounts(q: Queryable, holdingId: string): Promise<void> {
  for (const [kind, name, neg] of HOLDING_ACCOUNTS) {
    const ex = await one(q, 'SELECT 1 FROM treasury_accounts WHERE holding_id = $1 AND kind = $2 AND company_id IS NULL', [holdingId, kind]);
    if (!ex) await q.query('INSERT INTO treasury_accounts(holding_id, kind, name, allow_negative) VALUES ($1,$2,$3,$4)', [holdingId, kind, name, neg]);
  }
}

export async function accountOf(q: Queryable, holdingId: string, kind: AccountKind, companyId?: string): Promise<AccountRow> {
  const r = await one<AccountRow>(q, `SELECT * FROM treasury_accounts WHERE holding_id = $1 AND kind = $2 AND company_id IS NOT DISTINCT FROM $3`, [holdingId, kind, companyId ?? null]);
  if (!r) throw new DomainError('treasury.account_not_found', 404, { kind, companyId });
  return r;
}

export interface Posting {
  idempotencyKey: string;
  kind: string;
  companyId?: string | null;
  initiativeId?: string | null;
  cardId?: string | null;
  memo?: string;
  entries: Array<{ accountId: string; amountMinor: number }>;
}

/**
 * Posts a balanced transaction. Same idempotency key → the existing transaction, no second effect.
 * Balance and non-negative subaccount are enforced by the deferred DB trigger at commit.
 */
export async function post(q: Queryable, p: Posting): Promise<{ tx: TxRow; duplicate: boolean }> {
  const prev = await one<TxRow>(q, 'SELECT * FROM transactions WHERE idempotency_key = $1', [p.idempotencyKey]);
  if (prev) return { tx: prev, duplicate: true };
  if (p.entries.length < 2 || p.entries.some((e) => !Number.isSafeInteger(e.amountMinor) || e.amountMinor === 0)) throw new DomainError('treasury.invalid_entries', 422);
  if (p.entries.reduce((s, e) => s + e.amountMinor, 0) !== 0) throw new DomainError('treasury.unbalanced', 422);
  const tx = await guarded(one<TxRow>(q, `INSERT INTO transactions(idempotency_key, kind, company_id, initiative_id, card_id, memo) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [p.idempotencyKey, p.kind, p.companyId ?? null, p.initiativeId ?? null, p.cardId ?? null, p.memo ?? null]));
  for (const e of p.entries) await guarded(q.query('INSERT INTO ledger_entries(transaction_id, account_id, amount_minor) VALUES ($1,$2,$3)', [tx!.id, e.accountId, e.amountMinor]));
  return { tx: tx!, duplicate: false };
}

/** Pre-check before commit so callers get a clean error instead of a deferred-trigger failure. */
export async function assertCovers(q: Queryable, accountId: string, debitMinor: number): Promise<void> {
  const a = await one<{ allow_negative: boolean; bal: number }>(q, `SELECT a.allow_negative, coalesce(sum(e.amount_minor),0)::bigint AS bal
    FROM treasury_accounts a LEFT JOIN ledger_entries e ON e.account_id = a.id WHERE a.id = $1 GROUP BY a.id`, [accountId]);
  if (a && !a.allow_negative && a.bal - debitMinor < 0) throw new DomainError('treasury.insufficient_funds', 409, { balance: a.bal, debit: debitMinor });
}

export const balances = (q: Queryable, holdingId: string) =>
  q.query<{ id: string; kind: AccountKind; company_id: string | null; name: string; balance_minor: number; company_archived: boolean }>(`
    SELECT a.id, a.kind, a.company_id, a.name, coalesce(sum(e.amount_minor),0)::bigint AS balance_minor,
           coalesce(bool_or(c.archived_at IS NOT NULL), false) AS company_archived
      FROM treasury_accounts a LEFT JOIN ledger_entries e ON e.account_id = a.id LEFT JOIN companies c ON c.id = a.company_id
     WHERE a.holding_id = $1 GROUP BY a.id ORDER BY a.kind, a.name`, [holdingId]);

export const ledger = (q: Queryable, f: { companyId?: string; limit?: number } = {}) =>
  q.query<TxRow & { entries: Array<{ account_id: string; amount_minor: number }> }>(`
    SELECT t.*, (SELECT json_agg(json_build_object('account_id', e.account_id, 'amount_minor', e.amount_minor) ORDER BY e.id)
                   FROM ledger_entries e WHERE e.transaction_id = t.id) AS entries
      FROM transactions t WHERE ($1::uuid IS NULL OR t.company_id = $1) ORDER BY t.created_at DESC, t.id LIMIT $2`, [f.companyId ?? null, f.limit ?? 200]);

/** Sum of ledger entries must be zero over the whole book. */
export async function bookIsBalanced(q: Queryable): Promise<boolean> {
  return (await one<{ s: number }>(q, 'SELECT coalesce(sum(amount_minor),0)::bigint AS s FROM ledger_entries'))!.s === 0;
}

// ── invoices & webhooks ──

export interface InvoiceRow { id: string; company_id: string; initiative_id: string; order_id: string; provider_payment_id: string | null; amount_minor: number; idempotency_key: string; status: string; is_sandbox: boolean }

export async function createInvoice(q: Queryable, provider: PaymentProvider, i: { companyId: string; initiativeId: string; amountMinor: number; description: string; idempotencyKey: string }) {
  const ex = await one<InvoiceRow>(q, 'SELECT * FROM payment_invoices WHERE idempotency_key = $1', [i.idempotencyKey]);
  if (ex) return { invoice: ex, duplicate: true, paymentUrl: null as string | null };
  const orderId = `U-${i.idempotencyKey}`;
  const res = await provider.init({ orderId, amountMinor: i.amountMinor, description: i.description, idempotencyKey: i.idempotencyKey });
  const invoice = await guarded(one<InvoiceRow>(q, `INSERT INTO payment_invoices(company_id, initiative_id, order_id, provider_payment_id, amount_minor, idempotency_key, status, is_sandbox)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [i.companyId, i.initiativeId, orderId, res.paymentId, i.amountMinor, i.idempotencyKey, res.status, provider.isSandbox]));
  return { invoice: invoice!, duplicate: false, paymentUrl: res.paymentUrl };
}

export type WebhookResult =
  | { effect: 'credited'; transactionId: string; companyId: string; amountMinor: number }
  | { effect: 'duplicate' } | { effect: 'rejected_signature' } | { effect: 'recorded'; status: string } | { effect: 'unknown_invoice' };

/**
 * T-Bank notification: signature first (forged bodies never consume the dedupe key), then
 * dedupe on PaymentId:Status, then one client_payment transaction (subaccount +, PSP clearing −).
 */
export async function ingestTbankWebhook(q: Queryable, provider: PaymentProvider, holdingId: string, body: Record<string, unknown>): Promise<WebhookResult> {
  if (!provider.verifyNotification(body)) return { effect: 'rejected_signature' };
  const paymentId = String(body.PaymentId);
  const status = String(body.Status);
  const amount = Number(body.Amount);
  const { Token: _t, ...safe } = body;
  const ins = await q.query<{ id: number }>(`INSERT INTO payment_webhooks(dedupe_key, provider_payment_id, status, amount_minor, signature_valid, payload)
    VALUES ($1,$2,$3,$4,true,$5::jsonb) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [`${paymentId}:${status}`, paymentId, status, amount, json(safe)]);
  if (ins.length === 0) return { effect: 'duplicate' };
  const inv = await one<InvoiceRow>(q, 'SELECT * FROM payment_invoices WHERE order_id = $1', [String(body.OrderId)]);
  if (!inv) return { effect: 'unknown_invoice' };
  await q.query('UPDATE payment_invoices SET status = $2 WHERE id = $1', [inv.id, status]);
  if (status !== 'CONFIRMED') return { effect: 'recorded', status };
  if (amount !== inv.amount_minor) throw new DomainError('treasury.amount_mismatch', 422, { expected: inv.amount_minor, got: amount });
  const sub = await accountOf(q, holdingId, 'company_subaccount', inv.company_id);
  const psp = await accountOf(q, holdingId, 'psp_clearing');
  const { tx } = await post(q, {
    idempotencyKey: `tbank:${paymentId}:CONFIRMED`, kind: 'client_payment', companyId: inv.company_id, initiativeId: inv.initiative_id,
    memo: `Т-Банк ${paymentId}`, entries: [{ accountId: sub.id, amountMinor: amount }, { accountId: psp.id, amountMinor: -amount }],
  });
  return { effect: 'credited', transactionId: tx.id, companyId: inv.company_id, amountMinor: amount };
}

// ── owner payout (treasury.owner_payout) ──

export interface PayoutEligibility { eligible: boolean; reason?: string; shareMinor?: number; capRemainingMinor?: number }

/** Can a credit produce an owner payout? Empty share table → no (percent is never invented) [v0.4, 03/07]. */
export async function ownerPayoutEligibility(q: Queryable, holdingId: string, transactionId: string): Promise<PayoutEligibility> {
  const tx = await one<TxRow>(q, 'SELECT * FROM transactions WHERE id = $1', [transactionId]).catch(() => undefined);
  if (!tx) return { eligible: false, reason: 'transaction_not_found' };
  if (!['client_payment', 'internal_act'].includes(tx.kind)) return { eligible: false, reason: 'not_a_credit' };
  const already = await one(q, 'SELECT 1 FROM owner_payouts WHERE source_transaction_id = $1', [transactionId]);
  if (already) return { eligible: false, reason: 'already_accrued' };
  const share = await one<{ share_bps: number }>(q, `SELECT r.share_bps FROM share_tables t JOIN share_rows r ON r.share_table_id = t.id AND r.share_key = 'owner'
    WHERE t.holding_id = $1 ORDER BY t.version DESC LIMIT 1`, [holdingId]);
  if (!share) return { eligible: false, reason: 'shares_not_set' };
  const credit = (await one<{ s: number }>(q, `SELECT coalesce(sum(e.amount_minor),0)::bigint AS s FROM ledger_entries e JOIN treasury_accounts a ON a.id = e.account_id
    WHERE e.transaction_id = $1 AND a.kind IN ('company_subaccount','holding_cash') AND e.amount_minor > 0`, [transactionId]))!.s;
  const shareMinor = ownerShareMinor(credit, { ownerBps: share.share_bps }) ?? 0;
  if (shareMinor <= 0) return { eligible: false, reason: 'zero_share' };
  const cap = await getSetting<number>(q, 'payout.owner.max');
  const used = (await one<{ s: number }>(q, `SELECT coalesce(sum(amount_minor),0)::bigint AS s FROM owner_payouts
    WHERE date_trunc('month', created_at AT TIME ZONE 'Europe/Moscow') = date_trunc('month', now() AT TIME ZONE 'Europe/Moscow')`))!.s;
  if (used + shareMinor > cap) return { eligible: false, reason: 'monthly_cap', shareMinor, capRemainingMinor: Math.max(0, cap - used) };
  return { eligible: true, shareMinor, capRemainingMinor: cap - used - shareMinor };
}

export { mapPgError };
