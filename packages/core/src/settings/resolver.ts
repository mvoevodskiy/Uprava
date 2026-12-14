import type { Actor, DecisionChannel } from '../domain';
import {
  getDefinition, SETTINGS, SettingsError,
  type SettingDefinition, type SettingScope, type SettingValue, type TimeRange,
} from './registry';
import { SECRET_REF_RE } from '../providers';

export type ResolvedSource = 'user' | 'company_override' | 'global' | 'default';
export interface Resolved<T extends SettingValue = SettingValue> { key: string; value: T; source: ResolvedSource }

export interface ChangeTarget { key: string; scope: SettingScope; companyId?: string; personId?: string }

export interface HistoryEntry extends ChangeTarget {
  id: number;
  oldValue: SettingValue | undefined; // undefined = no explicit value at that level
  newValue: SettingValue | undefined;
  raisesRisk: boolean;
  cardId?: string;
  rollbackOf?: number;
  actorId: string;
  via: DecisionChannel;
  at: string;
}

export interface PendingChange extends ChangeTarget {
  id: string;
  newValue: SettingValue | undefined;
  fromEffective: SettingValue;
  toEffective: SettingValue;
  rollbackOf?: number;
  requestedBy: string;
  via: DecisionChannel;
}

export type ChangeResult =
  | { status: 'applied'; entry: HistoryEntry }
  | { status: 'card_required'; pending: PendingChange };

/** Persistence port; in-memory implementation below, Postgres later. */
export interface SettingsStore {
  getGlobal(key: string): SettingValue | undefined;
  setGlobal(key: string, v: SettingValue | undefined): void;
  getCompany(companyId: string, key: string): SettingValue | undefined;
  setCompany(companyId: string, key: string, v: SettingValue | undefined): void;
  getUser(personId: string, key: string): SettingValue | undefined;
  setUser(personId: string, key: string, v: SettingValue | undefined): void;
  appendHistory(e: Omit<HistoryEntry, 'id'>): HistoryEntry;
  history(): readonly HistoryEntry[];
}

export class InMemorySettingsStore implements SettingsStore {
  private g = new Map<string, SettingValue>();
  private c = new Map<string, SettingValue>();
  private u = new Map<string, SettingValue>();
  private h: HistoryEntry[] = [];
  private static put(m: Map<string, SettingValue>, k: string, v: SettingValue | undefined) { v === undefined ? m.delete(k) : m.set(k, v); }
  getGlobal(key: string) { return this.g.get(key); }
  setGlobal(key: string, v: SettingValue | undefined) { InMemorySettingsStore.put(this.g, key, v); }
  getCompany(co: string, key: string) { return this.c.get(`${co}\u0000${key}`); }
  setCompany(co: string, key: string, v: SettingValue | undefined) { InMemorySettingsStore.put(this.c, `${co}\u0000${key}`, v); }
  getUser(p: string, key: string) { return this.u.get(`${p}\u0000${key}`); }
  setUser(p: string, key: string, v: SettingValue | undefined) { InMemorySettingsStore.put(this.u, `${p}\u0000${key}`, v); }
  appendHistory(e: Omit<HistoryEntry, 'id'>) { const entry = Object.freeze({ ...e, id: this.h.length + 1 }); this.h.push(entry); return entry; }
  history() { return this.h; }
}

function isHttpsUrlNoCreds(v: string): boolean {
  try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash; } catch { return false; }
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const LOCALE = /^[a-z]{2,3}(-[A-Z]{2})?$/;

export function validateValue(d: SettingDefinition, v: SettingValue): void {
  const bad = (why: string) => { throw new SettingsError('validation', `${d.key}: ${why}`); };
  if (v === null) { if (!d.nullable) bad('value required'); return; }
  switch (d.type) {
    case 'int': case 'money_minor': case 'bps': case 'duration_s':
      if (typeof v !== 'number' || !Number.isSafeInteger(v)) bad('integer expected');
      if (d.min !== undefined && (v as number) < d.min) bad(`below min ${d.min}`);
      if (d.max !== undefined && (v as number) > d.max) bad(`above max ${d.max}`);
      if (d.type === 'bps' && ((v as number) < 0 || (v as number) > 10_000)) bad('bps out of 0..10000');
      return;
    case 'decimal':
      if (typeof v !== 'string' || !/^\d+(\.\d{1,6})?$/.test(v) || Number(v) <= 0) bad('positive decimal string expected');
      return;
    case 'bool': if (typeof v !== 'boolean') bad('boolean expected'); return;
    case 'enum': if (typeof v !== 'string' || !d.enumValues?.includes(v)) bad(`one of ${d.enumValues?.join(', ')}`); return;
    case 'string':
      if (typeof v !== 'string') bad('string expected');
      if (d.format === 'secret_ref' && !SECRET_REF_RE.test(v as string)) bad('secret reference expected (vault://…, env:…), never the secret itself');
      if (d.format === 'https_url' && !isHttpsUrlNoCreds(v as string)) bad('https URL without credentials or query expected');
      return;
    case 'locale': if (typeof v !== 'string' || !LOCALE.test(v)) bad('locale expected'); return;
    case 'locale_list':
      if (!Array.isArray(v) || v.length === 0 || !v.every((x) => LOCALE.test(x))) bad('non-empty locale list expected');
      return;
    case 'timezone':
      if (typeof v !== 'string' || !isIanaTimeZone(v)) bad('IANA time zone expected');
      return;
    case 'time_list':
      if (!Array.isArray(v) || v.length === 0 || !v.every((x) => TIME.test(x))) bad('HH:MM list expected');
      return;
    case 'time_range': {
      const r = v as TimeRange;
      if (typeof r !== 'object' || Array.isArray(r) || !TIME.test(r.start) || !TIME.test(r.end)) bad('{start,end} HH:MM expected');
      return;
    }
  }
}

const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Does moving from `from` to `to` raise risk for this definition? */
export function raisesRisk(d: SettingDefinition, from: SettingValue, to: SettingValue): boolean {
  if (!d.risky || eq(from, to)) return false;
  switch (d.riskDirection) {
    case 'none': return false;
    case 'change': return true;
    case 'increase': case 'decrease': {
      const f = typeof from === 'number' ? from : from === null ? 0 : Number(from);
      const t = typeof to === 'number' ? to : to === null ? 0 : Number(to);
      if (Number.isNaN(f) || Number.isNaN(t)) return true; // fail closed
      return d.riskDirection === 'increase' ? t > f : t < f;
    }
  }
}

export interface SettingsServiceOptions {
  store?: SettingsStore;
  clock?: () => Date;
  /** Person id of the holding owner — the only editor of global/company settings (Δ8.2). */
  ownerId: string;
}

let pendingSeq = 0;

export class SettingsService {
  readonly store: SettingsStore;
  private readonly clock: () => Date;
  private readonly ownerId: string;
  private readonly pending = new Map<string, PendingChange>();

  constructor(opts: SettingsServiceOptions) {
    this.store = opts.store ?? new InMemorySettingsStore();
    this.clock = opts.clock ?? (() => new Date());
    this.ownerId = opts.ownerId;
  }

  /** user value → company override → global value → registry default. */
  resolve<T extends SettingValue = SettingValue>(key: string, ctx: { companyId?: string; personId?: string } = {}): Resolved<T> {
    const d = getDefinition(key);
    if (d.scope === 'user' && ctx.personId) {
      const v = this.store.getUser(ctx.personId, key);
      if (v !== undefined) return { key, value: v as T, source: 'user' };
    }
    if (d.scope === 'company' && ctx.companyId) {
      const v = this.store.getCompany(ctx.companyId, key);
      if (v !== undefined) return { key, value: v as T, source: 'company_override' };
    }
    const g = this.store.getGlobal(key);
    if (g !== undefined) return { key, value: g as T, source: 'global' };
    if (d.default === null && !d.nullable) throw new SettingsError('missing_value', `${key} has no default and is not set`);
    return { key, value: d.default as T, source: 'default' };
  }

  /** Effective value; throws for required-without-default. */
  get<T extends SettingValue = SettingValue>(key: string, ctx: { companyId?: string; personId?: string } = {}): T {
    return this.resolve<T>(key, ctx).value;
  }

  private effectiveAfter(t: ChangeTarget, newValue: SettingValue | undefined): SettingValue {
    const d = getDefinition(t.key);
    if (newValue !== undefined) return newValue;
    // reset at this level → what the level above gives
    if (t.scope === 'user' || t.scope === 'company') {
      const g = this.store.getGlobal(t.key);
      return g !== undefined ? g : d.default;
    }
    return d.default;
  }

  private effectiveNow(t: ChangeTarget): SettingValue {
    try {
      return this.resolve(t.key, { companyId: t.companyId, personId: t.personId }).value;
    } catch (e) {
      if (e instanceof SettingsError && e.code === 'missing_value') return null;
      throw e;
    }
  }

  private authorize(actor: Actor, t: ChangeTarget): void {
    const d = getDefinition(t.key);
    if (t.scope !== d.scope && !(t.scope === 'global' && d.scope !== 'user')) {
      throw new SettingsError('scope', `${t.key} cannot be set at scope ${t.scope} (registry scope ${d.scope})`);
    }
    if (t.scope === 'company' && !t.companyId) throw new SettingsError('scope', 'companyId required');
    if (t.scope === 'user') {
      if (!t.personId) throw new SettingsError('scope', 'personId required');
      if (actor.kind === 'agent' || actor.kind === 'system' || actor.id !== t.personId) {
        throw new SettingsError('forbidden', 'personal settings are changed only by the person');
      }
      return;
    }
    // Δ8.2: only the owner edits global/company settings; observers are read-only; agents never.
    if (actor.kind !== 'owner' || actor.id !== this.ownerId) {
      throw new SettingsError('forbidden', `${actor.kind} cannot change settings`);
    }
  }

  private write(t: ChangeTarget, v: SettingValue | undefined) {
    if (t.scope === 'global') this.store.setGlobal(t.key, v);
    else if (t.scope === 'company') this.store.setCompany(t.companyId!, t.key, v);
    else this.store.setUser(t.personId!, t.key, v);
  }

  private read(t: ChangeTarget): SettingValue | undefined {
    if (t.scope === 'global') return this.store.getGlobal(t.key);
    if (t.scope === 'company') return this.store.getCompany(t.companyId!, t.key);
    return this.store.getUser(t.personId!, t.key);
  }

  /**
   * Propose a change. `newValue === undefined` resets this level (company override → global).
   * Risk-raising changes return `card_required` and take effect only via `applyApproved`.
   */
  change(actor: Actor, t: ChangeTarget, newValue: SettingValue | undefined, via: DecisionChannel, rollbackOf?: number): ChangeResult {
    const d = getDefinition(t.key);
    this.authorize(actor, t);
    if (newValue !== undefined) validateValue(d, newValue);
    if (newValue === undefined && t.scope === 'global' && d.default === null && !d.nullable) {
      throw new SettingsError('validation', `${t.key} cannot be reset: no default`);
    }
    const fromEffective = this.effectiveNow(t);
    const toEffective = this.effectiveAfter(t, newValue);
    if (raisesRisk(d, fromEffective, toEffective)) {
      const pending: PendingChange = {
        ...t, id: `chg_${++pendingSeq}`, newValue, fromEffective, toEffective, rollbackOf, requestedBy: actor.id, via,
      };
      this.pending.set(pending.id, pending);
      return { status: 'card_required', pending };
    }
    return { status: 'applied', entry: this.commit(t, newValue, false, actor.id, via, undefined, rollbackOf) };
  }

  /** Called when the owner card for a pending risk-raising change is approved. */
  applyApproved(pendingId: string, card: { id: string; status: string; approvedBy: string }): HistoryEntry {
    const p = this.pending.get(pendingId);
    if (!p) throw new SettingsError('not_found', `no pending change ${pendingId}`);
    if (card.status !== 'APPROVED' || card.approvedBy !== this.ownerId) {
      throw new SettingsError('card_mismatch', 'change needs an approved owner card');
    }
    this.pending.delete(pendingId);
    return this.commit(p, p.newValue, true, card.approvedBy, p.via, card.id, p.rollbackOf);
  }

  /** Rollback = a new change to the old value; risk-raising rollback goes through a card (Δ8.5). */
  rollback(actor: Actor, historyId: number, via: DecisionChannel): ChangeResult {
    const e = this.store.history().find((x) => x.id === historyId);
    if (!e) throw new SettingsError('not_found', `no history entry ${historyId}`);
    return this.change(actor, { key: e.key, scope: e.scope, companyId: e.companyId, personId: e.personId }, e.oldValue, via, e.id);
  }

  pendingChanges(): PendingChange[] { return [...this.pending.values()]; }

  /** Validates the new-company wizard input: required company settings without default (Δ8.6). */
  static missingForCompanyCreate(values: Record<string, SettingValue | undefined>): string[] {
    return SETTINGS.filter((d) => d.requiredOnCompanyCreate)
      .filter((d) => {
        const v = values[d.key];
        if (v === undefined || v === null) return true;
        try { validateValue(d, v); return false; } catch { return true; }
      })
      .map((d) => d.key);
  }

  private commit(t: ChangeTarget, v: SettingValue | undefined, raised: boolean, actorId: string, via: DecisionChannel, cardId?: string, rollbackOf?: number) {
    const oldValue = this.read(t);
    this.write(t, v);
    return this.store.appendHistory({
      key: t.key, scope: t.scope, companyId: t.companyId, personId: t.personId,
      oldValue, newValue: v, raisesRisk: raised, cardId, rollbackOf, actorId, via, at: this.clock().toISOString(),
    });
  }
}

/** A zone name accepted by Intl (e.g. Europe/Moscow, UTC); offsets like +03:00 are not names and are rejected. */
export function isIanaTimeZone(v: unknown): boolean {
  if (typeof v !== 'string' || !v || /^[+-]/.test(v)) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: v }); return true; } catch { return false; }
}
