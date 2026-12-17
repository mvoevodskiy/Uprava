import { describe, expect, it } from 'vitest';
import ru from '../../core/locales/ru.json';
import en from '../../core/locales/en.json';
import { bytesToBase64, canRefresh, canSend, guessFormat, importSummary, parseRubToMinor, paymentBody, reconciliation, shortAccount, sumOverdraftRubMinor, sumOwnRubMinor, textToBase64, validatePaymentForm, type PaymentForm } from '../src/bank';

const form = (over: Partial<PaymentForm> = {}): PaymentForm => ({
  companyId: 'c1', fromAccount: '40702810000000000001', amount: '1 234,56', purpose: 'Оплата по договору 7',
  recipient: { name: 'ООО Ромашка', inn: '7707083893', kpp: '770701001', bik: '044525225', account: '40702810400000000002', corrAccount: '', bankName: '' }, ...over,
});

describe('web bank helpers', () => {
  it('base64 matches Node for every padding length and for UTF-8 text', () => {
    for (const s of ['', 'a', 'ab', 'abc', 'abcd', '1CClientBankExchange\r\nВерсияФормата=1.03']) {
      expect(textToBase64(s)).toBe(Buffer.from(s, 'utf8').toString('base64'));
    }
    const bytes = new Uint8Array([0xd0, 0xe0, 0xf1, 0x00, 0xff]);
    expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
  });

  it('parses rubles to kopecks and rejects junk', () => {
    expect(parseRubToMinor('1 234,56')).toBe(123456);
    expect(parseRubToMinor('1234.5')).toBe(123450);
    expect(parseRubToMinor('1\u00a0000 ₽')).toBe(100000);
    expect(parseRubToMinor('0.1')).toBe(10);
    for (const bad of ['', '0', '-5', '1,234', '1.234', 'abc', '1e5']) expect(parseRubToMinor(bad)).toBeNull();
  });

  it('validates the payment form like the server and builds the request body', () => {
    expect(validatePaymentForm(form())).toEqual([]);
    expect(validatePaymentForm(form({ amount: '0', fromAccount: '123' }))).toEqual(['fromAccount', 'amount']);
    expect(validatePaymentForm(form({ recipient: { ...form().recipient, inn: '123', bik: '04452522', kpp: '1' } }))).toEqual(['recipient.inn', 'recipient.kpp', 'recipient.bik']);
    const b = paymentBody(form(), 'web-1');
    expect(b).toMatchObject({ amountMinor: 123456, idempotencyKey: 'web-1', recipient: { kpp: '770701001', corrAccount: undefined } });
  });

  it('summarizes imports, counts reconciliation and gates actions by status', () => {
    expect(importSummary({ format: '1c', encoding: 'windows-1251', accounts: ['a'], skipped: 1, duplicateFile: false, importId: 'i', result: { total: 5, inserted: 3, duplicates: 2, matched: 1, unmatched: 2 } }))
      .toEqual({ imported: 3, duplicates: 2, skipped: 1, matched: 1, unmatched: 2, total: 5, duplicateFile: false });
    const r = reconciliation([
      { direction: 'credit', amount_minor: 100, match_status: 'matched' }, { direction: 'debit', amount_minor: '50', match_status: 'unmatched' },
      { direction: 'credit', amount_minor: 30, match_status: 'unmatched' },
    ]);
    expect(r.matched.count).toBe(1); expect(r.unmatched).toEqual({ count: 2, creditMinor: 30, debitMinor: 50 }); expect(r.matchedShare).toBeCloseTo(1 / 3);
    expect(reconciliation([]).matchedShare).toBe(1);
    expect(canSend('approved')).toBe(true); expect(canSend('sent')).toBe(false); expect(canRefresh('unknown')).toBe(true);
    expect(guessFormat('kl_to_1c.txt')).toBe('1c'); expect(guessFormat('statement.CSV')).toBe('csv'); expect(guessFormat('x.bin')).toBeUndefined();
    expect(shortAccount('40702810000000000001')).toBe('4070 2810 … 0001');
  });

  it('account totals: own funds exclude overdraft, overdraft is summed separately, foreign currency is skipped', () => {
    const accounts = [
      { currency: '643', balanceMinor: 166_348, availableMinor: 166_348, overdraftMinor: 1_000_000, availableWithOverdraftMinor: 1_166_348 },
      { currency: '643', balanceMinor: 1_727_075, availableMinor: 1_727_075, overdraftMinor: 0, availableWithOverdraftMinor: 1_727_075 },
      { currency: '840', balanceMinor: 500, availableMinor: 500, overdraftMinor: 700 },
      { currency: '643', balanceMinor: '100', availableMinor: '100' },
    ];
    expect(sumOwnRubMinor(accounts)).toBe(1_893_523);
    expect(sumOverdraftRubMinor(accounts)).toBe(1_000_000);
    expect(sumOwnRubMinor(accounts.slice(0, 2))).toBe(1_893_423);
    expect(ru['ui.bank.overdraft']).toBe('Овердрафт: {amount}');
    expect(en['ui.bank.overdraft']).toBe('Overdraft: {amount}');
  });

  it('bank UI copy exists in RU and EN, keys fit the dictionary key format, and never says «ок»', () => {
    const keys = Object.keys(ru).filter((k) => k.startsWith('ui.bank.'));
    expect(keys.length).toBeGreaterThan(100);
    for (const k of keys) {
      expect(k).toMatch(/^[a-z0-9_]+(\.[a-z0-9_]+)+$/);
      expect((en as Record<string, string>)[k], k).toBeTruthy();
      for (const v of [(ru as Record<string, string>)[k]!, (en as Record<string, string>)[k]!]) expect(v).not.toMatch(/(^|[^\p{L}])(ок|окей|ok|okay)([^\p{L}]|$)/iu);
    }
  });
});
