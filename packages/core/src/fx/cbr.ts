/**
 * RUB conversion by the Bank of Russia (ЦБ РФ) rate × correction coefficient (Δ9.1).
 *   rub = amount × rate_ЦБ / nominal × fx.coef      (fx.coef default 1, from settings)
 * Exact integer arithmetic (BigInt), rounded to the kopeck, half up.
 */

export interface CbrRate {
  currency: string;     // 'USD'
  nominal: number;      // units the rate is quoted for
  /** RUB per `nominal` units, decimal string with '.' (e.g. '78.1234'). */
  value: string;
  date: string;         // YYYY-MM-DD (rate date)
}

export interface ConversionInput {
  /** Amount in the source currency's minor units (USD cents). */
  amountMinor: number;
  currency: string;
  rate: CbrRate;
  /** Decimal string, e.g. '1' or '1.035'. */
  coefficient: string;
}

export interface ConversionResult {
  sourceAmountMinor: number;
  sourceCurrency: string;
  fxRate: string;
  fxRateDate: string;
  fxCoefficient: string;
  rubMinor: number;
}

function toScaled(dec: string, scale: number): bigint {
  const m = /^(\d+)(?:[.,](\d+))?$/.exec(dec.trim());
  if (!m) throw new Error(`bad decimal: ${dec}`);
  const frac = (m[2] ?? '').padEnd(scale, '0');
  if (frac.length > scale) throw new Error(`too many decimals in ${dec} (max ${scale})`);
  return BigInt(m[1]! + frac);
}

const RATE_SCALE = 6;
const COEF_SCALE = 6;

export function convertToRubMinor(input: ConversionInput): ConversionResult {
  const { amountMinor, currency, rate, coefficient } = input;
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new Error('amountMinor must be a non-negative integer');
  if (currency === 'RUB') {
    return { sourceAmountMinor: amountMinor, sourceCurrency: 'RUB', fxRate: '1', fxRateDate: rate.date, fxCoefficient: '1', rubMinor: amountMinor };
  }
  if (rate.currency !== currency) throw new Error(`rate is for ${rate.currency}, not ${currency}`);
  if (!Number.isInteger(rate.nominal) || rate.nominal <= 0) throw new Error('bad nominal');
  const r = toScaled(rate.value, RATE_SCALE);
  const c = toScaled(coefficient, COEF_SCALE);
  if (r <= 0n || c <= 0n) throw new Error('rate and coefficient must be positive');
  // minor→minor (cents→kopecks both /100), so: rubMinor = amount × r × c / (10^RS × 10^CS × nominal)
  const num = BigInt(amountMinor) * r * c;
  const den = 10n ** BigInt(RATE_SCALE + COEF_SCALE) * BigInt(rate.nominal);
  const q = num / den;
  const rem = num % den;
  const rub = rem * 2n >= den ? q + 1n : q;
  if (rub > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('overflow');
  return {
    sourceAmountMinor: amountMinor, sourceCurrency: currency, fxRate: rate.value, fxRateDate: rate.date,
    fxCoefficient: coefficient, rubMinor: Number(rub),
  };
}

/** Parses https://www.cbr.ru/scripts/XML_daily.asp (already decoded from windows-1251). */
export function parseCbrDailyXml(xml: string): { date: string; rates: Map<string, CbrRate> } {
  const dm = /<ValCurs[^>]*\bDate="(\d{2})\.(\d{2})\.(\d{4})"/.exec(xml);
  if (!dm) throw new Error('CBR XML: no ValCurs Date');
  const date = `${dm[3]}-${dm[2]}-${dm[1]}`;
  const rates = new Map<string, CbrRate>();
  for (const m of xml.matchAll(/<Valute\b[^>]*>([\s\S]*?)<\/Valute>/g)) {
    const body = m[1]!;
    const tag = (t: string) => new RegExp(`<${t}>([^<]*)</${t}>`).exec(body)?.[1]?.trim();
    const code = tag('CharCode');
    const nominal = Number(tag('Nominal'));
    const value = tag('Value')?.replace(',', '.');
    if (code && value && Number.isInteger(nominal) && nominal > 0) rates.set(code, { currency: code, nominal, value, date });
  }
  if (rates.size === 0) throw new Error('CBR XML: no rates');
  return { date, rates };
}

export interface RateCache {
  get(date: string, currency: string): CbrRate | undefined;
  put(rate: CbrRate): void;
  latestBefore(date: string, currency: string): CbrRate | undefined;
}

export class InMemoryRateCache implements RateCache {
  private m = new Map<string, CbrRate>();
  get(date: string, currency: string) { return this.m.get(`${date}|${currency}`); }
  put(rate: CbrRate) { this.m.set(`${rate.date}|${rate.currency}`, rate); }
  latestBefore(date: string, currency: string) {
    return [...this.m.values()].filter((r) => r.currency === currency && r.date <= date).sort((a, b) => b.date.localeCompare(a.date))[0];
  }
}

export type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;

/**
 * Rate provider: cache → CBR → last known rate (flagged stale). No rate at all → throws:
 * cost is not written with a guessed rate ("деньги деградировать не могут").
 */
export class CbrRateProvider {
  constructor(private readonly fetchFn: FetchLike, private readonly cache: RateCache = new InMemoryRateCache()) {}

  static url(date: string): string {
    const [y, m, d] = date.split('-');
    return `https://www.cbr.ru/scripts/XML_daily.asp?date_req=${d}/${m}/${y}`;
  }

  async rate(date: string, currency: string): Promise<CbrRate & { stale: boolean }> {
    const hit = this.cache.get(date, currency);
    if (hit) return { ...hit, stale: false };
    try {
      const res = await this.fetchFn(CbrRateProvider.url(date));
      if (!res.ok) throw new Error(`CBR HTTP ${res.status}`);
      const xml = new TextDecoder('windows-1251').decode(await res.arrayBuffer());
      const parsed = parseCbrDailyXml(xml);
      for (const r of parsed.rates.values()) this.cache.put(r);
      const r = parsed.rates.get(currency);
      if (r) return { ...r, stale: r.date !== date };
    } catch {
      // fall through to last known rate
    }
    const last = this.cache.latestBefore(date, currency);
    if (!last) throw new Error(`no CBR rate for ${currency} on or before ${date}`);
    return { ...last, stale: true };
  }
}
