import { describe, expect, it } from 'vitest';
import { MockTBankAdapter, PaymentWebhookProcessor, ownerShareMinor, tbankToken, IdempotencyConflictError } from '../src/index';

describe('T-Bank token', () => {
  it('matches the documented algorithm (sorted scalar values + Password, SHA-256)', () => {
    // From T-Bank docs example for Init: TerminalKey, Amount, OrderId, Description, Password
    const t = tbankToken({ TerminalKey: 'MerchantTerminalKey', Amount: 19200, OrderId: '00000', Description: 'Подарочная карта на 1000 рублей', Receipt: { a: 1 } }, '11111111111111');
    expect(t).toBe('72dd466f8ace0a37a1f740ce5fb78101712bc0665d91a8108c7c8a0ccd426db2');
  });
});

describe('MockTBankAdapter + webhook processor', () => {
  const setup = (shares: { ownerBps: number } | null) => {
    const bank = new MockTBankAdapter('TestTerminal', 'secret-pass');
    const proc = new PaymentWebhookProcessor(bank, () => 'company-a', () => shares);
    return { bank, proc };
  };

  it('init is idempotent; reuse with another body conflicts', async () => {
    const { bank } = setup(null);
    const a = await bank.init({ orderId: 'O-1', amountMinor: 1_840_000_00, description: 'Заказ', idempotencyKey: 'k1' });
    expect(await bank.init({ orderId: 'O-1', amountMinor: 1_840_000_00, description: 'Заказ', idempotencyKey: 'k1' })).toEqual(a);
    await expect(bank.init({ orderId: 'O-1', amountMinor: 1, description: 'Заказ', idempotencyKey: 'k1' })).rejects.toBeInstanceOf(IdempotencyConflictError);
    await expect(bank.init({ orderId: 'O-2', amountMinor: 100, description: 'x', idempotencyKey: '' })).rejects.toThrow(/mandatory/);
  });

  it('confirmed webhook credits once with owner share; replay creates no second share', async () => {
    const { bank, proc } = setup({ ownerBps: 3000 });
    const inv = await bank.init({ orderId: 'O-1', amountMinor: 10_000_01, description: 'Заказ', idempotencyKey: 'k1' });
    const n = bank.notification(inv.paymentId, 'CONFIRMED');
    const r = proc.process(n);
    expect(r.effect).toBe('credited');
    if (r.effect === 'credited') expect(r.credit).toMatchObject({ companyId: 'company-a', amountMinor: 1_000_001, ownerShareMinor: 300_000 });
    expect(proc.process(n)).toEqual({ effect: 'duplicate' });
    expect(proc.credits).toHaveLength(1);
  });

  it('rejects forged signature; empty share table → no payout computed', async () => {
    const { bank, proc } = setup(null);
    const inv = await bank.init({ orderId: 'O-9', amountMinor: 500_00, description: 'x', idempotencyKey: 'k9' });
    const n = bank.notification(inv.paymentId, 'CONFIRMED');
    expect(proc.process({ ...n, Amount: 1 })).toEqual({ effect: 'rejected_signature' });
    const ok = proc.process(n);
    expect(ok.effect === 'credited' && ok.credit.ownerShareMinor).toBeNull();
    expect(proc.process(bank.notification(inv.paymentId, 'AUTHORIZED'))).toEqual({ effect: 'ignored', status: 'AUTHORIZED' });
  });

  it('ownerShareMinor floors and validates', () => {
    expect(ownerShareMinor(999, { ownerBps: 5000 })).toBe(499);
    expect(ownerShareMinor(999, null)).toBeNull();
    expect(() => ownerShareMinor(1, { ownerBps: 10_001 })).toThrow();
  });
});
