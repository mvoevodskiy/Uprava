/**
 * In-memory bank for development and tests (default adapter until the owner switches bank.adapter).
 * Same contract as the real adapter: payment dedupe on id, kopecks, statements with cursor paging.
 */
import { createHash } from 'node:crypto';
import {
  BankError,
  type BankAccount, type BankCallObserver, type BankOperation, type BankPort, type InvoiceRequest, type InvoiceResult, type InvoiceStatus,
  type OutgoingPaymentRequest, type OutgoingStatus, type PaymentMode, type PaymentStatusResult, type PaymentSubmission, type StatementPage, type StatementQuery,
} from './types';

export class MockBankAdapter implements BankPort {
  readonly kind = 'mock' as const;
  readonly environment = 'sandbox' as const;
  readonly accounts: BankAccount[] = [{
    accountNumber: '40702810000000000001', name: 'Расчётный счёт (мок)', currency: '643', status: 'NORM', main: true, bankBik: '044525974',
    accountType: 'Current', balanceMinor: 0, availableMinor: 0, overdraftMinor: 0, availableWithOverdraftMinor: 0,
  }];
  readonly operations: BankOperation[] = [];
  readonly payments = new Map<string, { req: OutgoingPaymentRequest; hash: string; status: OutgoingStatus; bankRef: string }>();
  readonly invoices = new Map<string, { req: InvoiceRequest; status: InvoiceStatus }>();
  private seq = 0;

  constructor(public paymentMode: PaymentMode = 'draft', public onCall?: BankCallObserver) {}

  private async audit(operation: Parameters<BankCallObserver>[0]['operation'], path: string, ok = true, errorCode?: string) {
    await this.onCall?.({ adapter: 'mock', operation, method: 'MOCK', path, requestId: `mock-${++this.seq}`, ok, durationMs: 0, errorCode });
  }

  async listAccounts(): Promise<BankAccount[]> { await this.audit('accounts', '/accounts'); return this.accounts.map((a) => ({ ...a })); }

  async getStatement(q: StatementQuery): Promise<StatementPage> {
    await this.audit('statement', '/statement');
    const from = q.from.toISOString().slice(0, 10);
    const to = q.to?.toISOString().slice(0, 10);
    const all = this.operations.filter((o) => o.accountNumber === q.accountNumber && o.operationDate >= from && (!to || o.operationDate < to));
    const start = q.cursor ? Number(q.cursor) : 0;
    const limit = q.limit ?? 1000;
    const page = all.slice(start, start + limit);
    return { operations: page, nextCursor: start + limit < all.length ? String(start + limit) : undefined };
  }

  async submitPayment(r: OutgoingPaymentRequest): Promise<PaymentSubmission> {
    const hash = createHash('sha256').update(JSON.stringify([r.fromAccount, r.recipient, r.purpose, r.amountMinor])).digest('hex');
    const prev = this.payments.get(r.id);
    if (prev) {
      if (prev.hash !== hash) { await this.audit('payment.submit', '/payments', false, 'bank.validation'); throw new BankError('bank.validation', 'payment id reused with another body', { httpStatus: 422, definitive: true }); }
      await this.audit('payment.submit', '/payments');
      return { mode: this.paymentMode, bankRef: prev.bankRef, status: prev.status };
    }
    const bankRef = this.paymentMode === 'pay' ? r.id : `mock-doc-${this.payments.size + 1}`;
    const status: OutgoingStatus = this.paymentMode === 'pay' ? 'in_progress' : 'draft';
    this.payments.set(r.id, { req: r, hash, status, bankRef });
    await this.audit('payment.submit', '/payments');
    return { mode: this.paymentMode, bankRef, status };
  }

  async getPaymentStatus(bankRef: string): Promise<PaymentStatusResult> {
    await this.audit('payment.status', '/payments/status');
    const p = [...this.payments.values()].find((x) => x.bankRef === bankRef);
    if (!p) throw new BankError('bank.not_found', 'unknown payment', { httpStatus: 404, definitive: true });
    return { status: p.status };
  }

  /** Test/dev helper: the bank executed the payment — status flips and a debit appears in the statement. */
  execute(paymentId: string, date = new Date().toISOString().slice(0, 10)): void {
    const p = this.payments.get(paymentId);
    if (!p) throw new Error(`unknown payment ${paymentId}`);
    p.status = 'executed';
    this.operations.push({
      source: 'api', sourceFormat: 'mock', operationId: `op-${this.operations.length + 1}`, accountNumber: p.req.fromAccount, operationDate: date,
      direction: 'debit', amountMinor: p.req.amountMinor, currency: '643', documentNumber: String(p.req.documentNumber), purpose: p.req.purpose,
      counterparty: { name: p.req.recipient.name, inn: p.req.recipient.inn, account: p.req.recipient.account, bik: p.req.recipient.bik },
    });
  }

  /** Test/dev helper: an incoming transfer. */
  credit(op: Omit<BankOperation, 'source' | 'sourceFormat' | 'direction' | 'currency'> & { currency?: string }): void {
    this.operations.push({ source: 'api', sourceFormat: 'mock', direction: 'credit', currency: '643', ...op });
  }

  async sendInvoice(r: InvoiceRequest): Promise<InvoiceResult> {
    await this.audit('invoice.send', '/invoices');
    const invoiceId = `00000000-0000-4000-8000-${String(this.invoices.size + 1).padStart(12, '0')}`;
    this.invoices.set(invoiceId, { req: r, status: 'submitted' });
    return { invoiceId, pdfUrl: `https://mock.bank.local/invoice/${invoiceId}.pdf` };
  }

  async getInvoiceStatus(invoiceId: string): Promise<InvoiceStatus> {
    await this.audit('invoice.status', '/invoices/status');
    const i = this.invoices.get(invoiceId);
    if (!i) throw new BankError('bank.not_found', 'unknown invoice', { httpStatus: 404, definitive: true });
    return i.status;
  }
}
