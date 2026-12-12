/**
 * Time zone per user, parallel to language (Δ10.8): the personal value `i18n.user_timezone`
 * if set, otherwise the portal default `i18n.timezone` (default Europe/Moscow).
 */
import { isIanaTimeZone, type DecisionChannel } from '@uprava/core';
import type { Queryable } from './client';
import { DomainError } from './errors';
import { appendAudit } from './audit';
import { getSetting, levelValue, planChange, applyChange } from './settings';

export const PORTAL_TIMEZONE_KEY = 'i18n.timezone';
export const USER_TIMEZONE_KEY = 'i18n.user_timezone';

export interface TimezoneResolution { timezone: string | null; effectiveTimezone: string; source: 'user' | 'portal' }

export async function resolveTimezone(q: Queryable, personId?: string): Promise<TimezoneResolution> {
  const portal = await getSetting<string>(q, PORTAL_TIMEZONE_KEY);
  const personal = personId ? await levelValue(q, { key: USER_TIMEZONE_KEY, scope: 'user', personId }) : undefined;
  if (typeof personal === 'string') return { timezone: personal, effectiveTimezone: personal, source: 'user' };
  return { timezone: null, effectiveTimezone: portal, source: 'portal' };
}

/** `null` clears the personal override (back to «По умолчанию портала»). Only the person's own value; audited. */
export async function setUserTimezone(q: Queryable, person: { id: string; kind: 'owner' | 'observer'; channel: DecisionChannel }, tz: unknown): Promise<TimezoneResolution> {
  if (tz !== null && !isIanaTimeZone(tz)) throw new DomainError('timezone.invalid', 422, { timezone: typeof tz === 'string' ? tz : null });
  const plan = await planChange(q, { kind: person.kind, id: person.id }, person.id, { key: USER_TIMEZONE_KEY, scope: 'user', personId: person.id }, tz === null ? undefined : (tz as string));
  await applyChange(q, plan, person.id, person.channel);

  await appendAudit(q, { actorKind: person.kind, actorId: person.id, action: 'timezone.set', objectType: 'person', objectId: person.id, channel: person.channel, payload: { timezone: tz } });
  return resolveTimezone(q, person.id);
}
