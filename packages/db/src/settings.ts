/**
 * Settings in PostgreSQL (Δ8): effective value = personal → company override → global → registry default.
 * Only the owner edits global/company; a person edits only their own personal settings.
 * Risk-raising changes are *planned* here and applied only with an approved owner card.
 */
import {
  getDefinition, raisesRisk, SETTINGS, SettingsError, validateValue,
  type Actor, type DecisionChannel, type SettingScope, type SettingValue,
} from '@uprava/core';
import { json, one, type Queryable } from './client';
import { DomainError } from './errors';

export interface Ctx { companyId?: string | null; personId?: string | null }
export interface Effective { key: string; value: SettingValue; source: 'user' | 'company_override' | 'global' | 'default'; risky: boolean; scope: SettingScope; section: string }
export interface Target { key: string; scope: SettingScope; companyId?: string | null; personId?: string | null }

export interface ChangePlan {
  target: Target;
  /** undefined = reset this level */
  newValue: SettingValue | undefined;
  from: SettingValue;
  to: SettingValue;
  raisesRisk: boolean;
  rollbackOf?: number;
}

export interface HistoryRow {
  id: number; key: string; scope: SettingScope; company_id: string | null; person_id: string | null;
  old_value: SettingValue; new_value: SettingValue; raises_risk: boolean; card_id: string | null;
  rollback_of: number | null; actor_id: string; via: DecisionChannel; changed_at: Date;
}

const asErr = (e: unknown): never => {
  if (e instanceof SettingsError) {
    const status = e.code === 'forbidden' ? 403 : e.code === 'unknown_key' || e.code === 'not_found' ? 404 : 422;
    throw new DomainError(`settings.${e.code}`, status, { message: e.message });
  }
  throw e;
};

export async function levelValue(q: Queryable, t: Target): Promise<SettingValue | undefined> {
  if (t.scope === 'global') {
    const r = await one<{ value: SettingValue }>(q, 'SELECT value FROM system_settings WHERE key = $1 AND value IS NOT NULL', [t.key]);
    return r ? r.value : undefined;
  }
  if (t.scope === 'company') {
    const r = await one<{ value: SettingValue }>(q, 'SELECT value FROM company_setting_overrides WHERE company_id = $1 AND key = $2', [t.companyId, t.key]);
    return r ? r.value : undefined;
  }
  const r = await one<{ value: SettingValue }>(q, 'SELECT value FROM user_setting_values WHERE person_id = $1 AND key = $2', [t.personId, t.key]);
  return r ? r.value : undefined;
}

export async function resolveSetting<T extends SettingValue = SettingValue>(q: Queryable, key: string, ctx: Ctx = {}): Promise<Effective & { value: T }> {
  let d;
  try { d = getDefinition(key); } catch (e) { return asErr(e); }
  const base = { key, risky: d.risky, scope: d.scope, section: d.section };
  if (d.scope === 'user' && ctx.personId) {
    const v = await levelValue(q, { key, scope: 'user', personId: ctx.personId });
    if (v !== undefined) return { ...base, value: v as T, source: 'user' };
  }
  if (d.scope === 'company' && ctx.companyId) {
    const v = await levelValue(q, { key, scope: 'company', companyId: ctx.companyId });
    if (v !== undefined) return { ...base, value: v as T, source: 'company_override' };
  }
  const g = await levelValue(q, { key, scope: 'global' });
  if (g !== undefined) return { ...base, value: g as T, source: 'global' };
  if (d.default === null && !d.nullable) throw new DomainError('settings.missing_value', 422, { key });
  return { ...base, value: d.default as T, source: 'default' };
}

export async function getSetting<T extends SettingValue = SettingValue>(q: Queryable, key: string, ctx: Ctx = {}): Promise<T> {
  return (await resolveSetting<T>(q, key, ctx)).value;
}

export async function resolveAll(q: Queryable, ctx: Ctx = {}): Promise<Array<Effective | (Omit<Effective, 'value' | 'source'> & { value: null; source: 'unset' })>> {
  const out = [];
  for (const d of SETTINGS) {
    try { out.push(await resolveSetting(q, d.key, ctx)); } catch (e) {
      if (e instanceof DomainError && e.code === 'settings.missing_value') out.push({ key: d.key, value: null, source: 'unset' as const, risky: d.risky, scope: d.scope, section: d.section });
      else throw e;
    }
  }
  return out;
}

export async function listOverrides(q: Queryable, companyId?: string) {
  return q.query<{ company_id: string; key: string; value: SettingValue; updated_at: Date }>(
    'SELECT company_id, key, value, updated_at FROM company_setting_overrides WHERE ($1::uuid IS NULL OR company_id = $1) ORDER BY key', [companyId ?? null]);
}

/** Authorisation + validation + risk evaluation. Does not write. */
export async function planChange(q: Queryable, actor: Actor, ownerId: string, t: Target, newValue: SettingValue | undefined, rollbackOf?: number): Promise<ChangePlan> {
  let d;
  try { d = getDefinition(t.key); } catch (e) { return asErr(e); }
  if (t.scope !== d.scope && !(t.scope === 'global' && d.scope !== 'user')) {
    throw new DomainError('settings.scope', 422, { key: t.key, scope: t.scope, allowed: d.scope });
  }
  if (t.scope === 'company' && !t.companyId) throw new DomainError('settings.scope', 422, { key: t.key, need: 'companyId' });
  if (t.scope === 'user') {
    if (!t.personId || actor.id !== t.personId || (actor.kind !== 'owner' && actor.kind !== 'observer')) {
      throw new DomainError('settings.forbidden', 403, { key: t.key });
    }
  } else if (actor.kind !== 'owner' || actor.id !== ownerId) {
    throw new DomainError('settings.forbidden', 403, { key: t.key, actor: actor.kind });
  }
  if (newValue !== undefined) { try { validateValue(d, newValue); } catch (e) { return asErr(e); } }
  if (newValue === undefined && t.scope === 'global' && d.default === null && !d.nullable) {
    throw new DomainError('settings.validation', 422, { key: t.key, message: 'no default to reset to' });
  }
  const ctx = { companyId: t.companyId, personId: t.personId };
  let from: SettingValue;
  try { from = (await resolveSetting(q, t.key, ctx)).value; } catch { from = null; }
  let to: SettingValue;
  if (newValue !== undefined) to = newValue;
  else if (t.scope === 'global') to = d.default;
  else { const g = await levelValue(q, { key: t.key, scope: 'global' }); to = g !== undefined ? g : d.default; }
  return { target: t, newValue, from, to, raisesRisk: raisesRisk(d, from, to), rollbackOf };
}

/** Writes the value and the history row. A risk-raising plan requires `cardId` (also enforced by a DB CHECK). */
export async function applyChange(q: Queryable, plan: ChangePlan, actorId: string, via: DecisionChannel, cardId?: string): Promise<HistoryRow> {
  if (plan.raisesRisk && !cardId) throw new DomainError('settings.card_required', 409, { key: plan.target.key });
  const t = plan.target;
  const old = await levelValue(q, t);
  const v = plan.newValue;
  if (t.scope === 'global') {
    await q.query('UPDATE system_settings SET value = $2::jsonb, updated_by = $3, updated_at = now(), version = version + 1 WHERE key = $1',
      [t.key, v === undefined ? null : json(v), actorId]);
  } else if (t.scope === 'company') {
    if (v === undefined) await q.query('DELETE FROM company_setting_overrides WHERE company_id = $1 AND key = $2', [t.companyId, t.key]);
    else await q.query(`INSERT INTO company_setting_overrides(company_id, key, value, updated_by) VALUES ($1,$2,$3::jsonb,$4)
      ON CONFLICT (company_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [t.companyId, t.key, json(v), actorId]);
  } else {
    if (v === undefined) await q.query('DELETE FROM user_setting_values WHERE person_id = $1 AND key = $2', [t.personId, t.key]);
    else await q.query(`INSERT INTO user_setting_values(person_id, key, value) VALUES ($1,$2,$3::jsonb)
      ON CONFLICT (person_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [t.personId, t.key, json(v)]);
  }
  return (await one<HistoryRow>(q, `
    INSERT INTO setting_change_history(key, scope, company_id, person_id, old_value, new_value, raises_risk, card_id, rollback_of, actor_id, via)
    VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11) RETURNING *`,
  [t.key, t.scope, t.companyId ?? null, t.personId ?? null, old === undefined ? null : json(old), v === undefined ? null : json(v),
    plan.raisesRisk, cardId ?? null, plan.rollbackOf ?? null, actorId, via]))!;
}

export async function settingHistory(q: Queryable, f: { key?: string; companyId?: string; limit?: number } = {}): Promise<HistoryRow[]> {
  return q.query<HistoryRow>(`SELECT * FROM setting_change_history WHERE ($1::text IS NULL OR key = $1) AND ($2::uuid IS NULL OR company_id = $2)
    ORDER BY id DESC LIMIT $3`, [f.key ?? null, f.companyId ?? null, f.limit ?? 200]);
}

/** Rollback plan: restore the old value at the same level (a NULL old value means "no value at this level"). */
export async function planRollback(q: Queryable, actor: Actor, ownerId: string, historyId: number): Promise<ChangePlan> {
  const h = await one<HistoryRow>(q, 'SELECT * FROM setting_change_history WHERE id = $1', [historyId]);
  if (!h) throw new DomainError('settings.not_found', 404, { historyId });
  const old = h.old_value === null ? undefined : h.old_value;
  return planChange(q, actor, ownerId, { key: h.key, scope: h.scope, companyId: h.company_id, personId: h.person_id }, old, h.id);
}
