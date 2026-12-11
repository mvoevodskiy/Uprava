import { describe, expect, it } from 'vitest';
import {
  CardError, createRule, dueReminders, evaluateRatio, expireIfDue, firstTap, matchRule, paramsHash,
  recordOutcome, requiresTotp, resetTap, secondTap, sessionValid, setLevel, totp, verifyTelegramInitData, verifyTotp,
  type AutonomyState, type Card,
} from '../src/index';
import { createHmac } from 'node:crypto';

const t0 = new Date('2026-12-12T10:00:00+03:00');
const plus = (s: number) => new Date(t0.getTime() + s * 1000);
const params = { amountMinor: 120_000_00, to: 'subaccount:a' };
const card = (o: Partial<Card> = {}): Card => ({
  code: 'D-0001', status: 'PENDING', params, paramsHash: paramsHash(params), amountMinor: 120_000_00,
  expiresAt: plus(12 * 3600), requiresTotp: false, ...o,
});

describe('two-tap confirmation (Δ6.1)', () => {
  it('second tap inside the window approves', () => {
    const c = firstTap(card(), t0, 60);
    expect(c.status).toBe('AWAITING_SECOND_TAP');
    expect(secondTap(c, plus(59), c.paramsHash, false).status).toBe('APPROVED');
  });
  it('after the window → must start again', () => {
    const c = firstTap(card(), t0, 60);
    expect(() => secondTap(c, plus(61), c.paramsHash, false)).toThrow(CardError);
    expect(resetTap(c).status).toBe('PENDING');
  });
  it('params substitution is detected', () => {
    const c = firstTap(card(), t0, 60);
    expect(() => secondTap({ ...c, params: { ...params, to: 'evil' } }, plus(5), c.paramsHash, false)).toThrow(/altered/);
    expect(() => secondTap(c, plus(5), paramsHash({ x: 1 }), false)).toThrow(/differ/);
  });
  it('expired cards are final and do nothing', () => {
    expect(expireIfDue(card(), plus(12 * 3600)).status).toBe('EXPIRED');
    expect(() => firstTap(card(), plus(12 * 3600), 60)).toThrow(/expired/);
  });
  it('canonical params hash ignores key order', () => {
    expect(paramsHash({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(paramsHash({ b: [1, { d: 3, c: 2 }], a: 1 }));
  });
});

describe('TOTP for money in the Mini App (Δ6)', () => {
  it('required only above threshold and only in the Mini App', () => {
    expect(requiresTotp('telegram_miniapp', 500_000_01, 500_000_00)).toBe(true);
    expect(requiresTotp('telegram_miniapp', 500_000_00, 500_000_00)).toBe(false);
    expect(requiresTotp('web', 900_000_00, 500_000_00)).toBe(false);
  });
  it('blocks approval without TOTP', () => {
    const c = firstTap(card({ requiresTotp: true }), t0, 60);
    expect(() => secondTap(c, plus(3), c.paramsHash, false)).toThrow(/TOTP/);
    expect(secondTap(c, plus(3), c.paramsHash, true).status).toBe('APPROVED');
  });
  it('RFC 6238 test vector (SHA-1, T=59 → 94287082)', () => {
    const secret = Buffer.from('12345678901234567890');
    expect(totp(secret, new Date(59_000), 30, 8)).toBe('94287082');
    const code = totp(secret, t0);
    expect(verifyTotp(secret, code, plus(20))).toBe(true);
    expect(verifyTotp(secret, code, plus(120))).toBe(false);
  });
});

describe('Mini App session & initData (Δ5)', () => {
  it('12 h session', () => {
    expect(sessionValid(t0, plus(12 * 3600 - 1), 12 * 3600)).toBe(true);
    expect(sessionValid(t0, plus(12 * 3600), 12 * 3600)).toBe(false);
  });
  it('verifies Telegram initData signature', () => {
    const bot = '123:ABC';
    const fields = { auth_date: '1765522800', query_id: 'q1', user: '{"id":42}' };
    const check = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
    const hash = createHmac('sha256', createHmac('sha256', 'WebAppData').update(bot).digest()).update(check).digest('hex');
    const init = new URLSearchParams({ ...fields, hash }).toString();
    expect(verifyTelegramInitData(init, bot)).toMatchObject({ query_id: 'q1' });
    expect(verifyTelegramInitData(init.replace('q1', 'q2'), bot)).toBeNull();
  });
});

describe('«Всегда разрешать» (Δ6.2)', () => {
  const base = { id: 'r1', companyId: 'a', actionType: 'sales.outbound', cardId: 'D-7', now: t0, ttlSeconds: 90 * 86400, remindSeconds: 7 * 86400, maxActive: 5, maxAmountCeilingMinor: 100_000_00, activeCount: 0 };
  it('90 days, reminder 7 days before', () => {
    const r = createRule(base);
    expect((r.expiresAt.getTime() - t0.getTime()) / 86400_000).toBe(90);
    expect((r.expiresAt.getTime() - r.remindAt.getTime()) / 86400_000).toBe(7);
    expect(dueReminders([r], plus(82 * 86400))).toEqual([]);
    expect(dueReminders([r], plus(83 * 86400))).toEqual([r]);
    expect(matchRule([r], { companyId: 'a', actionType: 'sales.outbound', amountMinor: 1 }, plus(89 * 86400))).toBe(r);
    expect(matchRule([r], { companyId: 'a', actionType: 'sales.outbound' }, plus(90 * 86400))).toBeUndefined();
    expect(matchRule([r], { companyId: 'b', actionType: 'sales.outbound' }, t0)).toBeUndefined();
  });
  it('no global star, card required, limits enforced', () => {
    expect(() => createRule({ ...base, companyId: '' })).toThrow(/global/);
    expect(() => createRule({ ...base, actionType: 'payment.*' })).toThrow(/concrete/);
    expect(() => createRule({ ...base, cardId: '' })).toThrow(/card/);
    expect(() => createRule({ ...base, activeCount: 5 })).toThrow(/too many/);
    expect(() => createRule({ ...base, maxAmountMinor: 200_000_00 })).toThrow(/max_amount/);
  });
});

describe('autonomy (Δ7)', () => {
  const cfg = { promoteAfterApprovals: 20, demoteAfterRejections: 3 };
  const s0: AutonomyState = { companyId: 'a', actionClass: 'sales.outbound', level: 'L1', consecutiveApprovals: 0, consecutiveRejections: 0 };
  it('suggests promotion after 20 approvals in a row; a return resets the streak', () => {
    let s = s0;
    for (let i = 0; i < 19; i++) s = recordOutcome(s, 'approved', cfg).state;
    s = recordOutcome(s, 'returned', cfg).state;
    expect(s.consecutiveApprovals).toBe(0);
    let events: unknown[] = [];
    for (let i = 0; i < 20; i++) ({ state: s, events } = recordOutcome(s, 'approved', cfg));
    expect(events).toEqual([{ type: 'suggest_promotion', from: 'L1', to: 'L2', approvals: 20 }]);
    expect(s.level).toBe('L1'); // suggestion only
  });
  it('auto-demotes to L1 after 3 rejections in a row with a Telegram notice', () => {
    let s: AutonomyState = { ...s0, level: 'L2', promotedByCardId: 'D-1' };
    s = recordOutcome(s, 'rejected', cfg).state;
    s = recordOutcome(s, 'approved', cfg).state; // resets rejections
    s = recordOutcome(s, 'rejected', cfg).state;
    s = recordOutcome(s, 'rejected', cfg).state;
    const r = recordOutcome(s, 'rejected', cfg);
    expect(r.events).toEqual([{ type: 'auto_demoted', from: 'L2', to: 'L1', rejections: 3, notify: 'telegram' }]);
    expect(r.state.level).toBe('L1');
  });
  it('L3 only with an approved owner card; lowering is immediate', () => {
    expect(() => setLevel(s0, 'L3')).toThrow(/owner card/);
    expect(() => setLevel(s0, 'L2', { id: 'D-2', status: 'APPROVED', byOwner: false })).toThrow();
    const l3 = setLevel(s0, 'L3', { id: 'D-2', status: 'APPROVED', byOwner: true });
    expect(l3).toMatchObject({ level: 'L3', promotedByCardId: 'D-2' });
    expect(setLevel(l3, 'L1').level).toBe('L1');
  });
});

describe('ratio (Δ6.3)', () => {
  const base = { thresholdBps: 2500, now: t0, graceSeconds: 14 * 86400 };
  it('threshold check', () => {
    expect(evaluateRatio({ ...base, costsMinor: 25_00, confirmedCreditsMinor: 100_00 })).toEqual({ ratioBps: 2500, state: 'ok' });
    expect(evaluateRatio({ ...base, costsMinor: 25_01, confirmedCreditsMinor: 100_00 })).toEqual({ ratioBps: 2501, state: 'exceeded' });
    expect(evaluateRatio({ ...base, thresholdBps: 2000, costsMinor: 21_00, confirmedCreditsMinor: 100_00 }).state).toBe('exceeded');
  });
  it('no revenue: grace, then exceeded; empty metrics show 0', () => {
    expect(evaluateRatio({ ...base, costsMinor: 0, confirmedCreditsMinor: 0 })).toEqual({ ratioBps: 0, state: 'no_data' });
    expect(evaluateRatio({ ...base, costsMinor: 1, confirmedCreditsMinor: 0, firstCostAt: plus(-86400) }).state).toBe('no_revenue_grace');
    expect(evaluateRatio({ ...base, costsMinor: 1, confirmedCreditsMinor: 0, firstCostAt: plus(-15 * 86400) }).state).toBe('exceeded');
  });
});
