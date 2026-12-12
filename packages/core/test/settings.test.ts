import { describe, expect, it } from 'vitest';
import { SETTINGS, SettingsService, SettingsError, getDefinition, raisesRisk, validateValue, isIanaTimeZone } from '../src/index';

const owner = { kind: 'owner' as const, id: 'owner-1' };
const observer = { kind: 'observer' as const, id: 'obs-1' };
const agent = { kind: 'agent' as const, id: 'ag-1' };
const svc = () => new SettingsService({ ownerId: 'owner-1', clock: () => new Date('2026-12-12T10:00:00+03:00') });

describe('settings registry', () => {
  it('has unique keys, valid defaults and directions for risky params', () => {
    const keys = SETTINGS.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const d of SETTINGS) {
      if (d.default !== null) expect(() => validateValue(d, d.default)).not.toThrow();
      if (d.risky) expect(d.riskDirection).not.toBe('none');
    }
  });

  it('carries the approved defaults (Δ6, Δ7)', () => {
    const s = svc();
    expect(s.get('confirm.two_tap.window')).toBe(60);
    expect(s.get('rule.ttl')).toBe(90 * 86400);
    expect(s.get('rule.remind')).toBe(7 * 86400);
    expect(s.get('ratio.threshold')).toBe(2500);
    expect(s.get('confirm.totp.threshold')).toBe(500_000_00);
    expect(s.get('session.miniapp')).toBe(12 * 3600);
    expect(s.get('autonomy.promote.approvals')).toBe(20);
    expect(s.get('autonomy.demote.rejections')).toBe(3);
    expect(s.get('fx.coef')).toBe('1');
    expect(s.get('digest.times')).toEqual(['09:00', '18:00']);
    expect(s.get('i18n.default')).toBe('ru');
  });

  it('budget.month has no global default and is required by the company wizard (Δ8.6)', () => {
    expect(() => svc().get('budget.month', { companyId: 'a' })).toThrow(SettingsError);
    expect(SettingsService.missingForCompanyCreate({})).toEqual(['budget.month']);
    expect(SettingsService.missingForCompanyCreate({ 'budget.month': 0 })).toEqual(['budget.month']);
    expect(SettingsService.missingForCompanyCreate({ 'budget.month': 300_000_00 })).toEqual([]);
  });
});

describe('settings resolver', () => {
  it('company override beats global; reset returns to global', () => {
    const s = svc();
    expect(s.change(owner, { key: 'ratio.threshold', scope: 'company', companyId: 'luch' }, 2000, 'web').status).toBe('applied');
    expect(s.resolve('ratio.threshold', { companyId: 'luch' })).toEqual({ key: 'ratio.threshold', value: 2000, source: 'company_override' });
    expect(s.resolve('ratio.threshold', { companyId: 'sever' }).source).toBe('default');
    expect(s.change(owner, { key: 'ratio.threshold', scope: 'company', companyId: 'luch' }, undefined, 'web').status).toBe('applied');
    expect(s.get('ratio.threshold', { companyId: 'luch' })).toBe(2500);
  });

  it('only the owner edits; observers and agents are read-only (Δ8.2)', () => {
    const s = svc();
    for (const a of [observer, agent, { kind: 'owner' as const, id: 'someone-else' }]) {
      expect(() => s.change(a, { key: 'burn.warn', scope: 'global' }, 5000, 'web')).toThrow(/cannot change settings/);
    }
    expect(s.get('burn.warn')).toBe(7500);
  });

  it('global-only settings cannot be overridden per company', () => {
    expect(() => svc().change(owner, { key: 'payments.daily', scope: 'company', companyId: 'a' }, 1, 'web')).toThrow(/scope/);
  });

  it('risk-raising change needs an owner card; lowering applies at once (Δ8.4)', () => {
    const s = svc();
    const down = s.change(owner, { key: 'confirm.totp.threshold', scope: 'company', companyId: 'sever' }, 300_000_00, 'web');
    expect(down.status).toBe('applied');
    const up = s.change(owner, { key: 'confirm.totp.threshold', scope: 'global' }, 1_000_000_00, 'telegram_miniapp');
    expect(up.status).toBe('card_required');
    expect(s.get('confirm.totp.threshold')).toBe(500_000_00);
    if (up.status !== 'card_required') throw new Error();
    expect(() => s.applyApproved(up.pending.id, { id: 'D-1', status: 'PENDING', approvedBy: 'owner-1' })).toThrow(/approved owner card/);
    const e = s.applyApproved(up.pending.id, { id: 'D-1', status: 'APPROVED', approvedBy: 'owner-1' });
    expect(e).toMatchObject({ raisesRisk: true, cardId: 'D-1' });
    expect(s.get('confirm.totp.threshold')).toBe(1_000_000_00);
  });

  it('decrease-direction params: lowering required reviews raises risk', () => {
    const d = getDefinition('merge.reviews');
    expect(raisesRisk(d, 2, 1)).toBe(true);
    expect(raisesRisk(d, 2, 3)).toBe(false);
    expect(raisesRisk(getDefinition('settings.editors'), 'owner_only', 'owner_only')).toBe(false);
  });

  it('history is recorded and a risk-raising rollback goes through a card (Δ8.5)', () => {
    const s = svc();
    const r = s.change(owner, { key: 'spend.single', scope: 'company', companyId: 'sever' }, 10_000_00, 'web');
    if (r.status !== 'applied') throw new Error('expected applied');
    expect(r.entry).toMatchObject({ oldValue: undefined, newValue: 10_000_00, raisesRisk: false, actorId: 'owner-1' });
    const rb = s.rollback(owner, r.entry.id, 'web'); // back to inherited 30 000 ₽ → raises risk
    expect(rb.status).toBe('card_required');
    if (rb.status !== 'card_required') throw new Error();
    expect(rb.pending.rollbackOf).toBe(r.entry.id);
    expect(s.get('spend.single', { companyId: 'sever' })).toBe(10_000_00);
    // a non-risky rollback applies directly
    const lowered = s.change(owner, { key: 'burn.warn', scope: 'global' }, 5000, 'web');
    if (lowered.status !== 'applied') throw new Error();
    expect(s.rollback(owner, lowered.entry.id, 'web').status).toBe('applied');
    expect(s.get('burn.warn')).toBe(7500);
    expect(s.store.history().length).toBe(3);
  });

  it('personal settings: quiet hours and language are per person (Δ8.8, Δ10)', () => {
    const s = svc();
    expect(s.change(owner, { key: 'quiet.hours', scope: 'user', personId: 'owner-1' }, null, 'web').status).toBe('applied');
    expect(s.get('quiet.hours', { personId: 'owner-1' })).toBeNull();
    expect(s.get('quiet.hours', { personId: 'obs-1' })).toEqual({ start: '23:00', end: '08:00' });
    expect(s.change(observer, { key: 'i18n.locale', scope: 'user', personId: 'obs-1' }, 'en', 'web').status).toBe('applied');
    expect(() => s.change(owner, { key: 'i18n.locale', scope: 'user', personId: 'obs-1' }, 'ru', 'web')).toThrow(/only by the person/);
  });

  it('validates values', () => {
    const s = svc();
    expect(() => s.change(owner, { key: 'ratio.threshold', scope: 'global' }, 12_000, 'web')).toThrow(/max/);
    expect(() => s.change(owner, { key: 'digest.times', scope: 'global' }, ['25:00'], 'web')).toThrow(/HH:MM/);
    expect(() => s.change(owner, { key: 'repo.hosting.default', scope: 'company', companyId: 'a' }, 'bitbucket', 'web')).toThrow(/one of/);
    expect(s.change(owner, { key: 'repo.hosting.default', scope: 'company', companyId: 'a' }, 'gitlab', 'web').status).toBe('applied');
  });
});

describe('time zone settings (Δ10.8)', () => {
  it('portal default and personal time zone accept only IANA names', () => {
    const portal = getDefinition('i18n.timezone');
    expect(portal).toMatchObject({ type: 'timezone', scope: 'global', default: 'Europe/Moscow' });
    expect(getDefinition('i18n.user_timezone')).toMatchObject({ type: 'timezone', scope: 'user', nullable: true });
    for (const ok of ['Europe/Moscow', 'UTC', 'Asia/Vladivostok', 'America/Argentina/Buenos_Aires']) expect(() => validateValue(portal, ok)).not.toThrow();
    for (const bad of ['Mars/Olympus', '+03:00', 'MSK', '', 3 as unknown as string]) expect(() => validateValue(portal, bad)).toThrow();
    expect(() => validateValue(getDefinition('i18n.user_timezone'), null)).not.toThrow(); // null = portal default
    expect(isIanaTimeZone('Europe/Moscow')).toBe(true);
  });
});
