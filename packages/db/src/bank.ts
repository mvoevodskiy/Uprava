/**
 * Bank layer on top of the treasury: raw bank operations (from the bank API and from imported statement files, one
 * fingerprint), outgoing payments with approval re-check, bank invoices, reconciliation into the double-entry ledger.
 *
 * Invariants:
 *  - the bank is called only OUTSIDE database transactions (claim → call → record);
 *  - a payment is sent only after its approval is re-verified from the database at the moment of sending
 *    (card APPROVED/EXECUTED with the same request hash and amount, or a fresh OPA allow);
 *  - the same payment id never reaches the bank twice (atomic claim approved → sending);
 *  - ledger postings are idempotent (keys bank:payment:<id>, bank:invoice:<id>).
 */
import { createHash } from 'node:crypto';
import { canonicalJson, paramsHash } from '@uprava/core';
import { operationFingerprint, BankError, type BankOperation, type BankPort, type InvoiceRequest } from '@uprava/bank';
import { appendAudit } from './audit';
import { json, one, type Db, type Queryable } from './client';
import { DomainError, guarded } from './errors';
import { getCard } from './cards';
import { accountOf, post } from './treasury';

export interface Recipient { name: string; inn: string; kpp?: string; bik: string; account: string; corrAccount?: string; bankName?: string }

export type BankPaymentStatus = 'requested' | 'awaiting_card' | 'approved' | 'sending' | 'sent' | 'executed' | 'failed' | 'unknown' | 'cancelled' | 'rejected';
export interface BankPaymentRow {
  id: string; company_id: string; initiative_id: string | null; idempotency_key: string; request_hash: string; document_number: number;
  from_account: string; recipient: Recipient; purpose: string; amount_minor: number; status: BankPaymentStatus;
  approval_kind: 'card' | 'opa_allow' | null; card_id: string | null; opa_decision_id: string | null; adapter: string | null; mode: 'draft' | 'pay' | null;
  bank_ref: string | null; error_code: string | null; transaction_id: string | null; created_by: string; created_at: Date; updated_at: Date;
}
export interface BankInvoiceRow {
  id: string; company_id: string; initiative_id: string | null; idempotency_key: string; invoice_number: string; amount_minor: number;
  payer: Record<string, unknown>; bank_invoice_id: string | null; pdf_url: string | null; payment_url: string | null;
  status: 'draft' | 'submitted' | 'executed'; transaction_id: string | null; adapter: string | null; created_at: Date;
}
export interface BankOperationRow {
  id: string; fingerprint: string; occurrence: number; source: 'api' | 'import'; source_format: string; operation_id: string | null; account_number: string;
  operation_date: string; direction: 'credit' | 'debit'; amount_minor: number; currency: string; document_number: string | null; purpose: string | null;
  counterparty: Record<string, unknown>; import_id: string | null; match_status: 'unmatched' | 'matched' | 'ignored' | 'foreign_currency';
  bank_payment_id: string | null; bank_invoice_id: string | null; transaction_id: string | null; created_at: Date;
}

const bad = (field: string, extra: Record<string, unknown> = {}) => new DomainError('bank.invalid_payment', 422, { field, ...extra });

// ───────────────────────── outgoing payments ─────────────────────────

export interface NewBankPayment {
  companyId: string; initiativeId?: string | null; idempotencyKey: string; fromAccount: string; recipient: Recipient;
  purpose: string; amountMinor: number; createdBy: string;
}

export function validatePayment(p: NewBankPayment): void {
  if (!p.idempotencyKey || p.idempotencyKey.length > 64) throw bad('idempotencyKey');
  if (!Number.isSafeInteger(p.amountMinor) || p.amountMinor <= 0) throw bad('amountMinor');
  if (!/^\d{20,22}$/.test(p.fromAccount)) throw bad('fromAccount');
  if (!p.purpose || p.purpose.length > 210) throw bad('purpose');
  const r = p.recipient;
  if (!r?.name?.trim()) throw bad('recipient.name');
  if (!/^(\d{10}|\d{12})$/.test(r.inn ?? '')) throw bad('recipient.inn');
  if (r.kpp !== undefined && !/^(\d{9}|0)$/.test(r.kpp)) throw bad('recipient.kpp');
  if (!/^\d{9}$/.test(r.bik ?? '')) throw bad('recipient.bik');
  if (!/^\d{20,22}$/.test(r.account ?? '')) throw bad('recipient.account');
  if (r.corrAccount !== undefined && !/^\d{20}$/.test(r.corrAccount)) throw bad('recipient.corrAccount');
}

export const paymentRequestHash = (p: Pick<NewBankPayment, 'companyId' | 'fromAccount' | 'recipient' | 'purpose' | 'amountMinor'>) =>
  createHash('sha256').update(canonicalJson({ companyId: p.companyId, fromAccount: p.fromAccount, recipient: p.recipient, purpose: p.purpose, amountMinor: p.amountMinor })).digest('hex');

/** Records a payment REQUEST. Nothing is sent. Same idempotency key + same body → the same row; another body → conflict. */
export async function createBankPayment(q: Queryable, p: NewBankPayment): Promise<{ payment: BankPaymentRow; duplicate: boolean }> {
  validatePayment(p);
  const hash = paymentRequestHash(p);
  const prev = await one<BankPaymentRow>(q, 'SELECT * FROM bank_payments WHERE idempotency_key = $1', [p.idempotencyKey]);
  if (prev) {
    if (prev.request_hash !== hash) throw new DomainError('bank.idempotency_conflict', 409, { idempotencyKey: p.idempotencyKey });
    return { payment: prev, duplicate: true };
  }
  const row = await guarded(one<BankPaymentRow>(q, `INSERT INTO bank_payments(company_id, initiative_id, idempotency_key, request_hash, from_account, recipient, purpose, amount_minor, created_by)
    VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9) RETURNING *`, [p.companyId, p.initiativeId ?? null, p.idempotencyKey, hash, p.fromAccount, json(p.recipient), p.purpose, p.amountMinor, p.createdBy]));
  return { payment: row!, duplicate: false };
}

export async function getBankPayment(q: Queryable, id: string): Promise<BankPaymentRow> {
  const r = await one<BankPaymentRow>(q, 'SELECT * FROM bank_payments WHERE id::text = $1 OR idempotency_key = $1', [id]);
  if (!r) throw new DomainError('bank.payment_not_found', 404, { id });
  return r;
}

export const listBankPayments = (q: Queryable, f: { companyId?: string; status?: string; limit?: number } = {}) =>
  q.query<BankPaymentRow>(`SELECT * FROM bank_payments WHERE ($1::uuid IS NULL OR company_id = $1) AND ($2::text IS NULL OR status = $2) ORDER BY created_at DESC LIMIT $3`,
    [f.companyId ?? null, f.status ?? null, Math.min(f.limit ?? 100, 500)]);

export type PaymentApproval = { kind: 'card'; cardId: string } | { kind: 'opa_allow'; decisionId: string };

export async function markAwaitingCard(q: Queryable, id: string, cardId: string): Promise<void> {
  await q.query(`UPDATE bank_payments SET status = 'awaiting_card', card_id = $2 WHERE id = $1 AND status IN ('requested','awaiting_card')`, [id, cardId]);
}

/** Moves requested/awaiting_card → approved and records what approved it. The approval is verified again at send time. */
export async function approveBankPayment(q: Queryable, id: string, a: PaymentApproval): Promise<BankPaymentRow> {
  const row = await one<BankPaymentRow>(q, `UPDATE bank_payments SET status = 'approved', approval_kind = $2, card_id = coalesce($3::uuid, card_id), opa_decision_id = $4
    WHERE id = $1 AND status IN ('requested','awaiting_card') RETURNING *`, [id, a.kind, a.kind === 'card' ? a.cardId : null, a.kind === 'opa_allow' ? a.decisionId : null]);
  if (!row) throw new DomainError('bank.payment_state', 409, { id, expected: 'requested|awaiting_card' });
  return row;
}

export async function rejectBankPayment(q: Queryable, id: string): Promise<void> {
  await q.query(`UPDATE bank_payments SET status = 'rejected' WHERE id = $1 AND status IN ('requested','awaiting_card')`, [id]);
}

async function verifyApproval(q: Queryable, p: BankPaymentRow, reauthorize?: (p: BankPaymentRow, q: Queryable) => Promise<boolean>): Promise<void> {
  const deny = (reason: string) => new DomainError('bank.not_approved', 403, { reason, paymentId: p.id });
  if (p.approval_kind === 'card') {
    if (!p.card_id) throw deny('card_missing');
    const c = await getCard(q, p.card_id);
    if (!['APPROVED', 'EXECUTED'].includes(c.status)) throw deny('card_not_approved');
    if (c.action_class !== 'payment.outgoing') throw deny('card_class');
    const params = c.params as { bankPaymentId?: string; requestHash?: string };
    if (params.bankPaymentId !== p.id || params.requestHash !== p.request_hash) throw deny('card_params_mismatch');
    if (paramsHash(c.params) !== c.params_hash) throw deny('card_params_changed');
    if (Number(c.amount_minor) !== Number(p.amount_minor)) throw deny('card_amount_mismatch');
    if (paymentRequestHash({ companyId: p.company_id, fromAccount: p.from_account, recipient: p.recipient, purpose: p.purpose, amountMinor: Number(p.amount_minor) }) !== p.request_hash) throw deny('row_tampered');
    return;
  }
  if (p.approval_kind === 'opa_allow') {
    if (!reauthorize || !(await reauthorize(p, q))) throw deny('policy_no_longer_allows');
    return;
  }
  throw deny('no_approval');
}

export interface DispatchDeps {
  bank: BankPort;
  holdingId: string;
  /** Fresh policy evaluation for payments approved by an OPA allow (not by a card). */
  reauthorize?: (p: BankPaymentRow, q: Queryable) => Promise<boolean>;
  actor?: { kind: 'owner' | 'agent' | 'system'; id: string };
}

/**
 * claim (tx) → bank call (no tx) → record (tx). Returns the row after the attempt; sent:false = nothing was sent now
 * (already sent earlier / not approved state). Never sends without verifyApproval passing in the claim transaction.
 */
export async function dispatchBankPayment(db: Db, d: DispatchDeps, id: string): Promise<{ payment: BankPaymentRow; sent: boolean }> {
  const actor = d.actor ?? { kind: 'system' as const, id: 'bank' };
  const claimed = await db.tx(async (q) => {
    const p = await getBankPayment(q, id);
    if (p.status !== 'approved') return { p, claim: false as const };
    await verifyApproval(q, p, d.reauthorize);
    const sub = await accountOf(q, d.holdingId, 'company_subaccount', p.company_id);
    const bal = (await one<{ b: number }>(q, 'SELECT coalesce(sum(amount_minor),0)::bigint AS b FROM ledger_entries WHERE account_id = $1', [sub.id]))!.b;
    if (Number(bal) < Number(p.amount_minor)) throw new DomainError('treasury.insufficient_funds', 409, { balance: bal, debit: p.amount_minor });
    const row = await one<BankPaymentRow>(q, `UPDATE bank_payments SET status = 'sending', adapter = $2, mode = $3 WHERE id = $1 AND status = 'approved' RETURNING *`, [id, d.bank.kind, d.bank.paymentMode]);
    if (!row) return { p, claim: false as const };
    await appendAudit(q, { actorKind: actor.kind, actorId: actor.id, action: 'bank.payment.send', objectType: 'bank_payment', objectId: id, companyId: p.company_id, decision: 'allow',
      payload: { amountMinor: Number(p.amount_minor), approval: p.approval_kind, cardId: p.card_id, adapter: d.bank.kind, mode: d.bank.paymentMode, environment: d.bank.environment } });
    return { p: row, claim: true as const };
  });
  if (!claimed.claim) return { payment: claimed.p, sent: false };
  const p = claimed.p;
  try {
    const sub = await d.bank.submitPayment({
      id: p.id, documentNumber: p.document_number, fromAccount: p.from_account, recipient: p.recipient, purpose: p.purpose, amountMinor: Number(p.amount_minor),
    });
    const payment = await db.tx(async (q) => {
      const row = (await one<BankPaymentRow>(q, `UPDATE bank_payments SET status = 'sent', bank_ref = $2, mode = $3, error_code = NULL WHERE id = $1 RETURNING *`, [id, sub.bankRef, sub.mode]))!;
      await appendAudit(q, { actorKind: actor.kind, actorId: actor.id, action: 'bank.payment.sent', objectType: 'bank_payment', objectId: id, companyId: p.company_id, decision: 'executed', payload: { bankRef: sub.bankRef, mode: sub.mode, status: sub.status } });
      return row;
    });
    return { payment, sent: true };
  } catch (e) {
    const code = e instanceof BankError ? e.code : 'bank.unknown_error';
    // definitive rejection → failed (safe to create a new request); anything else → unknown: the bank may have acted.
    const status: BankPaymentStatus = e instanceof BankError && e.opts.definitive ? 'failed' : 'unknown';
    const payment = await db.tx(async (q) => {
      const row = (await one<BankPaymentRow>(q, 'UPDATE bank_payments SET status = $2, error_code = $3 WHERE id = $1 RETURNING *', [id, status, code]))!;
      await appendAudit(q, { actorKind: actor.kind, actorId: actor.id, action: 'bank.payment.send_failed', objectType: 'bank_payment', objectId: id, companyId: p.company_id, decision: 'failed', payload: { errorCode: code, status } });
      return row;
    });
    return { payment, sent: false };
  }
}

/** Ledger effect of an executed payment: company subaccount → external expense. Idempotent. */
async function settlePayment(q: Queryable, holdingId: string, p: BankPaymentRow): Promise<string | null> {
  if (p.transaction_id) return p.transaction_id;
  const sub = await accountOf(q, holdingId, 'company_subaccount', p.company_id);
  const ext = await accountOf(q, holdingId, 'external_expense');
  const bal = (await one<{ b: number }>(q, 'SELECT coalesce(sum(amount_minor),0)::bigint AS b FROM ledger_entries WHERE account_id = $1', [sub.id]))!.b;
  if (Number(bal) < Number(p.amount_minor)) {
    // The bank already moved the money; the ledger cannot go negative. Keep the bank truth and flag it for the owner.
    await q.query(`UPDATE bank_payments SET status = 'executed', error_code = 'ledger.insufficient_funds' WHERE id = $1`, [p.id]);
    return null;
  }
  const { tx } = await post(q, { idempotencyKey: `bank:payment:${p.id}`, kind: 'spend', companyId: p.company_id, initiativeId: p.initiative_id, cardId: p.card_id, memo: `Банк: платёж ${p.document_number}`,
    entries: [{ accountId: sub.id, amountMinor: -Number(p.amount_minor) }, { accountId: ext.id, amountMinor: Number(p.amount_minor) }] });
  await q.query(`UPDATE bank_payments SET status = 'executed', transaction_id = $2, error_code = NULL WHERE id = $1`, [p.id, tx.id]);
  return tx.id;
}

/** Asks the bank for the payment status (outside tx), then records it and settles the ledger when executed. */
export async function refreshBankPayment(db: Db, d: Pick<DispatchDeps, 'bank' | 'holdingId'>, id: string): Promise<BankPaymentRow> {
  const p = await getBankPayment(db, id);
  if (!p.bank_ref || !['sent', 'unknown', 'executed'].includes(p.status) || p.transaction_id) return p;
  const st = await d.bank.getPaymentStatus(p.bank_ref);
  return db.tx(async (q) => {
    const cur = await getBankPayment(q, id);
    if (cur.transaction_id) return cur;
    await appendAudit(q, { actorKind: 'system', actorId: 'bank', action: 'bank.payment.status', objectType: 'bank_payment', objectId: id, companyId: cur.company_id, decision: 'executed', payload: { status: st.status } });
    if (st.status === 'executed') { await settlePayment(q, d.holdingId, cur); return getBankPayment(q, id); }
    if (st.status === 'failed' || st.status === 'declined') await q.query(`UPDATE bank_payments SET status = 'failed', error_code = 'bank.declined' WHERE id = $1`, [id]);
    else if (st.status === 'cancelled' || st.status === 'deleted') await q.query(`UPDATE bank_payments SET status = 'cancelled' WHERE id = $1`, [id]);
    return getBankPayment(q, id);
  });
}

// ───────────────────────── invoices ─────────────────────────

export interface NewBankInvoice {
  companyId: string; initiativeId?: string | null; idempotencyKey: string; amountMinor: number; description: string;
  payer?: { name?: string; inn?: string; kpp?: string }; dueDate?: string; accountNumber?: string; emails?: string[];
}

export async function issueBankInvoice(db: Db, d: Pick<DispatchDeps, 'bank'>, i: NewBankInvoice): Promise<{ invoice: BankInvoiceRow; duplicate: boolean }> {
  if (!Number.isSafeInteger(i.amountMinor) || i.amountMinor <= 0) throw new DomainError('validation', 422, { field: 'amountMinor' });
  if (!i.idempotencyKey || !i.description) throw new DomainError('validation', 422, { field: 'idempotencyKey' });
  const draft = await db.tx(async (q) => {
    const prev = await one<BankInvoiceRow>(q, 'SELECT * FROM bank_invoices WHERE idempotency_key = $1', [i.idempotencyKey]);
    if (prev) {
      if (Number(prev.amount_minor) !== i.amountMinor || prev.company_id !== i.companyId) throw new DomainError('bank.idempotency_conflict', 409, { idempotencyKey: i.idempotencyKey });
      return { row: prev, fresh: false };
    }
    const n = (await one<{ n: string }>(q, "SELECT nextval('bank_invoice_seq')::text AS n"))!.n;
    const row = await guarded(one<BankInvoiceRow>(q, `INSERT INTO bank_invoices(company_id, initiative_id, idempotency_key, invoice_number, amount_minor, payer, status, adapter)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb,'draft',$7) RETURNING *`, [i.companyId, i.initiativeId ?? null, i.idempotencyKey, n, i.amountMinor, json(i.payer ?? {}), d.bank.kind]));
    return { row: row!, fresh: true };
  });
  if (draft.row.status !== 'draft') return { invoice: draft.row, duplicate: true };
  const req: InvoiceRequest = {
    invoiceNumber: draft.row.invoice_number, dueDate: i.dueDate, accountNumber: i.accountNumber, payer: i.payer, emails: i.emails,
    items: [{ name: i.description, priceMinor: i.amountMinor, quantity: 1, unit: 'шт', vat: 'None' }],
  };
  const res = await d.bank.sendInvoice(req); // outside tx; a BankError leaves the draft, a retry with the same key re-sends the same number
  const invoice = await db.tx(async (q) => {
    const row = (await one<BankInvoiceRow>(q, `UPDATE bank_invoices SET status = 'submitted', bank_invoice_id = $2, pdf_url = $3, payment_url = $4 WHERE id = $1 RETURNING *`,
      [draft.row.id, res.invoiceId, res.pdfUrl, res.paymentUrl ?? null]))!;
    await appendAudit(q, { actorKind: 'system', actorId: 'bank', action: 'bank.invoice.issued', objectType: 'bank_invoice', objectId: row.id, companyId: row.company_id, decision: 'executed', payload: { invoiceNumber: row.invoice_number, amountMinor: Number(row.amount_minor) } });
    return row;
  });
  return { invoice, duplicate: !draft.fresh };
}

async function settleInvoice(q: Queryable, holdingId: string, inv: BankInvoiceRow): Promise<void> {
  if (inv.transaction_id) return;
  const sub = await accountOf(q, holdingId, 'company_subaccount', inv.company_id);
  const psp = await accountOf(q, holdingId, 'psp_clearing');
  const { tx } = await post(q, { idempotencyKey: `bank:invoice:${inv.id}`, kind: 'client_payment', companyId: inv.company_id, initiativeId: inv.initiative_id, memo: `Банк: счёт ${inv.invoice_number}`,
    entries: [{ accountId: sub.id, amountMinor: Number(inv.amount_minor) }, { accountId: psp.id, amountMinor: -Number(inv.amount_minor) }] });
  await q.query(`UPDATE bank_invoices SET status = 'executed', transaction_id = $2 WHERE id = $1`, [inv.id, tx.id]);
}

export async function refreshBankInvoice(db: Db, d: Pick<DispatchDeps, 'bank' | 'holdingId'>, id: string): Promise<BankInvoiceRow> {
  const inv = await one<BankInvoiceRow>(db, 'SELECT * FROM bank_invoices WHERE id::text = $1', [id]);
  if (!inv) throw new DomainError('bank.invoice_not_found', 404, { id });
  if (!inv.bank_invoice_id || inv.transaction_id) return inv;
  const st = await d.bank.getInvoiceStatus(inv.bank_invoice_id);
  return db.tx(async (q) => {
    const cur = (await one<BankInvoiceRow>(q, 'SELECT * FROM bank_invoices WHERE id = $1', [id]))!;
    await appendAudit(q, { actorKind: 'system', actorId: 'bank', action: 'bank.invoice.status', objectType: 'bank_invoice', objectId: id, companyId: cur.company_id, decision: 'executed', payload: { status: st } });
    if (st === 'executed') await settleInvoice(q, d.holdingId, cur);
    return (await one<BankInvoiceRow>(q, 'SELECT * FROM bank_invoices WHERE id = $1', [id]))!;
  });
}

export const listBankInvoices = (q: Queryable, f: { companyId?: string; limit?: number } = {}) =>
  q.query<BankInvoiceRow>('SELECT * FROM bank_invoices WHERE ($1::uuid IS NULL OR company_id = $1) ORDER BY created_at DESC LIMIT $2', [f.companyId ?? null, Math.min(f.limit ?? 100, 500)]);

// ───────────────────────── operations: ingest + reconcile ─────────────────────────

export interface IngestResult { total: number; inserted: number; duplicates: number; matched: number; unmatched: number }

const stripZeros = (s: string | null | undefined) => (s ?? '').replace(/^0+/, '');

/**
 * Stores operations from either source (API statement or imported file) idempotently and reconciles NEW rows.
 * The same operation seen twice — within or across sources — is stored once (fingerprint + occurrence index).
 */
export async function ingestBankOperations(q: Queryable, holdingId: string, ops: BankOperation[], opts: { importId?: string | null } = {}): Promise<IngestResult> {
  const seen = new Map<string, number>();
  const res: IngestResult = { total: ops.length, inserted: 0, duplicates: 0, matched: 0, unmatched: 0 };
  for (const o of ops) {
    const fp = operationFingerprint(o);
    const occurrence = seen.get(fp) ?? 0;
    seen.set(fp, occurrence + 1);
    const foreign = o.currency !== '643';
    const row = await one<BankOperationRow>(q, `INSERT INTO bank_operations(fingerprint, occurrence, source, source_format, operation_id, account_number, operation_date, direction, amount_minor, currency,
        document_number, purpose, counterparty, import_id, match_status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15)
      ON CONFLICT (fingerprint, occurrence) DO NOTHING RETURNING *`,
    [fp, occurrence, o.source, o.sourceFormat, o.operationId ?? null, o.accountNumber, o.operationDate, o.direction, o.amountMinor, o.currency, o.documentNumber ?? null,
      o.purpose ?? null, json(o.counterparty), opts.importId ?? null, foreign ? 'foreign_currency' : 'unmatched']);
    if (!row) { res.duplicates++; continue; }
    res.inserted++;
    if (foreign) { res.unmatched++; continue; }
    (await reconcileOperation(q, holdingId, row)) ? res.matched++ : res.unmatched++;
  }
  return res;
}

async function reconcileOperation(q: Queryable, holdingId: string, op: BankOperationRow): Promise<boolean> {
  if (op.direction === 'debit') {
    const cands = (await q.query<BankPaymentRow>(`SELECT * FROM bank_payments p WHERE p.status IN ('sent','unknown','executed') AND p.amount_minor = $1 AND p.from_account = $2
      AND NOT EXISTS (SELECT 1 FROM bank_operations o WHERE o.bank_payment_id = p.id)`, [op.amount_minor, op.account_number]))
      .filter((p) => (op.document_number && stripZeros(op.document_number) === String(p.document_number)) || (op.purpose && op.purpose.trim() === p.purpose.trim()));
    if (cands.length !== 1) return false;
    const p = cands[0]!;
    const txId = await settlePayment(q, holdingId, p);
    await q.query(`UPDATE bank_operations SET match_status = 'matched', bank_payment_id = $2, transaction_id = $3 WHERE id = $1`, [op.id, p.id, txId]);
    await q.query(`UPDATE bank_payments SET status = 'executed' WHERE id = $1 AND status IN ('sent','unknown')`, [p.id]);
    await appendAudit(q, { actorKind: 'system', actorId: 'bank', action: 'bank.reconcile.payment', objectType: 'bank_payment', objectId: p.id, companyId: p.company_id, decision: 'executed', payload: { operationId: op.id, source: op.source } });
    return true;
  }
  const cands = (await q.query<BankInvoiceRow>(`SELECT * FROM bank_invoices i WHERE i.status = 'submitted' AND i.amount_minor = $1
    AND NOT EXISTS (SELECT 1 FROM bank_operations o WHERE o.bank_invoice_id = i.id)`, [op.amount_minor]))
    .filter((i) => new RegExp(`(?<!\\d)${i.invoice_number}(?!\\d)`).test(op.purpose ?? ''));
  if (cands.length !== 1) return false;
  const inv = cands[0]!;
  await settleInvoice(q, holdingId, inv);
  const txId = (await one<{ transaction_id: string }>(q, 'SELECT transaction_id FROM bank_invoices WHERE id = $1', [inv.id]))!.transaction_id;
  await q.query(`UPDATE bank_operations SET match_status = 'matched', bank_invoice_id = $2, transaction_id = $3 WHERE id = $1`, [op.id, inv.id, txId]);
  await appendAudit(q, { actorKind: 'system', actorId: 'bank', action: 'bank.reconcile.invoice', objectType: 'bank_invoice', objectId: inv.id, companyId: inv.company_id, decision: 'executed', payload: { operationId: op.id, source: op.source } });
  return true;
}

export const listBankOperations = (q: Queryable, f: { status?: string; accountNumber?: string; limit?: number } = {}) =>
  q.query<BankOperationRow>(`SELECT * FROM bank_operations WHERE ($1::text IS NULL OR match_status = $1) AND ($2::text IS NULL OR account_number = $2)
    ORDER BY operation_date DESC, created_at DESC LIMIT $3`, [f.status ?? null, f.accountNumber ?? null, Math.min(f.limit ?? 200, 1000)]);

export interface ImportRecord { fileSha256: string; format: 'csv' | '1c'; filename?: string; encoding: string; accounts: string[]; skipped: number; importedBy?: string | null }

/** Records the file (dedupe on sha256) and ingests its operations. A re-uploaded identical file is a no-op. */
export async function recordImportAndIngest(q: Queryable, holdingId: string, rec: ImportRecord, ops: BankOperation[]): Promise<{ duplicateFile: boolean; importId: string | null; result: IngestResult }> {
  const prev = await one<{ id: string }>(q, 'SELECT id FROM bank_imports WHERE file_sha256 = $1', [rec.fileSha256]);
  if (prev) return { duplicateFile: true, importId: prev.id, result: { total: ops.length, inserted: 0, duplicates: ops.length, matched: 0, unmatched: 0 } };
  const imp = (await one<{ id: string }>(q, `INSERT INTO bank_imports(file_sha256, format, filename, encoding, accounts, ops_total, ops_new, ops_skipped, imported_by)
    VALUES ($1,$2,$3,$4,$5::jsonb,$6,0,$7,$8) RETURNING id`, [rec.fileSha256, rec.format, rec.filename ?? null, rec.encoding, json(rec.accounts), ops.length, rec.skipped, rec.importedBy ?? null]))!;
  const result = await ingestBankOperations(q, holdingId, ops, { importId: imp.id });
  await q.query('UPDATE bank_imports SET ops_new = $2 WHERE id = $1', [imp.id, result.inserted]);
  return { duplicateFile: false, importId: imp.id, result };
}
