import { DomainError } from './errors';
import { json, one, type Queryable } from './client';

export type LlmCallStatus = 'success' | 'retry' | 'failed' | 'partial';

export interface PricingSnapshot {
  modelPattern: string;
  displayName: string;
  currency: 'RUB' | 'USD';
  inputPer1M: number;
  cachedInputPer1M: number;
  outputPer1M: number;
  reasoningPer1M: number;
  usdToRub: number;
  fxCoef: number;
  effectiveRate: number;
  providerReportedCostMinor?: number | null;
  estimatedFromTimeout?: boolean;
  formula: string;
}

export interface ModelTariffRow {
  id: string;
  model_pattern: string;
  display_name: string;
  currency: 'RUB' | 'USD';
  input_per_1m: string | number;
  cached_input_per_1m: string | number;
  output_per_1m: string | number;
  reasoning_per_1m: string | number;
  is_default: boolean;
  notes: string;
  updated_by: string | null;
  updated_at: Date;
}

export interface ModelTariffView {
  id: string;
  modelPattern: string;
  displayName: string;
  currency: 'RUB' | 'USD';
  inputPer1M: number;
  cachedInputPer1M: number;
  outputPer1M: number;
  reasoningPer1M: number;
  isDefault: boolean;
  notes: string;
  updatedAt: string;
}

export interface EffectiveFx {
  usdToRub: number;
  fxCoef: number;
  effectiveUsdToRub: number;
  source: string;
}

export interface LlmCallEventRow {
  id: string;
  company_id: string | null;
  agent_id: string | null;
  initiative_id: string | null;
  task_id: string | null;
  run_id: string | null;
  provider_id: string | null;
  model: string;
  input_tokens: number | string;
  cached_tokens: number | string;
  output_tokens: number | string;
  reasoning_tokens: number | string;
  rub_minor: number | string;
  provider_cost_minor: number | string | null;
  is_estimate: boolean;
  status: LlmCallStatus;
  http_status: number | null;
  duration_ms: number | null;
  error_detail: string | null;
  pricing_snapshot: PricingSnapshot;
  created_at: Date;
}

export interface ProviderLedgerRow {
  id: string;
  provider_id: string | null;
  entry_type: 'topup' | 'reconciliation' | 'adjustment';
  amount_minor: number | string;
  balance_after_minor: number | string | null;
  note: string;
  created_by: string | null;
  created_at: Date;
}

export interface SpendingLimitRow {
  id: string;
  scope_type: 'holding' | 'company' | 'agent';
  scope_id: string | null;
  period: 'daily' | 'monthly';
  soft_limit_minor: number | string;
  hard_limit_minor: number | string;
  enabled: boolean;
  updated_by: string | null;
  updated_at: Date;
}

const num = (v: unknown): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

const FALLBACK_TARIFF = {
  modelPattern: 'default',
  displayName: 'Тариф по умолчанию',
  currency: 'RUB' as const,
  inputPer1M: 8.34,
  cachedInputPer1M: 4.17,
  outputPer1M: 25.01,
  reasoningPer1M: 25.01,
};

function toTariffView(r: ModelTariffRow): ModelTariffView {
  return {
    id: r.id,
    modelPattern: r.model_pattern,
    displayName: r.display_name,
    currency: r.currency,
    inputPer1M: num(r.input_per_1m),
    cachedInputPer1M: num(r.cached_input_per_1m),
    outputPer1M: num(r.output_per_1m),
    reasoningPer1M: num(r.reasoning_per_1m),
    isDefault: !!r.is_default,
    notes: r.notes ?? '',
    updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
  };
}

/** Reads effective USD->RUB rate and correction coefficient from system_settings and currency_rates. */
export async function getEffectiveFxRate(q: Queryable): Promise<EffectiveFx> {
  const rows = await q.query<{ key: string; value: unknown }>(
    `SELECT key, value FROM system_settings WHERE key IN ('llm.usd_to_rub', 'fx.coef')`,
  ).catch(() => []);
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const parseDec = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const raw = typeof v === 'string' ? v.replace(',', '.') : v;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  };
  let usdToRub = parseDec(map.get('llm.usd_to_rub'));
  let source = 'settings';
  if (usdToRub === null) {
    const rateRow = await one<{ rate: string | number; nominal: number }>(
      q,
      `SELECT rate, nominal FROM currency_rates WHERE currency = 'USD' ORDER BY rate_date DESC LIMIT 1`,
    ).catch(() => undefined);
    if (rateRow && num(rateRow.rate) > 0 && num(rateRow.nominal) > 0) {
      usdToRub = num(rateRow.rate) / num(rateRow.nominal);
      source = 'cbr';
    } else {
      usdToRub = 92;
      source = 'default';
    }
  }
  const fxCoef = parseDec(map.get('fx.coef')) ?? 1;
  return {
    usdToRub: Math.round(usdToRub * 10000) / 10000,
    fxCoef: Math.round(fxCoef * 10000) / 10000,
    effectiveUsdToRub: Math.round(usdToRub * fxCoef * 10000) / 10000,
    source,
  };
}

export async function listModelTariffs(q: Queryable): Promise<ModelTariffView[]> {
  const rows = await q.query<ModelTariffRow>(
    `SELECT * FROM llm_model_tariffs ORDER BY is_default ASC, model_pattern ASC`,
  );
  return rows.map(toTariffView);
}

export async function resolveModelTariff(q: Queryable, model?: string | null): Promise<{
  modelPattern: string;
  displayName: string;
  currency: 'RUB' | 'USD';
  inputPer1M: number;
  cachedInputPer1M: number;
  outputPer1M: number;
  reasoningPer1M: number;
}> {
  const tariffs = await listModelTariffs(q).catch(() => [] as ModelTariffView[]);
  const m = (model ?? '').trim().toLowerCase();
  if (m) {
    const exact = tariffs.find((t) => t.modelPattern.toLowerCase() === m);
    if (exact) return exact;
    const prefix = tariffs
      .filter((t) => !t.isDefault && t.modelPattern !== 'default' && m.startsWith(t.modelPattern.toLowerCase()))
      .sort((a, b) => b.modelPattern.length - a.modelPattern.length)[0];
    if (prefix) return prefix;
  }
  const def = tariffs.find((t) => t.isDefault) ?? tariffs.find((t) => t.modelPattern === 'default');
  return def ?? FALLBACK_TARIFF;
}

export function computeLlmCostWithSnapshot(
  tokens: {
    inputTokens: number;
    cachedTokens?: number;
    outputTokens: number;
    reasoningTokens?: number;
    providerCostMinor?: number | null;
    estimatedFromTimeout?: boolean;
  },
  tariff: {
    modelPattern: string;
    displayName: string;
    currency: 'RUB' | 'USD';
    inputPer1M: number;
    cachedInputPer1M: number;
    outputPer1M: number;
    reasoningPer1M: number;
  },
  fx: EffectiveFx,
): { rubMinor: number; isEstimate: boolean; pricingSnapshot: PricingSnapshot } {
  const input = Math.max(0, Math.floor(num(tokens.inputTokens)));
  const cached = Math.min(input, Math.max(0, Math.floor(num(tokens.cachedTokens))));
  const nonCachedInput = Math.max(0, input - cached);
  const output = Math.max(0, Math.floor(num(tokens.outputTokens)));
  const reasoning = Math.max(0, Math.floor(num(tokens.reasoningTokens)));
  const effectiveRate = tariff.currency === 'USD' ? fx.effectiveUsdToRub : 1;

  const hasProviderCost = tokens.providerCostMinor !== null && tokens.providerCostMinor !== undefined && Number.isFinite(Number(tokens.providerCostMinor)) && Number(tokens.providerCostMinor) >= 0;

  let rubMinor: number;
  let formula: string;
  if (hasProviderCost) {
    rubMinor = Math.round(Number(tokens.providerCostMinor));
    formula = `Фактическая стоимость от провайдера: ${(rubMinor / 100).toFixed(2)} ₽`;
  } else {
    const inPart = (nonCachedInput * tariff.inputPer1M) / 1_000_000;
    const cachePart = (cached * tariff.cachedInputPer1M) / 1_000_000;
    const outPart = (output * tariff.outputPer1M) / 1_000_000;
    // In OpenAI-compatible usage, completion_tokens includes reasoning_tokens; add premium only if reasoning tariff exceeds output tariff.
    const reasoningExtra = reasoning > 0 && tariff.reasoningPer1M > tariff.outputPer1M
      ? (reasoning * (tariff.reasoningPer1M - tariff.outputPer1M)) / 1_000_000
      : 0;
    const totalInCurrency = inPart + cachePart + outPart + reasoningExtra;
    const totalRub = totalInCurrency * effectiveRate;
    rubMinor = Math.max(0, Math.round(totalRub * 100));
    const cur = tariff.currency;
    formula = tariff.currency === 'USD'
      ? `((${nonCachedInput}×${tariff.inputPer1M} + ${cached}×${tariff.cachedInputPer1M} + ${output}×${tariff.outputPer1M}) / 1M ${cur}) × ${effectiveRate} ₽/USD`
      : `(${nonCachedInput}×${tariff.inputPer1M} + ${cached}×${tariff.cachedInputPer1M} + ${output}×${tariff.outputPer1M}) / 1M ₽`;
  }

  return {
    rubMinor,
    isEstimate: !hasProviderCost,
    pricingSnapshot: {
      modelPattern: tariff.modelPattern,
      displayName: tariff.displayName,
      currency: tariff.currency,
      inputPer1M: tariff.inputPer1M,
      cachedInputPer1M: tariff.cachedInputPer1M,
      outputPer1M: tariff.outputPer1M,
      reasoningPer1M: tariff.reasoningPer1M,
      usdToRub: fx.usdToRub,
      fxCoef: fx.fxCoef,
      effectiveRate,
      providerReportedCostMinor: hasProviderCost ? rubMinor : null,
      ...(tokens.estimatedFromTimeout ? { estimatedFromTimeout: true } : {}),
      formula,
    },
  };
}

export async function upsertModelTariff(
  q: Queryable,
  input: {
    modelPattern: string;
    displayName?: string;
    currency: 'RUB' | 'USD';
    inputPer1M: number;
    cachedInputPer1M?: number;
    outputPer1M: number;
    reasoningPer1M?: number;
    isDefault?: boolean;
    notes?: string;
    updatedBy?: string | null;
  },
): Promise<ModelTariffView> {
  const pattern = input.modelPattern.trim();
  if (!pattern) throw new DomainError('validation', 422, { field: 'modelPattern' });
  if (input.currency !== 'RUB' && input.currency !== 'USD') throw new DomainError('validation', 422, { field: 'currency' });
  const inP = Math.max(0, Number(input.inputPer1M));
  const outP = Math.max(0, Number(input.outputPer1M));
  const cacheP = Math.max(0, Number(input.cachedInputPer1M ?? inP * 0.5));
  const reasonP = Math.max(0, Number(input.reasoningPer1M ?? outP));
  if (![inP, outP, cacheP, reasonP].every(Number.isFinite)) throw new DomainError('validation', 422, { field: 'tariff' });
  const displayName = (input.displayName ?? pattern).trim() || pattern;
  const row = await one<ModelTariffRow>(
    q,
    `INSERT INTO llm_model_tariffs (model_pattern, display_name, currency, input_per_1m, cached_input_per_1m, output_per_1m, reasoning_per_1m, is_default, notes, updated_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
     ON CONFLICT (model_pattern) DO UPDATE SET
       display_name = EXCLUDED.display_name,
       currency = EXCLUDED.currency,
       input_per_1m = EXCLUDED.input_per_1m,
       cached_input_per_1m = EXCLUDED.cached_input_per_1m,
       output_per_1m = EXCLUDED.output_per_1m,
       reasoning_per_1m = EXCLUDED.reasoning_per_1m,
       is_default = COALESCE($8, llm_model_tariffs.is_default),
       notes = EXCLUDED.notes,
       updated_by = EXCLUDED.updated_by,
       updated_at = now()
     RETURNING *`,
    [pattern, displayName, input.currency, inP, cacheP, outP, reasonP, input.isDefault ?? false, (input.notes ?? '').trim(), input.updatedBy ?? null],
  );
  return toTariffView(row!);
}

export interface NewLlmCallEvent {
  companyId?: string | null;
  agentId?: string | null;
  initiativeId?: string | null;
  taskId?: string | null;
  runId?: string | null;
  providerId?: string | null;
  model?: string | null;
  inputTokens?: number;
  cachedTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  providerCostMinor?: number | null;
  status?: LlmCallStatus;
  httpStatus?: number | null;
  durationMs?: number | null;
  errorDetail?: string | null;
  estimatedFromTimeout?: boolean;
}

/** Immediately records a single LLM call (success, retry, or failed/timeout) with its exact tariff snapshot. */
export async function recordLlmCallEvent(q: Queryable, ev: NewLlmCallEvent): Promise<LlmCallEventRow> {
  const [tariff, fx] = await Promise.all([resolveModelTariff(q, ev.model), getEffectiveFxRate(q)]);
  const inputTokens = Math.max(0, Math.floor(num(ev.inputTokens)));
  const cachedTokens = Math.min(inputTokens, Math.max(0, Math.floor(num(ev.cachedTokens))));
  const outputTokens = Math.max(0, Math.floor(num(ev.outputTokens)));
  const reasoningTokens = Math.max(0, Math.floor(num(ev.reasoningTokens)));
  const calc = computeLlmCostWithSnapshot(
    {
      inputTokens,
      cachedTokens,
      outputTokens,
      reasoningTokens,
      providerCostMinor: ev.providerCostMinor ?? null,
      estimatedFromTimeout: ev.estimatedFromTimeout,
    },
    tariff,
    fx,
  );
  const row = await one<LlmCallEventRow>(
    q,
    `INSERT INTO llm_call_events (
       company_id, agent_id, initiative_id, task_id, run_id, provider_id, model,
       input_tokens, cached_tokens, output_tokens, reasoning_tokens,
       rub_minor, provider_cost_minor, is_estimate, status, http_status, duration_ms, error_detail, pricing_snapshot
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb)
     RETURNING *`,
    [
      ev.companyId ?? null,
      ev.agentId ?? null,
      ev.initiativeId ?? null,
      ev.taskId ?? null,
      ev.runId ?? null,
      ev.providerId ?? null,
      (ev.model ?? '').trim(),
      inputTokens,
      cachedTokens,
      outputTokens,
      reasoningTokens,
      calc.rubMinor,
      ev.providerCostMinor ?? null,
      calc.isEstimate,
      ev.status ?? 'success',
      ev.httpStatus ?? null,
      ev.durationMs !== null && ev.durationMs !== undefined ? Math.max(0, Math.round(ev.durationMs)) : null,
      ev.errorDetail ? ev.errorDetail.slice(0, 400) : null,
      json(calc.pricingSnapshot),
    ],
  );
  return row!;
}

/**
 * Unified SQL CTE combining per-call llm_call_events with historical/backfilled cost_attributions
 * that have no matching llm_call_events rows (preventing double-counting while keeping full history).
 */
const UNIFIED_OPS_CTE = `
WITH unified_ops AS (
  SELECT
    e.id,
    'call'::text AS source,
    e.created_at,
    e.company_id,
    e.agent_id,
    e.initiative_id,
    e.task_id,
    e.run_id,
    e.provider_id,
    coalesce(nullif(e.model, ''), 'unknown') AS model,
    e.input_tokens,
    e.cached_tokens,
    e.output_tokens,
    e.reasoning_tokens,
    e.rub_minor,
    e.is_estimate,
    e.status,
    e.http_status,
    e.duration_ms,
    e.error_detail,
    e.pricing_snapshot
  FROM llm_call_events e
  UNION ALL
  SELECT
    ca.id,
    'run'::text AS source,
    ca.created_at,
    ca.company_id,
    ca.agent_id,
    ca.initiative_id,
    ca.task_id,
    ca.run_id,
    ca.provider_id,
    coalesce(nullif(ca.model, ''), 'unknown') AS model,
    coalesce(ca.input_tokens, 0) AS input_tokens,
    coalesce(ca.cached_tokens, 0) AS cached_tokens,
    coalesce(ca.output_tokens, 0) AS output_tokens,
    coalesce(ca.reasoning_tokens, 0) AS reasoning_tokens,
    ca.rub_minor,
    ca.is_estimate,
    coalesce(ca.status, 'success') AS status,
    ca.http_status,
    ca.duration_ms,
    ca.error_detail,
    coalesce(ca.pricing_snapshot, '{}'::jsonb) AS pricing_snapshot
  FROM cost_attributions ca
  WHERE ca.category IN ('model', 'subscription_estimate')
    AND (ca.run_id IS NULL OR NOT EXISTS (SELECT 1 FROM llm_call_events e2 WHERE e2.run_id = ca.run_id))
)
`;

/** Computes current provider balance (topups + reconciliations + adjustments - all tracked spend). */
export async function getProviderBalanceSummary(q: Queryable, companyIds?: string[] | null) {
  const [ledgerAgg, spendAgg] = await Promise.all([
    one<{ topups: string; reconciliations: string; adjustments: string; net_ledger: string }>(
      q,
      `SELECT
         coalesce(sum(amount_minor) FILTER (WHERE entry_type = 'topup'), 0)::text AS topups,
         coalesce(sum(amount_minor) FILTER (WHERE entry_type = 'reconciliation'), 0)::text AS reconciliations,
         coalesce(sum(amount_minor) FILTER (WHERE entry_type = 'adjustment'), 0)::text AS adjustments,
         coalesce(sum(amount_minor), 0)::text AS net_ledger
       FROM llm_provider_ledger`,
    ),
    one<{ total_spend: string }>(
      q,
      UNIFIED_OPS_CTE +
        `SELECT coalesce(sum(rub_minor), 0)::text AS total_spend
         FROM unified_ops
         WHERE ($1::uuid[] IS NULL OR company_id = ANY($1::uuid[]))`,
      [companyIds ?? null],
    ),
  ]);
  const totalTopupsMinor = num(ledgerAgg?.topups);
  const totalReconciliationsMinor = num(ledgerAgg?.reconciliations);
  const totalAdjustmentsMinor = num(ledgerAgg?.adjustments);
  const netLedgerMinor = num(ledgerAgg?.net_ledger);
  const totalTrackedSpendMinor = num(spendAgg?.total_spend);
  const balanceMinor = netLedgerMinor - totalTrackedSpendMinor;
  return {
    totalTopupsMinor,
    totalReconciliationsMinor,
    totalAdjustmentsMinor,
    netLedgerMinor,
    totalTrackedSpendMinor,
    balanceMinor,
  };
}

export async function addProviderLedgerEntry(
  q: Queryable,
  input: {
    entryType: 'topup' | 'reconciliation' | 'adjustment';
    amountMinor?: number;
    actualBalanceMinor?: number;
    providerId?: string | null;
    note?: string;
    createdBy?: string | null;
  },
): Promise<{ entry: ProviderLedgerRow; balanceMinor: number }> {
  const cur = await getProviderBalanceSummary(q);
  let amountMinor: number;
  let balanceAfterMinor: number;
  if (input.entryType === 'reconciliation' && input.actualBalanceMinor !== undefined && input.actualBalanceMinor !== null) {
    const target = Math.round(Number(input.actualBalanceMinor));
    if (!Number.isFinite(target)) throw new DomainError('validation', 422, { field: 'actualBalanceMinor' });
    amountMinor = target - cur.balanceMinor;
    balanceAfterMinor = target;
  } else {
    const raw = Math.round(Number(input.amountMinor));
    if (!Number.isFinite(raw) || (input.entryType === 'topup' && raw <= 0)) {
      throw new DomainError('validation', 422, { field: 'amountMinor' });
    }
    amountMinor = raw;
    balanceAfterMinor = cur.balanceMinor + amountMinor;
  }
  const row = await one<ProviderLedgerRow>(
    q,
    `INSERT INTO llm_provider_ledger (provider_id, entry_type, amount_minor, balance_after_minor, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [input.providerId ?? null, input.entryType, amountMinor, balanceAfterMinor, (input.note ?? '').trim(), input.createdBy ?? null],
  );
  return { entry: row!, balanceMinor: balanceAfterMinor };
}

export async function listProviderLedger(q: Queryable, limit = 50): Promise<ProviderLedgerRow[]> {
  return q.query<ProviderLedgerRow>(
    `SELECT * FROM llm_provider_ledger ORDER BY created_at DESC LIMIT $1`,
    [Math.min(Math.max(1, limit), 200)],
  );
}

export async function upsertSpendingLimit(
  q: Queryable,
  input: {
    scopeType: 'holding' | 'company' | 'agent';
    scopeId?: string | null;
    period: 'daily' | 'monthly';
    softLimitMinor: number;
    hardLimitMinor: number;
    enabled?: boolean;
    updatedBy?: string | null;
  },
): Promise<SpendingLimitRow> {
  if (!['holding', 'company', 'agent'].includes(input.scopeType)) throw new DomainError('validation', 422, { field: 'scopeType' });
  if (input.period !== 'daily' && input.period !== 'monthly') throw new DomainError('validation', 422, { field: 'period' });
  const scopeId = input.scopeType === 'holding' ? null : (input.scopeId ?? null);
  if (input.scopeType !== 'holding' && !scopeId) throw new DomainError('validation', 422, { field: 'scopeId' });
  const soft = Math.max(0, Math.round(Number(input.softLimitMinor)));
  const hard = Math.max(0, Math.round(Number(input.hardLimitMinor)));
  if (!Number.isFinite(soft) || !Number.isFinite(hard)) throw new DomainError('validation', 422, { field: 'limits' });
  const existing = await one<SpendingLimitRow>(
    q,
    `SELECT * FROM spending_limits
     WHERE scope_type = $1
       AND coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce($2::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
       AND period = $3 LIMIT 1`,
    [input.scopeType, scopeId, input.period],
  );
  if (existing) {
    const updated = await one<SpendingLimitRow>(
      q,
      `UPDATE spending_limits SET soft_limit_minor = $2, hard_limit_minor = $3, enabled = $4, updated_by = $5, updated_at = now() WHERE id = $1 RETURNING *`,
      [existing.id, soft, hard, input.enabled ?? true, input.updatedBy ?? null],
    );
    return updated!;
  }
  const inserted = await one<SpendingLimitRow>(
    q,
    `INSERT INTO spending_limits (scope_type, scope_id, period, soft_limit_minor, hard_limit_minor, enabled, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [input.scopeType, scopeId, input.period, soft, hard, input.enabled ?? true, input.updatedBy ?? null],
  );
  return inserted!;
}

export async function deleteSpendingLimit(q: Queryable, id: string): Promise<boolean> {
  const row = await one<{ id: string }>(q, `DELETE FROM spending_limits WHERE id = $1 RETURNING id`, [id]);
  return !!row;
}

export interface KassaOperationItem {
  id: string;
  source: 'call' | 'run';
  createdAt: string;
  companyId: string | null;
  companyName: string | null;
  agentId: string | null;
  agentName: string | null;
  roleKey: string | null;
  runId: string | null;
  taskId: string | null;
  taskTitle: string | null;
  model: string;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  rubMinor: number;
  isEstimate: boolean;
  status: LlmCallStatus;
  httpStatus: number | null;
  durationMs: number | null;
  errorDetail: string | null;
  pricingSnapshot: PricingSnapshot | Record<string, unknown>;
}

export interface KassaOperationsFilter {
  companyIds?: string[] | null;
  agentId?: string | null;
  model?: string | null;
  status?: LlmCallStatus | null;
  from?: Date | null;
  to?: Date | null;
  limit?: number;
  offset?: number;
}

export async function listKassaOperations(q: Queryable, f: KassaOperationsFilter = {}): Promise<{ items: KassaOperationItem[]; total: number }> {
  const limit = Math.min(Math.max(1, f.limit ?? 100), 1000);
  const offset = Math.max(0, f.offset ?? 0);
  const where = `
    WHERE ($1::uuid[] IS NULL OR u.company_id = ANY($1::uuid[]))
      AND ($2::uuid IS NULL OR u.agent_id = $2::uuid)
      AND ($3::text IS NULL OR u.model = $3::text)
      AND ($4::text IS NULL OR u.status = $4::text)
      AND ($5::timestamptz IS NULL OR u.created_at >= $5::timestamptz)
      AND ($6::timestamptz IS NULL OR u.created_at <= $6::timestamptz)
  `;
  const params = [f.companyIds ?? null, f.agentId ?? null, f.model ?? null, f.status ?? null, f.from ?? null, f.to ?? null];
  const [countRow, rows] = await Promise.all([
    one<{ cnt: string }>(q, UNIFIED_OPS_CTE + `SELECT count(*)::text AS cnt FROM unified_ops u ` + where, params),
    q.query<{
      id: string; source: 'call' | 'run'; created_at: Date; company_id: string | null; company_name: string | null;
      agent_id: string | null; agent_name: string | null; role_key: string | null;
      run_id: string | null; task_id: string | null; task_title: string | null;
      model: string; input_tokens: string; cached_tokens: string; output_tokens: string; reasoning_tokens: string;
      rub_minor: string; is_estimate: boolean; status: LlmCallStatus; http_status: number | null;
      duration_ms: number | null; error_detail: string | null; pricing_snapshot: PricingSnapshot;
    }>(
      UNIFIED_OPS_CTE +
        `SELECT u.*, co.name AS company_name, a.display_name AS agent_name, a.role_key AS role_key, ct.title AS task_title
         FROM unified_ops u
         LEFT JOIN companies co ON co.id = u.company_id
         LEFT JOIN agents a ON a.id = u.agent_id
         LEFT JOIN company_tasks ct ON ct.id = u.task_id
         ` + where + `
         ORDER BY u.created_at DESC
         LIMIT $7 OFFSET $8`,
      [...params, limit, offset],
    ),
  ]);
  return {
    total: num(countRow?.cnt),
    items: rows.map((r) => ({
      id: r.id,
      source: r.source,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      companyId: r.company_id,
      companyName: r.company_name,
      agentId: r.agent_id,
      agentName: r.agent_name,
      roleKey: r.role_key,
      runId: r.run_id,
      taskId: r.task_id,
      taskTitle: r.task_title,
      model: r.model,
      inputTokens: num(r.input_tokens),
      cachedTokens: num(r.cached_tokens),
      outputTokens: num(r.output_tokens),
      reasoningTokens: num(r.reasoning_tokens),
      rubMinor: num(r.rub_minor),
      isEstimate: !!r.is_estimate,
      status: r.status,
      httpStatus: r.http_status,
      durationMs: r.duration_ms,
      errorDetail: r.error_detail,
      pricingSnapshot: r.pricing_snapshot ?? {},
    })),
  };
}

export async function getKassaOverview(
  q: Queryable,
  f: { companyIds?: string[] | null; from?: Date | null; to?: Date | null; granularity?: 'hour' | 'day' } = {},
) {
  const scope = f.companyIds ?? null;
  const granularity = f.granularity === 'day' ? 'day' : 'hour';

  const [balance, kpiRow, byCompanyRows, byAgentRows, byModelRows, byTaskRows, seriesRows, tariffs, fx, limitsRows, providerLedger, unattrRow] = await Promise.all([
    getProviderBalanceSummary(q, scope),
    one<{
      spend_today: string; spend_24h: string; spend_7d: string; spend_30d: string; spend_all: string;
      calls_24h: string; failed_24h: string; calls_all: string; failed_all: string;
      in_all: string; cache_all: string; out_all: string; reason_all: string;
      active_days_7d: string;
    }>(
      q,
      UNIFIED_OPS_CTE +
        `SELECT
           coalesce(sum(rub_minor) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow'), 0)::text AS spend_today,
           coalesce(sum(rub_minor) FILTER (WHERE created_at >= now() - interval '24 hours'), 0)::text AS spend_24h,
           coalesce(sum(rub_minor) FILTER (WHERE created_at >= now() - interval '7 days'), 0)::text AS spend_7d,
           coalesce(sum(rub_minor) FILTER (WHERE created_at >= now() - interval '30 days'), 0)::text AS spend_30d,
           coalesce(sum(rub_minor), 0)::text AS spend_all,
           count(*) FILTER (WHERE created_at >= now() - interval '24 hours')::text AS calls_24h,
           count(*) FILTER (WHERE created_at >= now() - interval '24 hours' AND status IN ('failed','retry'))::text AS failed_24h,
           count(*)::text AS calls_all,
           count(*) FILTER (WHERE status IN ('failed','retry'))::text AS failed_all,
           coalesce(sum(input_tokens), 0)::text AS in_all,
           coalesce(sum(cached_tokens), 0)::text AS cache_all,
           coalesce(sum(output_tokens), 0)::text AS out_all,
           coalesce(sum(reasoning_tokens), 0)::text AS reason_all,
           greatest(1, count(DISTINCT date_trunc('day', created_at)) FILTER (WHERE created_at >= now() - interval '7 days'))::text AS active_days_7d
         FROM unified_ops
         WHERE ($1::uuid[] IS NULL OR company_id = ANY($1::uuid[]))`,
      [scope],
    ),
    q.query<{ company_id: string | null; company_name: string | null; calls: string; failed: string; in_tok: string; cache_tok: string; out_tok: string; reason_tok: string; rub: string }>(
      UNIFIED_OPS_CTE +
        `SELECT u.company_id, coalesce(co.name, 'Без компании') AS company_name,
           count(*)::text AS calls, count(*) FILTER (WHERE u.status IN ('failed','retry'))::text AS failed,
           coalesce(sum(u.input_tokens), 0)::text AS in_tok, coalesce(sum(u.cached_tokens), 0)::text AS cache_tok,
           coalesce(sum(u.output_tokens), 0)::text AS out_tok, coalesce(sum(u.reasoning_tokens), 0)::text AS reason_tok,
           coalesce(sum(u.rub_minor), 0)::text AS rub
         FROM unified_ops u LEFT JOIN companies co ON co.id = u.company_id
         WHERE ($1::uuid[] IS NULL OR u.company_id = ANY($1::uuid[]))
           AND ($2::timestamptz IS NULL OR u.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR u.created_at <= $3::timestamptz)
         GROUP BY u.company_id, co.name ORDER BY sum(u.rub_minor) DESC, count(*) DESC`,
      [scope, f.from ?? null, f.to ?? null],
    ),
    q.query<{ agent_id: string | null; agent_name: string | null; role_key: string | null; company_id: string | null; company_name: string | null; calls: string; failed: string; in_tok: string; cache_tok: string; out_tok: string; reason_tok: string; rub: string }>(
      UNIFIED_OPS_CTE +
        `SELECT u.agent_id, coalesce(a.display_name, 'Без сотрудника') AS agent_name, a.role_key,
           u.company_id, co.name AS company_name,
           count(*)::text AS calls, count(*) FILTER (WHERE u.status IN ('failed','retry'))::text AS failed,
           coalesce(sum(u.input_tokens), 0)::text AS in_tok, coalesce(sum(u.cached_tokens), 0)::text AS cache_tok,
           coalesce(sum(u.output_tokens), 0)::text AS out_tok, coalesce(sum(u.reasoning_tokens), 0)::text AS reason_tok,
           coalesce(sum(u.rub_minor), 0)::text AS rub
         FROM unified_ops u LEFT JOIN agents a ON a.id = u.agent_id LEFT JOIN companies co ON co.id = u.company_id
         WHERE ($1::uuid[] IS NULL OR u.company_id = ANY($1::uuid[]))
           AND ($2::timestamptz IS NULL OR u.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR u.created_at <= $3::timestamptz)
         GROUP BY u.agent_id, a.display_name, a.role_key, u.company_id, co.name ORDER BY sum(u.rub_minor) DESC, count(*) DESC`,
      [scope, f.from ?? null, f.to ?? null],
    ),
    q.query<{ model: string; calls: string; failed: string; in_tok: string; cache_tok: string; out_tok: string; reason_tok: string; rub: string }>(
      UNIFIED_OPS_CTE +
        `SELECT u.model,
           count(*)::text AS calls, count(*) FILTER (WHERE u.status IN ('failed','retry'))::text AS failed,
           coalesce(sum(u.input_tokens), 0)::text AS in_tok, coalesce(sum(u.cached_tokens), 0)::text AS cache_tok,
           coalesce(sum(u.output_tokens), 0)::text AS out_tok, coalesce(sum(u.reasoning_tokens), 0)::text AS reason_tok,
           coalesce(sum(u.rub_minor), 0)::text AS rub
         FROM unified_ops u
         WHERE ($1::uuid[] IS NULL OR u.company_id = ANY($1::uuid[]))
           AND ($2::timestamptz IS NULL OR u.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR u.created_at <= $3::timestamptz)
         GROUP BY u.model ORDER BY sum(u.rub_minor) DESC, count(*) DESC`,
      [scope, f.from ?? null, f.to ?? null],
    ),
    q.query<{ task_id: string | null; task_title: string | null; company_id: string | null; company_name: string | null; calls: string; failed: string; in_tok: string; out_tok: string; rub: string }>(
      UNIFIED_OPS_CTE +
        `SELECT u.task_id, coalesce(ct.title, 'Без задачи') AS task_title, u.company_id, co.name AS company_name,
           count(*)::text AS calls, count(*) FILTER (WHERE u.status IN ('failed','retry'))::text AS failed,
           coalesce(sum(u.input_tokens), 0)::text AS in_tok, coalesce(sum(u.output_tokens), 0)::text AS out_tok,
           coalesce(sum(u.rub_minor), 0)::text AS rub
         FROM unified_ops u LEFT JOIN company_tasks ct ON ct.id = u.task_id LEFT JOIN companies co ON co.id = u.company_id
         WHERE ($1::uuid[] IS NULL OR u.company_id = ANY($1::uuid[]))
           AND ($2::timestamptz IS NULL OR u.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR u.created_at <= $3::timestamptz)
         GROUP BY u.task_id, ct.title, u.company_id, co.name ORDER BY sum(u.rub_minor) DESC, count(*) DESC LIMIT 50`,
      [scope, f.from ?? null, f.to ?? null],
    ),
    q.query<{ bucket: Date; calls: string; failed: string; in_tok: string; out_tok: string; rub: string }>(
      UNIFIED_OPS_CTE +
        `SELECT date_trunc($4::text, u.created_at) AS bucket,
           count(*)::text AS calls, count(*) FILTER (WHERE u.status IN ('failed','retry'))::text AS failed,
           coalesce(sum(u.input_tokens), 0)::text AS in_tok, coalesce(sum(u.output_tokens), 0)::text AS out_tok,
           coalesce(sum(u.rub_minor), 0)::text AS rub
         FROM unified_ops u
         WHERE ($1::uuid[] IS NULL OR u.company_id = ANY($1::uuid[]))
           AND ($2::timestamptz IS NULL OR u.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR u.created_at <= $3::timestamptz)
         GROUP BY 1 ORDER BY 1 ASC LIMIT 120`,
      [scope, f.from ?? null, f.to ?? null, granularity],
    ),
    listModelTariffs(q),
    getEffectiveFxRate(q),
    q.query<SpendingLimitRow & { scope_name: string | null }>(
      `SELECT sl.*,
         CASE sl.scope_type
           WHEN 'holding' THEN 'Весь холдинг'
           WHEN 'company' THEN co.name
           WHEN 'agent' THEN a.display_name
         END AS scope_name
       FROM spending_limits sl
       LEFT JOIN companies co ON sl.scope_type = 'company' AND co.id = sl.scope_id
       LEFT JOIN agents a ON sl.scope_type = 'agent' AND a.id = sl.scope_id
       WHERE ($1::uuid[] IS NULL OR sl.scope_type = 'holding' OR (sl.scope_type = 'company' AND sl.scope_id = ANY($1::uuid[])) OR (sl.scope_type = 'agent' AND a.company_id = ANY($1::uuid[])))
       ORDER BY sl.scope_type, sl.period, sl.updated_at DESC`,
      [scope],
    ),
    listProviderLedger(q, 30),
    one<{ cnt: string }>(
      q,
      `SELECT count(DISTINCT al.object_id)::text AS cnt
       FROM audit_log al
       WHERE al.action = 'run.start' AND al.object_type = 'run' AND al.object_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM cost_attributions ca WHERE ca.run_id = al.object_id)
         AND NOT EXISTS (SELECT 1 FROM llm_call_events e WHERE e.run_id = al.object_id)`,
    ),
  ]);

  const spend7dMinor = num(kpiRow?.spend_7d);
  const activeDays7d = Math.max(1, num(kpiRow?.active_days_7d));
  const burnRateDailyMinor = Math.round(spend7dMinor / activeDays7d);
  const projectedDaysRemaining = balance.balanceMinor > 0 && burnRateDailyMinor > 0
    ? Math.round((balance.balanceMinor / burnRateDailyMinor) * 10) / 10
    : null;

  // Evaluate current utilization for each configured spending limit
  const limits = await Promise.all(
    limitsRows.map(async (lim) => {
      const periodStart = lim.period === 'daily'
        ? `date_trunc('day', now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow'`
        : `date_trunc('month', now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow'`;
      const cond = lim.scope_type === 'holding'
        ? 'true'
        : lim.scope_type === 'company'
          ? 'company_id = $1::uuid'
          : 'agent_id = $1::uuid';
      const r = await one<{ spent: string }>(
        q,
        UNIFIED_OPS_CTE + `SELECT coalesce(sum(rub_minor), 0)::text AS spent FROM unified_ops WHERE ${cond} AND created_at >= ${periodStart}`,
        lim.scope_type === 'holding' ? [] : [lim.scope_id],
      );
      const spentMinor = num(r?.spent);
      const softLimitMinor = num(lim.soft_limit_minor);
      const hardLimitMinor = num(lim.hard_limit_minor);
      const denom = hardLimitMinor > 0 ? hardLimitMinor : softLimitMinor;
      const utilizationPct = denom > 0 ? Math.round((spentMinor / denom) * 1000) / 10 : 0;
      const state: 'normal' | 'warning' | 'exceeded' =
        hardLimitMinor > 0 && spentMinor >= hardLimitMinor
          ? 'exceeded'
          : softLimitMinor > 0 && spentMinor >= softLimitMinor
            ? 'warning'
            : 'normal';
      return {
        id: lim.id,
        scopeType: lim.scope_type,
        scopeId: lim.scope_id,
        scopeName: lim.scope_name ?? (lim.scope_type === 'holding' ? 'Весь холдинг' : lim.scope_id ?? '—'),
        period: lim.period,
        softLimitMinor,
        hardLimitMinor,
        spentMinor,
        utilizationPct,
        state,
        enabled: !!lim.enabled,
      };
    }),
  );

  return {
    currency: 'RUB',
    kpi: {
      balanceMinor: balance.balanceMinor,
      totalTopupsMinor: balance.totalTopupsMinor,
      totalReconciliationsMinor: balance.totalReconciliationsMinor,
      totalAdjustmentsMinor: balance.totalAdjustmentsMinor,
      spendTodayMinor: num(kpiRow?.spend_today),
      spend24hMinor: num(kpiRow?.spend_24h),
      spend7dMinor,
      spend30dMinor: num(kpiRow?.spend_30d),
      spendAllTimeMinor: num(kpiRow?.spend_all),
      burnRateDailyMinor,
      projectedDaysRemaining,
      calls24h: num(kpiRow?.calls_24h),
      failedCalls24h: num(kpiRow?.failed_24h),
      callsAllTime: num(kpiRow?.calls_all),
      failedCallsAllTime: num(kpiRow?.failed_all),
      inputTokensAll: num(kpiRow?.in_all),
      cachedTokensAll: num(kpiRow?.cache_all),
      outputTokensAll: num(kpiRow?.out_all),
      reasoningTokensAll: num(kpiRow?.reason_all),
      unattributedRuns: num(unattrRow?.cnt),
    },
    byCompany: byCompanyRows.map((x) => ({
      companyId: x.company_id,
      companyName: x.company_name ?? '—',
      calls: num(x.calls),
      failedCalls: num(x.failed),
      inputTokens: num(x.in_tok),
      cachedTokens: num(x.cache_tok),
      outputTokens: num(x.out_tok),
      reasoningTokens: num(x.reason_tok),
      rubMinor: num(x.rub),
    })),
    byAgent: byAgentRows.map((x) => ({
      agentId: x.agent_id,
      agentName: x.agent_name ?? '—',
      roleKey: x.role_key,
      companyId: x.company_id,
      companyName: x.company_name ?? '—',
      calls: num(x.calls),
      failedCalls: num(x.failed),
      inputTokens: num(x.in_tok),
      cachedTokens: num(x.cache_tok),
      outputTokens: num(x.out_tok),
      reasoningTokens: num(x.reason_tok),
      rubMinor: num(x.rub),
    })),
    byModel: byModelRows.map((x) => ({
      model: x.model,
      calls: num(x.calls),
      failedCalls: num(x.failed),
      inputTokens: num(x.in_tok),
      cachedTokens: num(x.cache_tok),
      outputTokens: num(x.out_tok),
      reasoningTokens: num(x.reason_tok),
      rubMinor: num(x.rub),
    })),
    byTask: byTaskRows.map((x) => ({
      taskId: x.task_id,
      taskTitle: x.task_title ?? '—',
      companyId: x.company_id,
      companyName: x.company_name ?? '—',
      calls: num(x.calls),
      failedCalls: num(x.failed),
      inputTokens: num(x.in_tok),
      outputTokens: num(x.out_tok),
      rubMinor: num(x.rub),
    })),
    series: seriesRows.map((x) => ({
      bucket: x.bucket instanceof Date ? x.bucket.toISOString() : String(x.bucket),
      calls: num(x.calls),
      failedCalls: num(x.failed),
      inputTokens: num(x.in_tok),
      outputTokens: num(x.out_tok),
      rubMinor: num(x.rub),
    })),
    tariffs,
    fx,
    limits,
    providerLedger: providerLedger.map((r) => ({
      id: r.id,
      providerId: r.provider_id,
      entryType: r.entry_type,
      amountMinor: num(r.amount_minor),
      balanceAfterMinor: r.balance_after_minor !== null ? num(r.balance_after_minor) : null,
      note: r.note,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    })),
  };
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/** RFC 4180 CSV with UTF-8 BOM for Excel compatibility. */
export function formatKassaOperationsCsv(items: KassaOperationItem[]): string {
  const header = [
    'timestamp', 'source', 'status', 'http_status', 'duration_ms',
    'company', 'employee', 'role', 'run_id', 'task',
    'model', 'input_tokens', 'cached_tokens', 'output_tokens', 'reasoning_tokens',
    'cost_rub', 'formula', 'error_detail',
  ];
  const lines = [header.join(',')];
  for (const it of items) {
    const snap = it.pricingSnapshot as Partial<PricingSnapshot>;
    lines.push([
      it.createdAt,
      it.source,
      it.status,
      it.httpStatus ?? '',
      it.durationMs ?? '',
      it.companyName ?? '',
      it.agentName ?? '',
      it.roleKey ?? '',
      it.runId ?? '',
      it.taskTitle ?? '',
      it.model,
      it.inputTokens,
      it.cachedTokens,
      it.outputTokens,
      it.reasoningTokens,
      (it.rubMinor / 100).toFixed(2),
      snap?.formula ?? '',
      it.errorDetail ?? '',
    ].map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
