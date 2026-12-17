/** Bank / treasury helpers for the web cabinet: pure functions, no DOM or React, unit-tested in packages/web/test. */

export type BankPaymentStatus = 'requested' | 'awaiting_card' | 'approved' | 'sending' | 'sent' | 'executed' | 'failed' | 'unknown' | 'cancelled' | 'rejected';
export type MatchStatus = 'unmatched' | 'matched' | 'ignored' | 'foreign_currency';
export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'error';

export const PAYMENT_TONE: Record<BankPaymentStatus, Tone> = {
  requested: 'neutral', awaiting_card: 'warning', approved: 'info', sending: 'info', sent: 'info', executed: 'success',
  failed: 'error', unknown: 'warning', cancelled: 'neutral', rejected: 'error',
};
export const MATCH_TONE: Record<MatchStatus, Tone> = { matched: 'success', unmatched: 'warning', ignored: 'neutral', foreign_currency: 'info' };

/** Statuses from which the server accepts a retry of the send step / a status refresh. */
export const canSend = (s: string) => s === 'approved' || s === 'failed';
export const canRefresh = (s: string) => s === 'sent' || s === 'sending' || s === 'unknown';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Base64 of raw bytes (the import endpoint takes the file as-is, so 1C files in windows-1251 keep their encoding). */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!, b = bytes[i + 1], c = bytes[i + 2];
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    out += b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
    out += c === undefined ? '=' : B64[c & 63]!;
  }
  return out;
}
/** Pasted text is sent as UTF-8. */
export const textToBase64 = (text: string) => bytesToBase64(new TextEncoder().encode(text));

/** «1 234,56», «1234.5», «1 000» → kopecks; null when not a positive amount with at most 2 decimals. */
export function parseRubToMinor(input: string): number | null {
  const s = input.replace(/[\s\u00a0\u202f₽]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [r, k = ''] = s.split('.');
  const minor = Number(r) * 100 + Number(k.padEnd(2, '0'));
  return minor > 0 && Number.isSafeInteger(minor) ? minor : null;
}

export interface RecipientForm { name: string; inn: string; kpp: string; bik: string; account: string; corrAccount: string; bankName: string }
export interface PaymentForm { companyId: string; fromAccount: string; amount: string; purpose: string; recipient: RecipientForm }
export type PaymentField = 'companyId' | 'fromAccount' | 'amount' | 'purpose' | 'recipient.name' | 'recipient.inn' | 'recipient.kpp' | 'recipient.bik' | 'recipient.account' | 'recipient.corrAccount';

const digits = (s: string, ...n: number[]) => new RegExp('^\\d{' + n.join('}$|^\\d{') + '}$').test(s.trim());
/** Client-side checks mirroring the server's validatePayment (the server stays authoritative). */
export function validatePaymentForm(f: PaymentForm): PaymentField[] {
  const bad: PaymentField[] = [];
  if (!f.companyId) bad.push('companyId');
  if (!digits(f.fromAccount, 20, 21, 22)) bad.push('fromAccount');
  if (parseRubToMinor(f.amount) === null) bad.push('amount');
  if (!f.purpose.trim() || f.purpose.length > 210) bad.push('purpose');
  const r = f.recipient;
  if (!r.name.trim()) bad.push('recipient.name');
  if (!digits(r.inn, 10, 12)) bad.push('recipient.inn');
  if (r.kpp.trim() && r.kpp.trim() !== '0' && !digits(r.kpp, 9)) bad.push('recipient.kpp');
  if (!digits(r.bik, 9)) bad.push('recipient.bik');
  if (!digits(r.account, 20, 21, 22)) bad.push('recipient.account');
  if (r.corrAccount.trim() && !digits(r.corrAccount, 20)) bad.push('recipient.corrAccount');
  return bad;
}

/** Request body for POST /api/v1/bank/payments. The idempotency key is fixed per form, so a double click cannot pay twice. */
export function paymentBody(f: PaymentForm, idempotencyKey: string, initiativeId?: string) {
  const opt = (s: string) => (s.trim() ? s.trim() : undefined);
  return {
    companyId: f.companyId, initiativeId, idempotencyKey, fromAccount: f.fromAccount.trim(), purpose: f.purpose.trim(), amountMinor: parseRubToMinor(f.amount),
    recipient: { name: f.recipient.name.trim(), inn: f.recipient.inn.trim(), kpp: opt(f.recipient.kpp), bik: f.recipient.bik.trim(), account: f.recipient.account.trim(), corrAccount: opt(f.recipient.corrAccount), bankName: opt(f.recipient.bankName) },
  };
}

export const newIdempotencyKey = () => 'web-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);

export interface ImportResponse { format: '1c' | 'csv'; encoding: string; accounts: string[]; skipped: number; duplicateFile: boolean; importId: string | null; result: { total: number; inserted: number; duplicates: number; matched: number; unmatched: number } }
/** What the owner sees after an upload: new, duplicates (operations or the whole file), skipped documents. */
export function importSummary(r: ImportResponse) {
  return { imported: r.result.inserted, duplicates: r.result.duplicates, skipped: r.skipped, matched: r.result.matched, unmatched: r.result.unmatched, total: r.result.total, duplicateFile: r.duplicateFile };
}

/** Guess the file format from its name; content detection on the server is the fallback. */
export function guessFormat(filename: string): '1c' | 'csv' | undefined {
  const n = filename.toLowerCase();
  if (n.endsWith('.csv')) return 'csv';
  if (n.endsWith('.txt') || n.includes('kl_to_1c') || n.includes('1c')) return '1c';
  return undefined;
}

export interface OperationLike { direction: 'credit' | 'debit'; amount_minor: number | string; match_status: MatchStatus; currency?: string }
/** Reconciliation counters: how many operations and how much money are matched / still open, per direction. */
export function reconciliation(ops: OperationLike[]) {
  const z = () => ({ count: 0, creditMinor: 0, debitMinor: 0 });
  const out: Record<MatchStatus, ReturnType<typeof z>> = { matched: z(), unmatched: z(), ignored: z(), foreign_currency: z() };
  for (const o of ops) {
    const b = out[o.match_status] ?? out.unmatched;
    b.count++;
    if (o.direction === 'credit') b.creditMinor += Number(o.amount_minor); else b.debitMinor += Number(o.amount_minor);
  }
  const all = ops.length;
  return { ...out, total: all, matchedShare: all ? out.matched.count / all : 1 };
}

/** 40702810…0001 → «4070 2810 … 0001» for tables. */
export const shortAccount = (acc: string) => (acc.length === 20 ? acc.slice(0, 4) + ' ' + acc.slice(4, 8) + ' … ' + acc.slice(16) : acc);
/** ISO 4217 numeric → letter code for the few currencies a Russian business account has. */
export const currencyCode = (c: string) => ({ '643': 'RUB', '840': 'USD', '978': 'EUR', '156': 'CNY' } as Record<string, string>)[c] ?? c;

export interface BankAccountLike {
  currency: string;
  balanceMinor: number | string;
  availableMinor: number | string;
  overdraftMinor?: number | string;
  availableWithOverdraftMinor?: number | string;
}
/** Sums own RUB balances in kopecks across accounts; never includes overdraft or otb. */
export const sumOwnRubMinor = (accounts: ReadonlyArray<BankAccountLike>) =>
  accounts.filter((a) => currencyCode(a.currency) === 'RUB').reduce((s, a) => s + Number(a.balanceMinor), 0);
/** Sums RUB overdraft limits in kopecks across accounts, kept strictly separate from own funds. */
export const sumOverdraftRubMinor = (accounts: ReadonlyArray<BankAccountLike>) =>
  accounts.filter((a) => currencyCode(a.currency) === 'RUB').reduce((s, a) => s + Math.max(0, Number(a.overdraftMinor ?? 0)), 0);
