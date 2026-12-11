/**
 * Decision cards: params hash, expiry, two-tap confirmation (Δ6.1), TOTP for money in the
 * Mini App (Δ6), Mini App session (Δ5). All windows/thresholds are passed in from settings.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { CardStatus, DecisionChannel } from '../domain';

export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}

export const paramsHash = (params: unknown) => createHash('sha256').update(canonicalJson(params)).digest('hex');

export interface Card {
  code: string;
  status: CardStatus;
  params: Record<string, unknown>;
  paramsHash: string;
  amountMinor?: number;
  expiresAt: Date;
  firstTapAt?: Date;
  secondTapDeadline?: Date;
  requiresTotp: boolean;
}

export class CardError extends Error {
  constructor(readonly code: 'expired' | 'final' | 'params_changed' | 'window_passed' | 'no_first_tap' | 'totp_required', msg: string) {
    super(msg); this.name = 'CardError';
  }
}

const FINAL: CardStatus[] = ['APPROVED', 'REJECTED', 'RETURNED', 'EXPIRED', 'CANCELLED', 'EXECUTED'];

/** Strictly greater than the threshold, only in the Mini App (Δ6). */
export function requiresTotp(channel: DecisionChannel, amountMinor: number | undefined, thresholdMinor: number): boolean {
  return channel === 'telegram_miniapp' && amountMinor !== undefined && amountMinor > thresholdMinor;
}

export function expireIfDue(card: Card, now: Date): Card {
  if (!FINAL.includes(card.status) && now >= card.expiresAt) return { ...card, status: 'EXPIRED' };
  return card;
}

function guard(card: Card, now: Date): void {
  if (FINAL.includes(card.status)) throw new CardError('final', `${card.code} is ${card.status}`);
  if (now >= card.expiresAt) throw new CardError('expired', `${card.code} expired`);
  if (paramsHash(card.params) !== card.paramsHash) throw new CardError('params_changed', `${card.code} params were altered`);
}

/** First tap: shows what will happen; opens the confirmation window. */
export function firstTap(card: Card, now: Date, windowSeconds: number): Card {
  guard(card, now);
  return { ...card, status: 'AWAITING_SECOND_TAP', firstTapAt: now, secondTapDeadline: new Date(now.getTime() + windowSeconds * 1000) };
}

/** Second tap within the window approves; params hash must match what was shown at the first tap. */
export function secondTap(card: Card, now: Date, shownParamsHash: string, totpOk: boolean): Card {
  guard(card, now);
  if (card.status !== 'AWAITING_SECOND_TAP' || !card.secondTapDeadline) throw new CardError('no_first_tap', 'first tap missing');
  if (now > card.secondTapDeadline) throw new CardError('window_passed', 'confirmation window passed; start again');
  if (shownParamsHash !== card.paramsHash) throw new CardError('params_changed', 'params differ from what was confirmed');
  if (card.requiresTotp && !totpOk) throw new CardError('totp_required', 'TOTP code required');
  return { ...card, status: 'APPROVED' };
}

/** Restart after the window passed: back to PENDING (the card itself is not expired). */
export function resetTap(card: Card): Card {
  const { firstTapAt: _f, secondTapDeadline: _s, ...rest } = card;
  return { ...rest, status: 'PENDING' };
}

// ── TOTP (RFC 6238, SHA-1, 30 s, 6 digits) ──
export function totp(secret: Buffer, at: Date, stepSeconds = 30, digits = 6): string {
  const counter = Math.floor(at.getTime() / 1000 / stepSeconds);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', secret).update(buf).digest();
  const off = h[h.length - 1]! & 0x0f;
  const bin = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!;
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export function verifyTotp(secret: Buffer, code: string, at: Date, driftSteps = 1): boolean {
  for (let d = -driftSteps; d <= driftSteps; d++) {
    const c = totp(secret, new Date(at.getTime() + d * 30_000), 30, code.length);
    if (c.length === code.length && timingSafeEqual(Buffer.from(c), Buffer.from(code))) return true;
  }
  return false;
}

// ── Telegram Mini App ──

/** Verifies Telegram WebApp initData (HMAC-SHA256 with key HMAC("WebAppData", botToken)). */
export function verifyTelegramInitData(initData: string, botToken: string): Record<string, string> | null {
  const p = new URLSearchParams(initData);
  const hash = p.get('hash');
  if (!hash) return null;
  p.delete('hash');
  const check = [...p.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calc = createHmac('sha256', key).update(check).digest('hex');
  if (calc.length !== hash.length || !timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return null;
  return Object.fromEntries(p.entries());
}

/** Session validity; ttl from settings `session.miniapp` (12 h default). */
export function sessionValid(issuedAt: Date, now: Date, ttlSeconds: number): boolean {
  return now.getTime() - issuedAt.getTime() < ttlSeconds * 1000 && now >= issuedAt;
}
