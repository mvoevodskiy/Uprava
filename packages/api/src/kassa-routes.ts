import type { Hono } from 'hono';
import * as D from '@uprava/db';
import { DomainError } from '@uprava/db';
import type { Actor, Deps, Env } from './context';
import type { Context } from 'hono';

const body = async (c: Context<Env>): Promise<Record<string, unknown>> => {
  const b = await c.req.json().catch(() => null);
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new DomainError('validation', 422, { message: 'JSON object expected' });
  return b as Record<string, unknown>;
};
const optStr = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

const roleOf = (a: Actor) => a.role ?? (a.kind === 'owner' ? 'owner' : 'auditor');
const seesAll = (a: Actor) => a.kind === 'owner' || a.readable === null || a.readable === undefined;

function requireKassaRead(a: Actor) {
  if (a.kind === 'agent' || !['owner', 'accountant', 'director', 'auditor'].includes(roleOf(a))) {
    throw new DomainError('auth.role_forbidden', 403);
  }
}

function requireKassaWrite(a: Actor) {
  if (a.kind === 'agent' || !['owner', 'accountant'].includes(roleOf(a))) {
    throw new DomainError('auth.role_forbidden', 403);
  }
}

function requireOwnerOnly(a: Actor) {
  if (a.kind === 'agent' || roleOf(a) !== 'owner') {
    throw new DomainError('auth.role_forbidden', 403);
  }
}

function parseDateParam(v: string | undefined, field: string): Date | null {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new DomainError('validation', 422, { field });
  return d;
}

function resolveCompanyScope(a: Actor, companyIdParam: string | undefined): string[] | null {
  let scope = seesAll(a) ? null : (a.readable ?? []);
  if (companyIdParam) {
    if (!D.isUuid(companyIdParam)) throw new DomainError('validation', 422, { field: 'companyId' });
    if (scope && !scope.includes(companyIdParam)) throw new DomainError('auth.company_scope_forbidden', 403, { companyId: companyIdParam });
    scope = [companyIdParam];
  }
  return scope;
}

export function registerKassaRoutes(app: Hono<Env>, deps: Deps, _now: () => Date) {
  const { db } = deps;

  app.get('/api/v1/kassa/overview', async (c) => {
    const a = c.get('actor');
    requireKassaRead(a);
    const scope = resolveCompanyScope(a, c.req.query('companyId'));
    const from = parseDateParam(c.req.query('from'), 'from');
    const to = parseDateParam(c.req.query('to'), 'to');
    const gran = c.req.query('granularity') === 'day' ? 'day' : 'hour';
    const data = await D.getKassaOverview(db, { companyIds: scope, from, to, granularity: gran });
    return c.json(data);
  });

  app.get('/api/v1/kassa/operations', async (c) => {
    const a = c.get('actor');
    requireKassaRead(a);
    const scope = resolveCompanyScope(a, c.req.query('companyId'));
    const agentId = c.req.query('agentId');
    if (agentId && !D.isUuid(agentId)) throw new DomainError('validation', 422, { field: 'agentId' });
    const model = c.req.query('model') || null;
    const statusRaw = c.req.query('status') || null;
    if (statusRaw && !['success', 'retry', 'failed', 'partial'].includes(statusRaw)) {
      throw new DomainError('validation', 422, { field: 'status' });
    }
    const from = parseDateParam(c.req.query('from'), 'from');
    const to = parseDateParam(c.req.query('to'), 'to');
    const limit = Math.min(Math.max(1, Number(c.req.query('limit') ?? 100) || 100), 500);
    const offset = Math.max(0, Number(c.req.query('offset') ?? 0) || 0);
    const res = await D.listKassaOperations(db, {
      companyIds: scope,
      agentId: agentId ?? null,
      model,
      status: (statusRaw as D.LlmCallStatus | null) ?? null,
      from,
      to,
      limit,
      offset,
    });
    return c.json(res);
  });

  app.get('/api/v1/kassa/operations.csv', async (c) => {
    const a = c.get('actor');
    requireKassaRead(a);
    const scope = resolveCompanyScope(a, c.req.query('companyId'));
    const agentId = c.req.query('agentId');
    if (agentId && !D.isUuid(agentId)) throw new DomainError('validation', 422, { field: 'agentId' });
    const model = c.req.query('model') || null;
    const statusRaw = c.req.query('status') || null;
    if (statusRaw && !['success', 'retry', 'failed', 'partial'].includes(statusRaw)) {
      throw new DomainError('validation', 422, { field: 'status' });
    }
    const from = parseDateParam(c.req.query('from'), 'from');
    const to = parseDateParam(c.req.query('to'), 'to');
    const res = await D.listKassaOperations(db, {
      companyIds: scope,
      agentId: agentId ?? null,
      model,
      status: (statusRaw as D.LlmCallStatus | null) ?? null,
      from,
      to,
      limit: 1000,
      offset: 0,
    });
    const csv = D.formatKassaOperationsCsv(res.items);
    return new Response(csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="kassa-operations.csv"',
      },
    });
  });

  app.post('/api/v1/kassa/ledger', async (c) => {
    const a = c.get('actor');
    requireKassaWrite(a);
    const b = await body(c);
    const entryType = optStr(b.entryType);
    if (entryType !== 'topup' && entryType !== 'reconciliation' && entryType !== 'adjustment') {
      throw new DomainError('validation', 422, { field: 'entryType' });
    }
    const providerId = optStr(b.providerId) ?? null;
    if (providerId && !D.isUuid(providerId)) throw new DomainError('validation', 422, { field: 'providerId' });
    const out = await D.addProviderLedgerEntry(db, {
      entryType,
      amountMinor: b.amountMinor !== undefined ? Number(b.amountMinor) : undefined,
      actualBalanceMinor: b.actualBalanceMinor !== undefined ? Number(b.actualBalanceMinor) : undefined,
      providerId,
      note: optStr(b.note) ?? '',
      createdBy: D.isUuid(a.id) ? a.id : null,
    });
    await D.appendAudit(db, {
      actorKind: a.kind,
      actorId: a.id,
      action: 'kassa.ledger.' + entryType,
      objectType: 'llm_provider_ledger',
      objectId: out.entry.id,
      channel: a.channel,
      payload: { entryType, amountMinor: Number(out.entry.amount_minor), balanceMinor: out.balanceMinor, note: out.entry.note },
    });
    return c.json({
      entry: {
        id: out.entry.id,
        entryType: out.entry.entry_type,
        amountMinor: Number(out.entry.amount_minor),
        balanceAfterMinor: out.entry.balance_after_minor !== null ? Number(out.entry.balance_after_minor) : null,
        note: out.entry.note,
        createdAt: out.entry.created_at instanceof Date ? out.entry.created_at.toISOString() : String(out.entry.created_at),
      },
      balanceMinor: out.balanceMinor,
    }, 201);
  });

  app.get('/api/v1/kassa/tariffs', async (c) => {
    const a = c.get('actor');
    requireKassaRead(a);
    const [tariffs, fx] = await Promise.all([D.listModelTariffs(db), D.getEffectiveFxRate(db)]);
    return c.json({ tariffs, fx });
  });

  app.put('/api/v1/kassa/tariffs', async (c) => {
    const a = c.get('actor');
    requireOwnerOnly(a);
    const b = await body(c);
    let updatedFx = false;
    if (b.usdToRub !== undefined && b.usdToRub !== null && b.usdToRub !== '') {
      const rate = Number(String(b.usdToRub).replace(',', '.'));
      if (!Number.isFinite(rate) || rate <= 0) throw new DomainError('validation', 422, { field: 'usdToRub' });
      await db.query(
        `INSERT INTO system_settings(key, section, value_type, scope, risky, risk_direction, value, default_value, updated_by, updated_at) VALUES ('llm.usd_to_rub', 'currency', 'decimal', 'global', false, 'none', $1::jsonb, '"92"'::jsonb, $2, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [JSON.stringify(String(rate)), D.isUuid(a.id) ? a.id : null],
      );
      updatedFx = true;
    }
    if (b.fxCoef !== undefined && b.fxCoef !== null && b.fxCoef !== '') {
      const coef = Number(String(b.fxCoef).replace(',', '.'));
      if (!Number.isFinite(coef) || coef <= 0) throw new DomainError('validation', 422, { field: 'fxCoef' });
      await db.query(
        `INSERT INTO system_settings(key, section, value_type, scope, risky, risk_direction, value, default_value, updated_by, updated_at) VALUES ('fx.coef', 'currency', 'decimal', 'global', true, 'change', $1::jsonb, '"1"'::jsonb, $2, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [JSON.stringify(String(coef)), D.isUuid(a.id) ? a.id : null],
      );
      updatedFx = true;
    }
    let tariff: D.ModelTariffView | null = null;
    if (optStr(b.modelPattern)) {
      const currency = b.currency === 'USD' ? 'USD' : 'RUB';
      tariff = await D.upsertModelTariff(db, {
        modelPattern: optStr(b.modelPattern)!,
        displayName: optStr(b.displayName) ?? undefined,
        currency,
        inputPer1M: Number(b.inputPer1M ?? 0),
        cachedInputPer1M: b.cachedInputPer1M !== undefined ? Number(b.cachedInputPer1M) : undefined,
        outputPer1M: Number(b.outputPer1M ?? 0),
        reasoningPer1M: b.reasoningPer1M !== undefined ? Number(b.reasoningPer1M) : undefined,
        isDefault: typeof b.isDefault === 'boolean' ? b.isDefault : undefined,
        notes: optStr(b.notes) ?? '',
        updatedBy: D.isUuid(a.id) ? a.id : null,
      });
    }
    if (!tariff && !updatedFx) throw new DomainError('validation', 422, { field: 'modelPattern' });
    await D.appendAudit(db, {
      actorKind: a.kind,
      actorId: a.id,
      action: 'kassa.tariff.upsert',
      objectType: 'llm_model_tariff',
      objectId: tariff?.id ?? null,
      channel: a.channel,
      payload: { modelPattern: tariff?.modelPattern ?? null, updatedFx },
    });
    const [tariffs, fx] = await Promise.all([D.listModelTariffs(db), D.getEffectiveFxRate(db)]);
    return c.json({ tariff, tariffs, fx });
  });

  app.get('/api/v1/kassa/limits', async (c) => {
    const a = c.get('actor');
    requireKassaRead(a);
    const scope = resolveCompanyScope(a, c.req.query('companyId'));
    const ov = await D.getKassaOverview(db, { companyIds: scope });
    return c.json({ items: ov.limits });
  });

  app.put('/api/v1/kassa/limits', async (c) => {
    const a = c.get('actor');
    requireKassaWrite(a);
    const b = await body(c);
    const scopeType = optStr(b.scopeType) as 'holding' | 'company' | 'agent' | undefined;
    const period = optStr(b.period) as 'daily' | 'monthly' | undefined;
    if (!scopeType || !['holding', 'company', 'agent'].includes(scopeType)) throw new DomainError('validation', 422, { field: 'scopeType' });
    if (!period || (period !== 'daily' && period !== 'monthly')) throw new DomainError('validation', 422, { field: 'period' });
    const scopeId = optStr(b.scopeId) ?? null;
    if (scopeType !== 'holding' && (!scopeId || !D.isUuid(scopeId))) throw new DomainError('validation', 422, { field: 'scopeId' });
    const row = await D.upsertSpendingLimit(db, {
      scopeType,
      scopeId,
      period,
      softLimitMinor: Number(b.softLimitMinor ?? 0),
      hardLimitMinor: Number(b.hardLimitMinor ?? 0),
      enabled: b.enabled !== false,
      updatedBy: D.isUuid(a.id) ? a.id : null,
    });
    await D.appendAudit(db, {
      actorKind: a.kind,
      actorId: a.id,
      action: 'kassa.limit.upsert',
      objectType: 'spending_limit',
      objectId: row.id,
      channel: a.channel,
      payload: { scopeType, scopeId, period, softLimitMinor: Number(row.soft_limit_minor), hardLimitMinor: Number(row.hard_limit_minor) },
    });
    return c.json({
      limit: {
        id: row.id,
        scopeType: row.scope_type,
        scopeId: row.scope_id,
        period: row.period,
        softLimitMinor: Number(row.soft_limit_minor),
        hardLimitMinor: Number(row.hard_limit_minor),
        enabled: !!row.enabled,
      },
    });
  });

  app.delete('/api/v1/kassa/limits/:id', async (c) => {
    const a = c.get('actor');
    requireKassaWrite(a);
    const id = c.req.param('id');
    if (!D.isUuid(id)) throw new DomainError('validation', 422, { field: 'id' });
    const deleted = await D.deleteSpendingLimit(db, id);
    if (!deleted) throw new DomainError('not_found', 404, { id });
    await D.appendAudit(db, {
      actorKind: a.kind,
      actorId: a.id,
      action: 'kassa.limit.delete',
      objectType: 'spending_limit',
      objectId: id,
      channel: a.channel,
    });
    return c.json({ deleted: true, id });
  });
}
