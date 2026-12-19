import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Banner } from '@astryxdesign/core/Banner';
import { Badge } from '@astryxdesign/core/Badge';
import { Spinner } from '@astryxdesign/core/Spinner';
import { ApiError, api } from './api';
import { useI18n } from './i18n';

export type Role = 'owner' | 'director' | 'accountant' | 'auditor' | 'agent';
export interface Me { kind: 'owner' | 'observer' | 'agent'; id: string; channel: string; locale: string; personalLocale: string | null; displayName: string | null; timezone: string | null; effectiveTimezone: string;
  role?: Role; email?: string | null; holdingName?: string | null; status?: string | null; totpEnabled?: boolean; devMode?: boolean; readableCompanies?: string[] | null }
export interface RouteInfo { page: string; id: string; sub: string; subId: string; segments: string[]; query: Record<string, string> }
export interface AppCtx { me: Me; setMe: (m: Me) => void; nav: (page: string, arg?: string) => void; navPath: (...segments: string[]) => void; route: RouteInfo; page: string; arg: string; mini: boolean; isOwner: boolean; refreshCounts: () => void }
export const App = createContext<AppCtx | null>(null);
export function useApp(): AppCtx { const c = useContext(App); if (!c) throw new Error('App context missing'); return c; }

/** Effective RBAC role of the signed-in person. */
export function roleOf(me: Me): Role { return me.role ?? (me.kind === 'owner' ? 'owner' : me.kind === 'agent' ? 'agent' : 'auditor'); }
/** Owner or director: manage companies, initiatives, agents, repositories, providers. */
export const canManage = (me: Me) => ['owner', 'director'].includes(roleOf(me));
/** Roles that may read the audit log and runs. */
export const canAudit = (me: Me) => ['owner', 'director', 'accountant', 'auditor'].includes(roleOf(me));
/** Strict owner: team, invitations, mail, constitution publishing, global settings. */
export const isOwnerRole = (me: Me) => roleOf(me) === 'owner';
/** Bank operations (statements, imports, payments, reconciliation): owner or accountant. */
export const canBank = (me: Me) => ['owner', 'accountant'].includes(roleOf(me));
/** Pages visible to a role; the team page is owner-only. */
export function pagesFor(me: Me): string[] {
  const r = roleOf(me);
  if (r === 'accountant') return ['overview', 'companies', 'treasury', 'bank', 'decisions', 'audit', 'security'];
  if (r === 'director') return ['overview', 'decisions', 'companies', 'treasury', 'bank', 'constitution', 'providers', 'settings', 'dictionaries', 'audit', 'security'];
  if (r === 'owner') return ['overview', 'decisions', 'companies', 'treasury', 'bank', 'constitution', 'providers', 'subscriptions', 'settings', 'dictionaries', 'audit', 'team', 'security'];
  return ['overview', 'decisions', 'companies', 'treasury', 'bank', 'constitution', 'providers', 'settings', 'dictionaries', 'audit', 'security'];
}
/** Holding-wide cash desk view (ledger without a company filter). */
export const seesHolding = (me: Me) => me.kind === 'owner' || !me.readableCompanies;

/** Loads data from the API; `reload()` re-fetches. Errors are shown with the server's localized message. */
export function useLoad<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<ApiError | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    api<T>('GET', path).then((d) => { if (live) { setData(d); setError(null); } }).catch((e) => { if (live) setError(e instanceof ApiError ? e : new ApiError(0, 'internal', String(e))); });
    return () => { live = false; };
  }, [path, n, ...deps]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  return { data, error, reload, loading: !data && !error };
}

/** Runs a mutation and keeps its error/result for display. */
export function useAction() {
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(f: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true); setError(null);
    try { return await f(); } catch (e) { setError(e instanceof ApiError ? e : new ApiError(0, 'internal', String(e))); return undefined; } finally { setBusy(false); }
  }, []);
  return { error, busy, run, clear: () => setError(null) };
}

export function ErrorBanner({ error }: { error: ApiError | null | undefined }) {
  const { t } = useI18n();
  if (!error) return null;
  const d = error.details ?? {};
  const parts: string[] = [];
  if (typeof d.status === 'number' && d.status > 0) parts.push(`HTTP ${d.status}`);
  if (typeof d.detail === 'string' && d.detail.trim()) parts.push(d.detail.trim());
  const extra = parts.join(': ');
  return <Banner status="error" title={error.message || t('ui.error.generic')} description={
    <VStack gap={0}>
      {extra && <Text type="supporting">{extra}</Text>}
      <Text type="code" color="secondary">{error.code}</Text>
    </VStack>
  } />;
}

export function Loading() { return <HStack hAlign="center" padding={6}><Spinner size="sm" aria-hidden /></HStack>; }

export function PageHead({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return <HStack hAlign="between" vAlign="center" gap={3} paddingBlockEnd={4} className="page-head">
    <VStack gap={1}><Heading level={1}>{title}</Heading>{subtitle && <Text type="supporting">{subtitle}</Text>}</VStack>
    {actions && <HStack gap={2} vAlign="center" className="page-actions">{actions}</HStack>}
  </HStack>;
}

const STATUS: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'error'> = {
  PENDING: 'warning', AWAITING_SECOND_TAP: 'info', APPROVED: 'success', EXECUTED: 'success', REJECTED: 'error', RETURNED: 'neutral', EXPIRED: 'neutral', CANCELLED: 'neutral', FAILED: 'error',
  draft: 'warning', approved: 'success', rejected: 'error', finished: 'success', running: 'info', queued: 'neutral', failed: 'error', NEW: 'neutral', CONFIRMED: 'success',
  active: 'success', paused: 'warning', archived: 'neutral', terminated: 'error',
  open: 'neutral', in_progress: 'info', in_review: 'warning', changes_requested: 'warning', blocked: 'error',
  comment: 'neutral', revision_requested: 'warning',
  design: 'info', development: 'info', internal_qa: 'warning', director_review: 'warning', ready_for_acceptance: 'success', done: 'success',
};
export function StatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const k = `ui.status.${status.toLowerCase()}`;
  const label = t(k);
  return <Badge label={label === k ? status : label} variant={STATUS[status] ?? 'neutral'} />;
}

/** «⇆ изменить в настройках» next to a threshold shown on another screen. */
export function SettingLink({ k }: { k: string }) {
  const { t } = useI18n(); const { nav } = useApp();
  return <a className="setting-link" href={`#/settings/${k}`} onClick={(e) => { e.preventDefault(); nav('settings', k); }}>⇆ {t('ui.settings.change_link')}</a>;
}

/** Short zone label in the user's language, e.g. «GMT+3» / «GMT+10». */
export function zoneLabel(timeZone: string, locale: string, at: Date = new Date()): string {
  try { return new Intl.DateTimeFormat(locale.startsWith('en') ? 'en-GB' : 'ru-RU', { timeZone, timeZoneName: 'short' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? timeZone; }
  catch { return timeZone; }
}

/** Timestamps in the viewer's effective time zone (personal, else portal default) with the zone label. */
export function useFmtDate(): (v: string | Date | null | undefined) => string {
  const { locale } = useI18n();
  const tz = useContext(App)?.me.effectiveTimezone ?? 'UTC';
  return useCallback((v: string | Date | null | undefined) => {
    if (!v) return '—';
    const d = new Date(v);
    try { return `${new Intl.DateTimeFormat(locale.startsWith('en') ? 'en-GB' : 'ru-RU', { dateStyle: 'short', timeStyle: 'medium', timeZone: tz }).format(d)} ${zoneLabel(tz, locale, d)}`; }
    catch { return d.toISOString(); }
  }, [locale, tz]);
}

/** Formats a setting value by its type (money, percent, duration…). */
export function fmtSetting(v: unknown, type: string | undefined, i18n: { money: (n: number) => string; num: (n: number) => string; t: (k: string, v?: Record<string, unknown>) => string }) {
  if (v === null || v === undefined) return '—';
  switch (type) {
    case 'money_minor': return i18n.money(Number(v));
    case 'bps': return `${i18n.num(Number(v) / 100)} %`;
    case 'duration_s': {
      const s = Number(v);
      if (s % 86400 === 0 && s >= 86400) return i18n.t('ui.unit.days', { n: s / 86400 });
      if (s % 3600 === 0 && s >= 3600) return i18n.t('ui.unit.hours', { n: s / 3600 });
      if (s % 60 === 0 && s >= 60) return i18n.t('ui.unit.minutes', { n: s / 60 });
      return i18n.t('ui.unit.seconds', { n: s });
    }
    case 'bool': return v ? i18n.t('ui.common.yes') : i18n.t('ui.common.no');
    case 'int': case 'decimal': return typeof v === 'number' ? i18n.num(v) : String(v);
    default: return typeof v === 'string' ? v : JSON.stringify(v);
  }
}
