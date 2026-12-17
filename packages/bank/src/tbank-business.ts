/**
 * T-Bank Business (T-API) adapter for BankPort.
 *
 * Source: official OpenAPI spec https://business.tbank.ru/openapi/docs/openapi.yaml and
 * https://developer.tbank.ru/docs/api (fetched 2026-12-14). Methods used:
 *   GET  /api/v4/bank-accounts                     — accounts + balances   (scope .../bank-accounts/get)
 *   GET  /api/v1/statement                         — operations, cursor paging (scope: statement)
 *   POST /api/v1/payment/create                    — payment order DRAFT, signed by a person in the cabinet
 *                                                    (scope .../payments/draft/create)
 *   POST /api/v1/payment/status                    — draft statuses by documentIds
 *   POST /api/v1/payment/ruble-transfer/pay        — execute payment (secured host, mTLS; scope .../payments/rub-pay);
 *                                                    bank dedupes on body.id per company
 *   GET  /api/v1/payment/{paymentId}               — status of a paid payment (secured host)
 *   POST /api/v1/invoice/send                      — issue an invoice to a counterparty
 *   GET  /api/v1/openapi/invoice/{invoiceId}/info  — invoice status
 * Hosts (OpenAPI servers): production https://business.tbank.ru/openapi, secured https://secured-openapi.tbank.ru;
 * sandbox https://business.tbank.ru/openapi/sandbox, secured sandbox https://business.tbank.ru/openapi/sandbox/secured.
 * Sandbox auth: "Bearer TBankSandboxToken", no certificate. Errors: { errorId, errorMessage, errorCode, errorDetails }.
 * Dates in requests/responses are ISO 8601 UTC. Amounts are rubles (decimal) on the wire; kopecks inside Uprava.
 */
import { randomUUID } from 'node:crypto';
import { HttpTransportError, nodeHttpTransport, type HttpTransport, type TlsOptions } from './http';
import {
  BankError, minorToRub, rubToMinor,
  type BankAccount, type BankCallEvent, type BankCallObserver, type BankEnvironment, type BankOperation, type BankPort,
  type InvoiceRequest, type InvoiceResult, type InvoiceStatus, type OutgoingPaymentRequest, type OutgoingStatus,
  type PaymentMode, type PaymentStatusResult, type PaymentSubmission, type StatementPage, type StatementQuery,
} from './types';

export const TBANK_SANDBOX_TOKEN = 'TBankSandboxToken';

export interface TBankBusinessConfig {
  environment: BankEnvironment;
  /** Regular T-API host (no mTLS). */
  baseUrl: string;
  /** Host for secured methods (ruble-transfer/pay, payment status): mTLS in production. */
  securedBaseUrl: string;
  /** Resolves the bearer token at call time (from the secret store by reference); never stored on the instance. */
  token: () => string | undefined;
  tls?: () => TlsOptions | undefined;
  paymentMode: PaymentMode;
  timeoutMs: number;
  statementPageLimit?: number;
  onCall?: BankCallObserver;
  transport?: HttpTransport;
}

type Op = BankCallEvent['operation'];

const DRAFT_STATUS: Record<string, OutgoingStatus> = {
  DRAFT: 'draft', DELETED: 'deleted', UNSIGNED: 'unsigned', SIGNED: 'signed', SUBMITTED: 'submitted',
  EXECUTED: 'executed', CANCELLED: 'cancelled', DECLINED: 'declined',
};
const PAY_STATUS: Record<string, OutgoingStatus> = { IN_PROGRESS: 'in_progress', EXECUTED: 'executed', FAILED: 'failed', CANCELLED: 'cancelled' };
const INVOICE_STATUS: Record<string, InvoiceStatus> = { DRAFT: 'draft', SUBMITTED: 'submitted', EXECUTED: 'executed' };

const s = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const isoDate = (v: unknown): string => {
  const t = s(v); if (!t) throw new BankError('bank.bad_response', 'operationDate missing', { definitive: true });
  return t.slice(0, 10);
};

export class TBankBusinessAdapter implements BankPort {
  readonly kind = 'tbank_business' as const;
  readonly environment: BankEnvironment;
  readonly paymentMode: PaymentMode;
  private readonly transport: HttpTransport;

  constructor(private readonly cfg: TBankBusinessConfig) {
    this.environment = cfg.environment;
    this.paymentMode = cfg.paymentMode;
    this.transport = cfg.transport ?? nodeHttpTransport;
    for (const u of [cfg.baseUrl, cfg.securedBaseUrl]) {
      const url = new URL(u);
      if (url.username || url.password || url.search) throw new BankError('bank.not_configured', 'bank URL must not carry credentials or query', { definitive: true });
    }
  }

  private bearer(): string {
    const t = this.cfg.token();
    if (t) return t;
    if (this.environment === 'sandbox') return TBANK_SANDBOX_TOKEN;
    throw new BankError('bank.not_configured', 'T-API token is not configured (secret reference did not resolve)', { definitive: true });
  }

  private async call<T>(op: Op, method: 'GET' | 'POST', secured: boolean, path: string, o: { query?: Record<string, string | number | boolean | undefined>; body?: unknown } = {}): Promise<{ status: number; json: T }> {
    const root = (secured ? this.cfg.securedBaseUrl : this.cfg.baseUrl).replace(/\/+$/, '');
    const url = new URL(root + path);
    for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const tls = this.cfg.tls?.();
    if (secured && this.environment === 'production' && !(tls?.cert && tls?.key)) {
      throw new BankError('bank.not_configured', 'mTLS certificate is required for secured T-API methods in production', { definitive: true });
    }
    const requestId = randomUUID();
    const started = Date.now();
    const ev: BankCallEvent = { adapter: this.kind, operation: op, method, path, requestId, ok: false, durationMs: 0 };
    const report = async (patch: Partial<BankCallEvent>) => { try { await this.cfg.onCall?.({ ...ev, ...patch, durationMs: Date.now() - started }); } catch { /* audit sink errors must not mask the bank result */ } };
    let res;
    try {
      res = await this.transport({
        method, url, timeoutMs: this.cfg.timeoutMs, tls,
        headers: { authorization: `Bearer ${this.bearer()}`, 'x-request-id': requestId, accept: 'application/json', ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
      });
    } catch (e) {
      if (e instanceof BankError) { await report({ errorCode: e.code }); throw e; }
      const kind = e instanceof HttpTransportError ? e.kind : 'network';
      const code = kind === 'timeout' ? 'bank.timeout' : 'bank.network';
      await report({ errorCode: code });
      // A timeout after sending may still have been executed by the bank: not definitive.
      throw new BankError(code, `T-API ${method} ${path}: ${kind}`, { definitive: false });
    }
    let parsed: unknown;
    try { parsed = res.body ? JSON.parse(res.body) : undefined; } catch { parsed = undefined; }
    if (res.status >= 200 && res.status < 300) {
      await report({ status: res.status, ok: true });
      return { status: res.status, json: parsed as T };
    }
    const err = (parsed && typeof parsed === 'object' ? parsed : {}) as { errorId?: string; errorCode?: string; errorMessage?: string };
    const code = res.status === 401 ? 'bank.auth' : res.status === 403 ? 'bank.forbidden' : res.status === 404 ? 'bank.not_found'
      : res.status === 400 || res.status === 422 ? 'bank.validation' : res.status === 429 ? 'bank.rate_limited' : 'bank.unavailable';
    await report({ status: res.status, errorCode: code, bankErrorId: err.errorId });
    // 4xx = rejected before execution; 5xx = unknown outcome.
    throw new BankError(code, `T-API ${method} ${path} → ${res.status}${err.errorCode ? ' ' + err.errorCode : ''}`, {
      httpStatus: res.status, bankErrorId: err.errorId, bankErrorCode: err.errorCode, definitive: res.status < 500,
    });
  }

  async listAccounts(): Promise<BankAccount[]> {
    const { json } = await this.call<unknown[]>('accounts', 'GET', false, '/api/v4/bank-accounts');
    if (!Array.isArray(json)) throw new BankError('bank.bad_response', 'accounts: array expected', { definitive: true });
    return json.map((raw) => {
      const a = raw as Record<string, any>;
      const bal = (a.balance ?? {}) as Record<string, unknown>;
      // Own funds only: realOtb excludes overdraft (fallback to balance.balance; never use otb as own funds).
      const availableMinor = rubToMinor(bal.realOtb ?? bal.balance ?? 0);
      const balanceMinor = rubToMinor(bal.balance ?? bal.realOtb ?? 0);
      const hasOtb = bal.otb !== undefined && bal.otb !== null;
      const otbMinor = hasOtb ? rubToMinor(bal.otb) : availableMinor;
      const overdraftMinor = hasOtb ? Math.max(0, otbMinor - availableMinor) : 0;
      return {
        accountNumber: String(a.accountNumber), name: String(a.name ?? ''), currency: String(a.currency ?? ''), status: String(a.status ?? ''),
        main: a.mainFlag === 'Y', bankBik: String(a.bankBik ?? ''), accountType: String(a.accountType ?? ''),
        balanceMinor, availableMinor, overdraftMinor, availableWithOverdraftMinor: otbMinor,
      };
    });
  }

  async getStatement(q: StatementQuery): Promise<StatementPage> {
    if (!/^\d{20}$/.test(q.accountNumber)) throw new BankError('bank.invalid_request', 'accountNumber must be 20 digits', { definitive: true });
    const { json } = await this.call<Record<string, any>>('statement', 'GET', false, '/api/v1/statement', {
      query: {
        accountNumber: q.accountNumber, from: q.from.toISOString(), to: q.to?.toISOString(), cursor: q.cursor,
        limit: q.limit ?? this.cfg.statementPageLimit ?? 1000, operationStatus: 'Transaction', withBalances: q.cursor ? undefined : true,
      },
    });
    if (!json || !Array.isArray(json.operations)) throw new BankError('bank.bad_response', 'statement: operations expected', { definitive: true });
    const ops: BankOperation[] = json.operations.map((o: Record<string, any>) => {
      const dir = o.typeOfOperation === 'Credit' ? 'credit' : o.typeOfOperation === 'Debit' ? 'debit' : undefined;
      if (!dir) throw new BankError('bank.bad_response', 'statement: typeOfOperation must be Credit or Debit', { definitive: true });
      const cp = (o.counterParty ?? {}) as Record<string, unknown>;
      return {
        source: 'api', sourceFormat: 'tbank_business', operationId: s(o.operationId), accountNumber: s(o.accountNumber) ?? q.accountNumber,
        operationDate: isoDate(o.operationDate), direction: dir, amountMinor: Math.abs(rubToMinor(o.accountAmount ?? o.operationAmount)),
        currency: s(o.accountCurrencyDigitalCode) ?? '643', documentNumber: s(o.documentNumber), documentDate: s(o.docDate)?.slice(0, 10),
        purpose: s(o.payPurpose) ?? s(o.description),
        counterparty: { name: s(cp.name), inn: s(cp.inn), kpp: s(cp.kpp), account: s(cp.account), bik: s(cp.bankBic), bankName: s(cp.bankName), corrAccount: s(cp.corrAccount) },
      } satisfies BankOperation;
    });
    const b = json.balances as Record<string, unknown> | undefined;
    return {
      operations: ops, nextCursor: s(json.nextCursor),
      openingBalanceMinor: b?.balanceBegin !== undefined ? rubToMinor(b.balanceBegin) : undefined,
      closingBalanceMinor: b?.balanceEnd !== undefined ? rubToMinor(b.balanceEnd) : undefined,
    };
  }

  async submitPayment(r: OutgoingPaymentRequest): Promise<PaymentSubmission> {
    if (!r.id || r.id.length > 64) throw new BankError('bank.invalid_request', 'payment id must be 1..64 chars', { definitive: true });
    if (!Number.isSafeInteger(r.amountMinor) || r.amountMinor <= 0) throw new BankError('bank.invalid_request', 'amount must be positive kopecks', { definitive: true });
    if (r.purpose.length > 210) throw new BankError('bank.invalid_request', 'purpose longer than 210', { definitive: true });
    if (this.paymentMode === 'pay') {
      await this.call('payment.submit', 'POST', true, '/api/v1/payment/ruble-transfer/pay', {
        body: {
          id: r.id,
          from: { accountNumber: r.fromAccount },
          to: { name: r.recipient.name, inn: r.recipient.inn, kpp: r.recipient.kpp, bik: r.recipient.bik, bankName: r.recipient.bankName, corrAccountNumber: r.recipient.corrAccount, accountNumber: r.recipient.account },
          purpose: r.purpose, documentNumber: r.documentNumber, executionOrder: r.executionOrder ?? 5, amount: minorToRub(r.amountMinor),
          meta: { upravaPaymentId: r.id },
        },
      });
      return { mode: 'pay', bankRef: r.id, status: 'in_progress' };
    }
    if (r.documentNumber < 1 || r.documentNumber > 999_999) throw new BankError('bank.invalid_request', 'documentNumber must be 1..999999', { definitive: true });
    const { json } = await this.call<{ documentId?: string }>('payment.submit', 'POST', false, '/api/v1/payment/create', {
      body: {
        documentNumber: String(r.documentNumber), amount: minorToRub(r.amountMinor), recipientName: r.recipient.name, inn: r.recipient.inn,
        kpp: r.recipient.kpp || '0', bankAcnt: r.recipient.account, bankBik: r.recipient.bik, accountNumber: r.fromAccount, paymentPurpose: r.purpose,
        executionOrder: r.executionOrder ?? 5, recipientCorrAccountNumber: r.recipient.corrAccount,
        // Not a budget payment: T-API asks for "0" in every tax field.
        taxPayerStatus: '0', kbk: '0', oktmo: '0', taxEvidence: '0', taxPeriod: '0', uin: '0', taxDocNumber: '0', taxDocDate: '0',
      },
    });
    if (!json?.documentId) throw new BankError('bank.bad_response', 'payment/create: documentId missing', { definitive: false });
    return { mode: 'draft', bankRef: json.documentId, status: 'draft' };
  }

  async getPaymentStatus(bankRef: string): Promise<PaymentStatusResult> {
    if (this.paymentMode === 'pay') {
      const { json } = await this.call<{ status?: string; errorMessage?: string }>('payment.status', 'GET', true, `/api/v1/payment/${encodeURIComponent(bankRef)}`);
      const st = PAY_STATUS[String(json?.status)];
      if (!st) throw new BankError('bank.bad_response', 'payment status: unknown value', { definitive: true });
      return { status: st, message: s(json.errorMessage) };
    }
    const { json } = await this.call<{ result?: Array<{ documentId: string; status: string; comment?: string }>; resultError?: Array<{ documentId: string; errorCode: string; errorMessage: string }> }>(
      'payment.status', 'POST', false, '/api/v1/payment/status', { body: { documentIds: [bankRef] } });
    const hit = json?.result?.find((x) => x.documentId === bankRef);
    if (hit) {
      const st = DRAFT_STATUS[hit.status];
      if (!st) throw new BankError('bank.bad_response', 'draft status: unknown value', { definitive: true });
      return { status: st, message: s(hit.comment) };
    }
    const err = json?.resultError?.find((x) => x.documentId === bankRef);
    if (err) throw new BankError('bank.not_found', `payment/status: ${err.errorCode}`, { bankErrorCode: err.errorCode, definitive: true });
    throw new BankError('bank.bad_response', 'payment/status: document not in response', { definitive: true });
  }

  async sendInvoice(r: InvoiceRequest): Promise<InvoiceResult> {
    if (!/^\d{1,15}$/.test(r.invoiceNumber)) throw new BankError('bank.invalid_request', 'invoiceNumber must be 1..15 digits', { definitive: true });
    if (!r.items.length) throw new BankError('bank.invalid_request', 'invoice needs at least one item', { definitive: true });
    const { json } = await this.call<{ invoiceId?: string; pdfUrl?: string; incomingInvoiceUrl?: string }>('invoice.send', 'POST', false, '/api/v1/invoice/send', {
      body: {
        invoiceNumber: r.invoiceNumber, invoiceDate: r.invoiceDate, dueDate: r.dueDate, accountNumber: r.accountNumber, payer: r.payer,
        items: r.items.map((i) => ({ name: i.name, price: minorToRub(i.priceMinor), amount: i.quantity, unit: i.unit, vat: i.vat })),
        contacts: r.emails?.map((email) => ({ email })), contactPhone: r.contactPhone, comment: r.comment, customPaymentPurpose: r.customPaymentPurpose,
      },
    });
    if (!json?.invoiceId || !json.pdfUrl) throw new BankError('bank.bad_response', 'invoice/send: invoiceId/pdfUrl missing', { definitive: false });
    return { invoiceId: json.invoiceId, pdfUrl: json.pdfUrl, paymentUrl: s(json.incomingInvoiceUrl) };
  }

  async getInvoiceStatus(invoiceId: string): Promise<InvoiceStatus> {
    const { json } = await this.call<{ status?: string }>('invoice.status', 'GET', false, `/api/v1/openapi/invoice/${encodeURIComponent(invoiceId)}/info`);
    const st = INVOICE_STATUS[String(json?.status)];
    if (!st) throw new BankError('bank.bad_response', 'invoice status: unknown value', { definitive: true });
    return st;
  }
}
