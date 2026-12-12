import { beforeAll, describe, expect, it } from 'vitest';
import { makeHarness, type Harness } from './harness';

let h: Harness;
let owner: string;
let observer: string;
let companyId: string;

beforeAll(async () => {
  h = await makeHarness();
  owner = await h.ownerWeb();
  companyId = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'sever', name: 'Северный код', monthlyBudgetMinor: 100_000_00 } })).json.id;
  observer = await h.observer([companyId]);
}, 60_000);

describe('time zone per user (parallel to language)', () => {
  it('falls back to the portal default (Europe/Moscow) when the user has no time zone', async () => {
    expect((await h.call('GET', '/api/v1/auth/me', { token: owner })).json).toMatchObject({ timezone: null, effectiveTimezone: 'Europe/Moscow', timezoneSource: 'portal' });
    expect((await h.call('GET', '/api/v1/auth/me', { token: observer })).json).toMatchObject({ timezone: null, effectiveTimezone: 'Europe/Moscow', timezoneSource: 'portal' });
    const s = await h.call('GET', '/api/v1/settings', { token: owner });
    expect(s.json.items.find((x: any) => x.key === 'i18n.timezone')).toMatchObject({ value: 'Europe/Moscow', source: 'default' });
  });

  it('user override, including for an observer, without affecting others', async () => {
    const r = await h.call('PUT', '/api/v1/i18n/me/timezone', { token: observer, body: { timezone: 'Asia/Vladivostok' } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ ok: true, timezone: 'Asia/Vladivostok', effectiveTimezone: 'Asia/Vladivostok', source: 'user' });
    expect((await h.call('GET', '/api/v1/auth/me', { token: observer })).json).toMatchObject({ timezone: 'Asia/Vladivostok', effectiveTimezone: 'Asia/Vladivostok', timezoneSource: 'user' });
    expect((await h.call('GET', '/api/v1/auth/me', { token: owner })).json.effectiveTimezone).toBe('Europe/Moscow');
    expect((await h.call('PUT', '/api/v1/i18n/me/timezone', { token: owner, body: { timezone: 'UTC' } })).json.effectiveTimezone).toBe('UTC');
    // clearing goes back to the portal default
    expect((await h.call('PUT', '/api/v1/i18n/me/timezone', { token: owner, body: { timezone: null } })).json).toMatchObject({ timezone: null, effectiveTimezone: 'Europe/Moscow', source: 'portal' });
  });

  it('rejects an invalid IANA time zone with a clean coded error', async () => {
    for (const bad of ['Mars/Olympus', '+03:00', '', 42]) {
      const r = await h.call('PUT', '/api/v1/i18n/me/timezone', { token: owner, body: { timezone: bad } });
      expect(r.status).toBe(422);
      expect(r.json.error.code).toBe('timezone.invalid');
    }
    expect((await h.call('PUT', '/api/v1/i18n/me/timezone', { token: owner, body: { timezone: 'Mars/Olympus' } })).json.error.message).toBe('Неизвестный часовой пояс');
    expect((await h.call('PUT', '/api/v1/settings/i18n.timezone', { token: owner, body: { value: 'Nowhere/Land' } })).json.error.code).toBe('settings.validation');
    expect((await h.call('GET', '/api/v1/auth/me', { token: owner })).json.effectiveTimezone).toBe('Europe/Moscow');
  });

  it('changing the portal default updates the fallback for users without an override', async () => {
    const ch = await h.call('PUT', '/api/v1/settings/i18n.timezone', { token: owner, body: { value: 'Europe/Berlin' } });
    expect(ch.status).toBe(200);
    expect(ch.json.status).toBe('applied');
    expect((await h.call('GET', '/api/v1/auth/me', { token: owner })).json.effectiveTimezone).toBe('Europe/Berlin');
    expect((await h.call('GET', '/api/v1/auth/me', { token: observer })).json.effectiveTimezone).toBe('Asia/Vladivostok'); // personal wins
    await h.call('PUT', '/api/v1/i18n/me/timezone', { token: observer, body: { timezone: null } });
    expect((await h.call('GET', '/api/v1/auth/me', { token: observer })).json).toMatchObject({ timezone: null, effectiveTimezone: 'Europe/Berlin', timezoneSource: 'portal' });
    // the portal default cannot be changed by an observer
    expect((await h.call('PUT', '/api/v1/settings/i18n.timezone', { token: observer, body: { value: 'UTC' } })).status).toBe(403);
    const audit = await h.call('GET', '/api/v1/audit?objectType=person', { token: owner });
    expect(audit.json.items.some((x: any) => x.action === 'timezone.set')).toBe(true);
    expect((await h.call('GET', '/api/v1/audit/verify', { token: owner })).json.ok).toBe(true);
  });
});
