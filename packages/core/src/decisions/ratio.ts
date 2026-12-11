/**
 * Commercial AI Cost Ratio [v0.4, 07] with threshold from settings (Δ6.3).
 * Numerator: commercial costs of the company; denominator: confirmed ledger credits.
 * OWNER_DIRECTED spend and other companies' spend must be excluded by the caller.
 */
export type RatioState = 'ok' | 'exceeded' | 'no_revenue_grace' | 'no_data';

export function evaluateRatio(i: {
  costsMinor: number;
  confirmedCreditsMinor: number;
  thresholdBps: number;
  firstCostAt?: Date;
  now: Date;
  graceSeconds: number;
}): { ratioBps: number; state: RatioState } {
  if (i.costsMinor < 0 || i.confirmedCreditsMinor < 0) throw new Error('negative metrics');
  if (i.confirmedCreditsMinor === 0) {
    if (i.costsMinor === 0) return { ratioBps: 0, state: 'no_data' }; // empty metrics show 0
    const since = i.firstCostAt ? i.now.getTime() - i.firstCostAt.getTime() : Infinity;
    return { ratioBps: 0, state: since <= i.graceSeconds * 1000 ? 'no_revenue_grace' : 'exceeded' };
  }
  // ceil, so that a borderline value is not rounded below the threshold
  const ratioBps = Math.ceil((i.costsMinor * 10_000) / i.confirmedCreditsMinor);
  return { ratioBps, state: ratioBps > i.thresholdBps ? 'exceeded' : 'ok' };
}
