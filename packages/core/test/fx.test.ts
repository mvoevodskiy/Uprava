import { describe, expect, it } from 'vitest';
import { CbrRateProvider, convertToRubMinor, parseCbrDailyXml, type FetchLike } from '../src/index';

const XML = `<?xml version="1.0" encoding="windows-1251"?><ValCurs Date="12.12.2026" name="Foreign Currency Market">
<Valute ID="R01235"><NumCode>840</NumCode><CharCode>USD</CharCode><Nominal>1</Nominal><Name>Доллар США</Name><Value>78,1234</Value><VunitRate>78,1234</VunitRate></Valute>
<Valute ID="R01375"><NumCode>156</NumCode><CharCode>CNY</CharCode><Nominal>10</Nominal><Name>Юань</Name><Value>107,5000</Value></Valute>
</ValCurs>`;

describe('CBR rate × coefficient (Δ9.1)', () => {
  it('parses the daily XML', () => {
    const { date, rates } = parseCbrDailyXml(XML);
    expect(date).toBe('2026-12-12');
    expect(rates.get('USD')).toEqual({ currency: 'USD', nominal: 1, value: '78.1234', date });
    expect(rates.get('CNY')?.nominal).toBe(10);
  });

  it('converts exactly with default coefficient 1', () => {
    const rate = parseCbrDailyXml(XML).rates.get('USD')!;
    // $12.34 × 78.1234 = 964.042756 ₽ → 96404 kop (half-up)
    expect(convertToRubMinor({ amountMinor: 1234, currency: 'USD', rate, coefficient: '1' }).rubMinor).toBe(96404);
    expect(convertToRubMinor({ amountMinor: 100, currency: 'USD', rate, coefficient: '1' })).toMatchObject({
      rubMinor: 7812, fxRate: '78.1234', fxCoefficient: '1', sourceCurrency: 'USD', fxRateDate: '2026-12-12',
    });
  });

  it('applies the correction coefficient and nominal', () => {
    const { rates } = parseCbrDailyXml(XML);
    expect(convertToRubMinor({ amountMinor: 100_00, currency: 'USD', rate: rates.get('USD')!, coefficient: '1.05' }).rubMinor).toBe(820296);
    // 10 CNY = 107.5 ₽ → 1 CNY = 10.75 ₽
    expect(convertToRubMinor({ amountMinor: 100, currency: 'CNY', rate: rates.get('CNY')!, coefficient: '1' }).rubMinor).toBe(1075);
  });

  it('rounds half up and rejects bad input', () => {
    const rate = { currency: 'USD', nominal: 1, value: '0.005', date: '2026-12-12' };
    expect(convertToRubMinor({ amountMinor: 100, currency: 'USD', rate, coefficient: '1' }).rubMinor).toBe(1); // 0.5 kop → 1
    expect(() => convertToRubMinor({ amountMinor: 1.5, currency: 'USD', rate, coefficient: '1' })).toThrow();
    expect(() => convertToRubMinor({ amountMinor: 1, currency: 'EUR', rate, coefficient: '1' })).toThrow(/rate is for USD/);
    expect(() => convertToRubMinor({ amountMinor: 1, currency: 'USD', rate, coefficient: '0' })).toThrow();
  });

  it('provider: fetches windows-1251, caches, falls back to last known rate as stale, else throws', async () => {
    let calls = 0;
    let fail = false;
    const bytes = Buffer.from(XML, 'latin1'); // ASCII digits/tags suffice for the parser
    const fetchFn: FetchLike = async (url) => {
      calls++;
      expect(url).toContain('date_req=');
      if (fail) return { ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) };
      return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) };
    };
    const p = new CbrRateProvider(fetchFn);
    expect((await p.rate('2026-12-12', 'USD')).stale).toBe(false);
    await p.rate('2026-12-12', 'USD');
    expect(calls).toBe(1);
    fail = true;
    expect(await p.rate('2026-12-13', 'USD')).toMatchObject({ stale: true, date: '2026-12-12' });
    await expect(p.rate('2026-12-01', 'USD')).rejects.toThrow(/no CBR rate/);
  });
});
