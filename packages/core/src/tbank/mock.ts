/**
 * T-Bank (acquiring API v2) contract and a mock adapter (Δ9.3, [v0.4, 07, 10]).
 * Separate tools: create invoice, confirm by webhook, refund by ledger record.
 * Bank polling is not a source of truth. Amounts in kopecks. Idempotency key mandatory.
 */
import { createHash, randomUUID } from 'node:crypto';

export type TBankStatus = 'NEW' | 'FORM_SHOWED' | 'AUTHORIZED' | 'CONFIRMED' | 'REJECTED' | 'REFUNDED' | 'CANCELED';

export interface InitRequest {
  orderId: string;
  amountMinor: number;
  description: string;
  idempotencyKey: string;
}
export interface InitResponse { paymentId: string; paymentUrl: string; status: TBankStatus; orderId: string; amountMinor: number }

/** Notification body as T-Bank posts it to the webhook. */
export type TBankNotification = Record<string, string | number | boolean | object> & {
  TerminalKey: string; OrderId: string; Success: boolean; Status: TBankStatus; PaymentId: number | string; Amount: number; Token: string;
};

export interface PaymentProvider {
  readonly isSandbox: boolean;
  init(req: InitRequest): Promise<InitResponse>;
  verifyNotification(body: Record<string, unknown>): boolean;
}

/**
 * Token per T-Bank docs: root-level scalar params (nested objects and Token excluded)
 * + Password, sorted by key, values concatenated, SHA-256 hex.
 */
export function tbankToken(params: Record<string, unknown>, password: string): string {
  const flat: Record<string, string> = { Password: password };
  for (const [k, v] of Object.entries(params)) {
    if (k === 'Token' || v === null || v === undefined || typeof v === 'object') continue;
    flat[k] = String(v);
  }
  const concat = Object.keys(flat).sort().map((k) => flat[k]).join('');
  return createHash('sha256').update(concat, 'utf8').digest('hex');
}

export class IdempotencyConflictError extends Error {
  constructor(key: string) { super(`idempotency key ${key} reused with a different request`); this.name = 'IdempotencyConflictError'; }
}

export class MockTBankAdapter implements PaymentProvider {
  readonly isSandbox = true;
  private byKey = new Map<string, { hash: string; res: InitResponse }>();
  private payments = new Map<string, InitResponse>();
  private seq = 100_000;

  constructor(private readonly terminalKey: string, private readonly password: string) {}

  async init(req: InitRequest): Promise<InitResponse> {
    if (!req.idempotencyKey) throw new Error('idempotency key is mandatory');
    if (!Number.isSafeInteger(req.amountMinor) || req.amountMinor <= 0) throw new Error('amount must be positive kopecks');
    const hash = createHash('sha256').update(JSON.stringify([req.orderId, req.amountMinor, req.description])).digest('hex');
    const prev = this.byKey.get(req.idempotencyKey);
    if (prev) { if (prev.hash !== hash) throw new IdempotencyConflictError(req.idempotencyKey); return prev.res; }
    const paymentId = String(++this.seq);
    const res: InitResponse = { paymentId, paymentUrl: `https://mock.tbank.local/pay/${paymentId}`, status: 'NEW', orderId: req.orderId, amountMinor: req.amountMinor };
    this.byKey.set(req.idempotencyKey, { hash, res });
    this.payments.set(paymentId, res);
    return res;
  }

  /** Recorded-webhook stand-in: builds a correctly signed notification. */
  notification(paymentId: string, status: TBankStatus): TBankNotification {
    const p = this.payments.get(paymentId);
    if (!p) throw new Error(`unknown payment ${paymentId}`);
    const body = {
      TerminalKey: this.terminalKey, OrderId: p.orderId, Success: status !== 'REJECTED', Status: status,
      PaymentId: Number(paymentId), ErrorCode: '0', Amount: p.amountMinor, Pan: '430000******0777',
    };
    return { ...body, Token: tbankToken(body, this.password) };
  }

  verifyNotification(body: Record<string, unknown>): boolean {
    return typeof body.Token === 'string' && body.TerminalKey === this.terminalKey && tbankToken(body, this.password) === body.Token;
  }
}

/** Owner share table; `null` = numbers not written by the owner → no payout [v0.4, 03, 07]. */
export type ShareTable = { ownerBps: number } | null;

export interface CreditRecord {
  transactionId: string;
  paymentId: string;
  companyId: string;
  amountMinor: number;
  ownerShareMinor: number | null; // null = not computed: share table empty
}

export type WebhookOutcome =
  | { effect: 'credited'; credit: CreditRecord }
  | { effect: 'duplicate' }
  | { effect: 'rejected_signature' }
  | { effect: 'ignored'; status: string };

/** Owner share of a credit, floor to the kopeck (remainder stays on the subaccount). */
export function ownerShareMinor(amountMinor: number, table: ShareTable): number | null {
  if (!table) return null;
  if (!Number.isInteger(table.ownerBps) || table.ownerBps < 0 || table.ownerBps > 10_000) throw new Error('bad ownerBps');
  return Math.floor((amountMinor * table.ownerBps) / 10_000);
}

/**
 * Webhook processor: signature check, dedupe on PaymentId:Status, one credit per payment.
 * A replayed webhook creates no second share (first-run step 5, [v0.4, 10]).
 */
export class PaymentWebhookProcessor {
  private seen = new Set<string>();
  readonly credits: CreditRecord[] = [];

  constructor(
    private readonly provider: PaymentProvider,
    private readonly companyOfOrder: (orderId: string) => string,
    private readonly shareTable: () => ShareTable,
  ) {}

  process(body: Record<string, unknown>): WebhookOutcome {
    if (!this.provider.verifyNotification(body)) return { effect: 'rejected_signature' };
    const key = `${body.PaymentId}:${body.Status}`;
    if (this.seen.has(key)) return { effect: 'duplicate' };
    this.seen.add(key);
    if (body.Status !== 'CONFIRMED') return { effect: 'ignored', status: String(body.Status) };
    const amountMinor = Number(body.Amount);
    const credit: CreditRecord = {
      transactionId: randomUUID(), paymentId: String(body.PaymentId), companyId: this.companyOfOrder(String(body.OrderId)),
      amountMinor, ownerShareMinor: ownerShareMinor(amountMinor, this.shareTable()),
    };
    this.credits.push(credit);
    return { effect: 'credited', credit };
  }
}
