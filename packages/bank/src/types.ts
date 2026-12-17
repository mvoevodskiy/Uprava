/**
 * BankPort — bank-agnostic contract for the treasury (accounts, statements, outgoing payments, invoices).
 * Adapters (mock, T-Bank Business T-API) only implement it; file imports live outside, in @uprava/bank-import,
 * and produce the same normalized BankOperation. Amounts are integer kopecks everywhere on this side.
 */

export type BankAdapterKind = 'mock' | 'tbank_business';
export type BankEnvironment = 'sandbox' | 'production';
/** draft = create a payment draft that a person signs in the bank's cabinet; pay = execute via API (needs mTLS in production). */
export type PaymentMode = 'draft' | 'pay';

export interface BankAccount {
  accountNumber: string;
  name: string;
  /** ISO 4217 numeric code as the bank sends it (643 = RUB). */
  currency: string;
  status: string;
  main: boolean;
  bankBik: string;
  accountType: string;
  /** Own funds accounting balance in kopecks (excludes overdraft; T-API balance.balance, fallback realOtb). */
  balanceMinor: number;
  /** Available own funds without overdraft and minus holds in kopecks (T-API realOtb, fallback balance.balance; never otb). */
  availableMinor: number;
  /** Overdraft limit in kopecks, kept strictly separate from own funds: max(0, otb - realOtb). */
  overdraftMinor: number;
  /** Total open-to-buy including overdraft in kopecks (T-API otb), informational only — never summed into own balances. */
  availableWithOverdraftMinor?: number;
}

export type Direction = 'credit' | 'debit';

export interface Counterparty {
  name?: string;
  inn?: string;
  kpp?: string;
  account?: string;
  bik?: string;
  bankName?: string;
  corrAccount?: string;
}

/** One bank operation, normalized. Same shape whether it came from the bank API or from an imported file. */
export interface BankOperation {
  source: 'api' | 'import';
  /** e.g. 'tbank_business', 'mock', '1c', 'csv' */
  sourceFormat: string;
  /** Bank's own id when known (T-API operationId). */
  operationId?: string;
  accountNumber: string;
  /** Booking date, YYYY-MM-DD. */
  operationDate: string;
  direction: Direction;
  amountMinor: number;
  currency: string;
  documentNumber?: string;
  documentDate?: string;
  purpose?: string;
  counterparty: Counterparty;
}

export interface StatementQuery {
  accountNumber: string;
  from: Date;
  to?: Date;
  cursor?: string;
  limit?: number;
}

export interface StatementPage {
  operations: BankOperation[];
  nextCursor?: string;
  openingBalanceMinor?: number;
  closingBalanceMinor?: number;
}

export interface OutgoingPaymentRequest {
  /** Uprava's id for the payment; also the bank-side dedupe key in pay mode (T-API: unique per company, up to 64 chars). */
  id: string;
  /** Number of the payment order, 1..999999 (T-API draft documentNumber is ^\d{1,6}$). */
  documentNumber: number;
  fromAccount: string;
  recipient: { name: string; inn: string; kpp?: string; bik: string; account: string; corrAccount?: string; bankName?: string };
  purpose: string;
  amountMinor: number;
  executionOrder?: number;
}

export type OutgoingStatus =
  | 'draft' | 'unsigned' | 'signed' | 'submitted' | 'in_progress' | 'executed' | 'failed' | 'cancelled' | 'declined' | 'deleted';

export interface PaymentSubmission {
  mode: PaymentMode;
  /** Bank reference: draft documentId (draft mode) or our id (pay mode, the bank dedupes on it). */
  bankRef: string;
  status: OutgoingStatus;
}

export interface PaymentStatusResult { status: OutgoingStatus; message?: string }

export type Vat = 'None' | '0' | '5' | '7' | '10' | '18' | '20' | '22';

export interface InvoiceRequest {
  /** Digits only, up to 15 (T-API ^\d{1,15}$). */
  invoiceNumber: string;
  invoiceDate?: string;
  dueDate?: string;
  accountNumber?: string;
  payer?: { name?: string; inn?: string; kpp?: string };
  items: Array<{ name: string; priceMinor: number; quantity: number; unit: string; vat: Vat }>;
  comment?: string;
  emails?: string[];
  contactPhone?: string;
  customPaymentPurpose?: string;
}

export interface InvoiceResult { invoiceId: string; pdfUrl: string; paymentUrl?: string }
export type InvoiceStatus = 'draft' | 'submitted' | 'executed';

/** Every outbound bank call is reported here (the API layer writes it to the audit log). Never carries secrets. */
export interface BankCallEvent {
  adapter: BankAdapterKind;
  operation: 'accounts' | 'statement' | 'payment.submit' | 'payment.status' | 'invoice.send' | 'invoice.status';
  method: string;
  /** Path without host and without query string. */
  path: string;
  requestId: string;
  status?: number;
  ok: boolean;
  durationMs: number;
  errorCode?: string;
  bankErrorId?: string;
}
export type BankCallObserver = (e: BankCallEvent) => void | Promise<void>;

export interface BankPort {
  readonly kind: BankAdapterKind;
  readonly environment: BankEnvironment;
  readonly paymentMode: PaymentMode;
  listAccounts(): Promise<BankAccount[]>;
  getStatement(q: StatementQuery): Promise<StatementPage>;
  /**
   * Sends a payment that Uprava has ALREADY approved (decision card or OPA allow). The adapter has no approval
   * logic of its own: callers go through dispatchBankPayment in @uprava/db, which verifies the approval first.
   */
  submitPayment(req: OutgoingPaymentRequest): Promise<PaymentSubmission>;
  getPaymentStatus(bankRef: string): Promise<PaymentStatusResult>;
  sendInvoice(req: InvoiceRequest): Promise<InvoiceResult>;
  getInvoiceStatus(invoiceId: string): Promise<InvoiceStatus>;
}

export type BankErrorCode =
  | 'bank.not_configured' | 'bank.auth' | 'bank.forbidden' | 'bank.validation' | 'bank.rate_limited'
  | 'bank.unavailable' | 'bank.timeout' | 'bank.network' | 'bank.bad_response' | 'bank.not_found' | 'bank.invalid_request';

export class BankError extends Error {
  constructor(
    readonly code: BankErrorCode,
    message: string,
    readonly opts: {
      httpStatus?: number;
      bankErrorId?: string;
      bankErrorCode?: string;
      /** true = the bank certainly did not act on the request (safe to retry with the same id). */
      definitive: boolean;
    },
  ) {
    super(message);
    this.name = 'BankError';
  }
}

/** Rubles as the bank sends them (decimal number) → kopecks, without float drift. */
export function rubToMinor(v: unknown): number {
  const n = typeof v === 'string' ? Number(v.replace(/\s/g, '').replace(',', '.')) : Number(v);
  if (!Number.isFinite(n)) throw new BankError('bank.bad_response', 'amount is not a number', { definitive: true });
  return Math.round(Number(n.toFixed(2)) * 100);
}

/** Kopecks → rubles number for request bodies (1234567 → 12345.67). */
export function minorToRub(minor: number): number {
  if (!Number.isSafeInteger(minor)) throw new BankError('bank.invalid_request', 'amount must be integer kopecks', { definitive: true });
  return Number((minor / 100).toFixed(2));
}
