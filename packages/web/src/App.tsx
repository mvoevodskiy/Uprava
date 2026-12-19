import { useCallback, useEffect, useMemo, useState, type JSX, type ReactNode } from 'react';
import { Theme } from '@astryxdesign/core/theme';
import { InternationalizationProvider } from '@astryxdesign/core/i18n';
import ruRaw from '@astryxdesign/core/locales/ru-RU.json';
import { AppShell } from '@astryxdesign/core/AppShell';
import { SideNav, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { Card } from '@astryxdesign/core/Card';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { LayoutDashboard, Inbox, Building2, Wallet, Settings2, Languages, ScrollText, Landmark, Banknote, Cpu, Users, ShieldCheck, Sparkles, LogOut, Moon, Sun, Menu } from 'lucide-react';
import { kabinetTheme } from './theme/kabinet.js';
import { api, loadSession, saveSession, setUnauthorizedHandler, type Session } from './api';
import { useI18n } from './i18n';
import { App, pagesFor, roleOf, type Me } from './ui';
import { AcceptInvite, ForgotPassword, Login, ResetPassword } from './pages/Auth';
import { Team } from './pages/Team';
import { Security } from './pages/Security';
import { Logo } from './components/Logo';
import { Overview } from './pages/Overview';
import { Decisions } from './pages/Decisions';
import { Companies } from './pages/Companies';
import { CompanyDetail } from './pages/CompanyDetail';
import { AgentDetail } from './pages/AgentDetail';
import { TaskDetailCard } from './components/TaskDetailCard';
import { Treasury } from './pages/Treasury';
import { Bank } from './pages/Bank';
import { Settings } from './pages/Settings';
import { Dictionaries } from './pages/Dictionaries';
import { AuditRuns } from './pages/AuditRuns';
import { Constitution } from './pages/Constitution';
import { Providers } from './pages/Providers';
import { Subscriptions } from './pages/Subscriptions';
import { TimezoneSelect } from './components/TimezoneSelect';

const ruAstryx = Object.fromEntries(Object.entries(ruRaw).map(([k, v]) => [k, v.defaultMessage]));

// Telegram passes initData in the URL hash (tgWebAppData); read it once before the hash router takes over.
const bootHash = new URLSearchParams(location.hash.replace(/^#/, ''));
const tgInitData = bootHash.get('tgWebAppData') ?? window.Telegram?.WebApp?.initData ?? '';
const MINI = new URLSearchParams(location.search).get('tg') === '1' || !!tgInitData;
if (tgInitData) history.replaceState(null, '', location.pathname + location.search + '#/overview');

const PAGES: Record<string, () => JSX.Element> = { overview: Overview, decisions: Decisions, companies: Companies, treasury: Treasury, bank: Bank, settings: Settings, dictionaries: Dictionaries, audit: AuditRuns, constitution: Constitution, providers: Providers, team: Team, security: Security, subscriptions: Subscriptions };
const NAV = [
  { page: 'overview', icon: LayoutDashboard, key: 'ui.nav.overview' },
  { page: 'decisions', icon: Inbox, key: 'ui.nav.decisions' },
  { page: 'companies', icon: Building2, key: 'ui.nav.companies' },
  { page: 'treasury', icon: Wallet, key: 'ui.nav.treasury' },
  { page: 'bank', icon: Banknote, key: 'ui.nav.bank' },
  { page: 'constitution', icon: Landmark, key: 'ui.nav.constitution' },
  { page: 'providers', icon: Cpu, key: 'ui.nav.providers' },
  { page: 'subscriptions', icon: Sparkles, key: 'ui.nav.subscriptions' },
  { page: 'settings', icon: Settings2, key: 'ui.nav.settings' },
  { page: 'dictionaries', icon: Languages, key: 'ui.nav.dictionaries' },
  { page: 'audit', icon: ScrollText, key: 'ui.nav.audit' },
  { page: 'team', icon: Users, key: 'ui.nav.team' },
  { page: 'security', icon: ShieldCheck, key: 'ui.nav.security' },
];
const AUTH_PAGES = ['forgot-password', 'reset-password', 'invite'];

const parse = () => {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pathPart = '', queryPart = ''] = raw.split('?');
  const segs = pathPart.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  const [p0 = 'overview', id = '', sub = '', subId = ''] = segs;
  const page = PAGES[p0] || p0 === 'menu' || AUTH_PAGES.includes(p0) ? p0 : 'overview';
  const query: Record<string, string> = {};
  if (queryPart) for (const [k, v] of new URLSearchParams(queryPart)) query[k] = v;
  return { page, arg: id, id, sub, subId, segments: segs, query };
};

const OWNER_ONLY_PAGES = new Set(['team', 'subscriptions']);

export function Root() {
  const { t, locale, setLocale, ready } = useI18n();
  const [mode, setMode] = useState<'light' | 'dark'>(() => (localStorage.getItem('uprava.mode') as 'light' | 'dark') ?? (MINI && window.Telegram?.WebApp?.colorScheme === 'dark' ? 'dark' : 'light'));
  const [session, setSession] = useState<Session | null>(() => loadSession());
  const [me, setMe] = useState<Me | null>(null);
  const [route, setRoute] = useState(parse());
  const [pending, setPending] = useState(0);

  useEffect(() => { const f = () => setRoute(parse()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  useEffect(() => { setUnauthorizedHandler(() => { setSession(null); setMe(null); }); }, []);
  useEffect(() => { localStorage.setItem('uprava.mode', mode); document.documentElement.dataset.mode = mode; }, [mode]);
  useEffect(() => { if (MINI) { window.Telegram?.WebApp?.ready?.(); window.Telegram?.WebApp?.expand?.(); window.Telegram?.WebApp?.setHeaderColor?.('#1F242B'); } }, []);
  // Real Telegram: sign in with initData automatically.
  useEffect(() => {
    if (!session && tgInitData) api<Session>('POST', 'auth/telegram', { initData: tgInitData }).then((s) => { saveSession(s); setSession(s); }).catch(() => undefined);
  }, [session]);
  useEffect(() => {
    if (!session) return;
    api<Me>('GET', 'auth/me').then((m) => { setMe(m); if (m.personalLocale && m.personalLocale !== locale) void setLocale(m.personalLocale, false); }).catch(() => undefined);
  }, [session]);
  const refreshCounts = useCallback(() => { if (session) api('GET', 'cards?status=PENDING').then((r) => setPending(r.items.length)).catch(() => undefined); }, [session]);
  useEffect(() => { refreshCounts(); }, [refreshCounts, route.page]);

  const nav = useCallback((page: string, arg = '') => { location.hash = `/${page}${arg ? '/' + encodeURIComponent(arg) : ''}`; scrollTo(0, 0); }, []);
  const navPath = useCallback((...segments: string[]) => { location.hash = '/' + segments.filter(Boolean).map((s) => encodeURIComponent(s)).join('/'); scrollTo(0, 0); }, []);
  const logout = async () => { await api('POST', 'auth/logout').catch(() => undefined); saveSession(null); setSession(null); setMe(null); };
  const ctx = useMemo(() => me ? { me, setMe, nav, navPath, route, page: route.page, arg: route.arg, mini: MINI, isOwner: me.kind === 'owner', refreshCounts } : null, [me, nav, navPath, route, refreshCounts]);

  const tools = <Tools mode={mode} setMode={setMode} onLogout={session ? logout : undefined} signedIn={!!(session && me)} />;
  const miniTools = <Tools mode={mode} setMode={setMode} onLogout={session ? logout : undefined} tz={false} signedIn={!!(session && me)} />;
  let body: JSX.Element;
  if (!ready) body = <section className="boot" />;
  else if (route.page === 'invite') body = <AcceptInvite tools={tools} onSession={(s) => { saveSession(s); setSession(s); setMe(null); }} />;
  else if (route.page === 'reset-password') body = <ResetPassword tools={tools} />;
  else if (route.page === 'forgot-password') body = <ForgotPassword tools={tools} />;
  else if (!session || !ctx) body = <Login onSession={(s) => { saveSession(s); setSession(s); }} tools={tools} mini={MINI} />;
  else {
    const allowed = pagesFor(me!);
    const forbidden = route.page !== 'menu' && !allowed.includes(route.page);
    const page = forbidden ? 'overview' : route.page;
    const Page = PAGES[page] ?? (page === 'menu' ? MobileMenu : Overview);
    const renderPage = () => {
      if (page === 'companies' && route.id && route.sub === 'agents' && route.subId) {
        return <AgentDetail key={`agent-${route.id}-${route.subId}`} companyId={route.id} agentId={route.subId} />;
      }
      if (page === 'companies' && route.id && route.sub === 'tasks' && route.subId) {
        return <TaskDetailCard key={`task-${route.id}-${route.subId}`} companyId={route.id} taskId={route.subId} />;
      }
      if (page === 'companies' && route.id) {
        return <CompanyDetail key={`company-${route.id}`} companyId={route.id} initialTab={route.sub || undefined} />;
      }
      return <Page key={page} />;
    };
    const forbiddenBanner = forbidden ? (
      <div style={{ marginBottom: 16 }} data-testid="route-forbidden-banner">
        <Banner status="warning" title={OWNER_ONLY_PAGES.has(route.page) ? t('ui.nav.forbidden_owner_only') : t('ui.nav.forbidden_role')} />
      </div>
    ) : null;
    body = <App.Provider value={ctx}>{MINI
      ? <MiniShell pending={pending} tools={miniTools}>{forbiddenBanner}{renderPage()}</MiniShell>
      : <AppShell sideNav={<Nav pending={pending} />} contentPadding={8} variant="wash" height="auto"><VStack gap={0}><TopBar tools={tools} />{forbiddenBanner}{renderPage()}</VStack></AppShell>}</App.Provider>;
  }
  return <InternationalizationProvider locale={locale === 'ru' ? 'ru-RU' : 'en-US'} messages={{ 'ru-RU': ruAstryx }}>
    <Theme theme={kabinetTheme} mode={mode}><section className={`app mode-${mode} ${MINI ? 'is-mini' : ''}`} lang={locale}>{body}</section></Theme>
  </InternationalizationProvider>;
}

function Tools({ mode, setMode, onLogout, tz = true, signedIn }: { mode: 'light' | 'dark'; setMode: (m: 'light' | 'dark') => void; onLogout?: () => void; tz?: boolean; signedIn?: boolean }) {
  const { t, locale, setLocale } = useI18n();
  return <HStack gap={2} vAlign="center" className="tools">
    <SegmentedControl value={locale} onChange={(v: string) => void setLocale(v, !!onLogout)} label={t('ui.top.language')} size="sm">
      <SegmentedControlItem value="ru" label="RU" /><SegmentedControlItem value="en" label="EN" />
    </SegmentedControl>
    {tz && onLogout && !MINI && signedIn && <span className="tz-top"><TimezoneSelect compact /></span>}
    <Button label={mode === 'light' ? t('ui.top.dark') : t('ui.top.light')} isIconOnly variant="ghost" size="sm" data-testid="theme-toggle" icon={<Icon icon={mode === 'light' ? Moon : Sun} size="sm" />} onClick={() => setMode(mode === 'light' ? 'dark' : 'light')} />
    {onLogout && <Button label={t('ui.top.logout')} isIconOnly variant="ghost" size="sm" data-testid="logout" icon={<Icon icon={LogOut} size="sm" />} onClick={onLogout} />}
  </HStack>;
}

function TopBar({ tools }: { tools: JSX.Element }) {
  const { t } = useI18n();
  return <App.Consumer>{(c) => <HStack hAlign="between" vAlign="center" paddingBlockEnd={5}>
    <HStack gap={2} vAlign="center"><Text type="label" color="secondary">{c?.me.holdingName || t('ui.app.holding')} · {c?.me.displayName} · {c && t('ui.role.' + roleOf(c.me))}</Text>{c && roleOf(c.me) === 'auditor' && <Badge label={t('ui.role.read_only')} data-testid="readonly-badge" />}</HStack>
    {tools}
  </HStack>}</App.Consumer>;
}

const navFor = (c: { me: Me } | null) => c ? NAV.filter((n) => pagesFor(c.me).includes(n.page)) : NAV;

function Nav({ pending }: { pending: number }) {
  const { t } = useI18n();
  return <App.Consumer>{(c) => { const items = navFor(c); const main = items.filter((n) => NAV.indexOf(n) < 4); return <SideNav header={<VStack gap={1} paddingBlock={1}><Logo onDark height={30} /><Text type="supporting" className="nav-sub">{c?.me.holdingName || t('ui.app.holding')}</Text></VStack>}>
    <SideNavSection title={t('ui.nav.main')}>
      {main.map((n) => <SideNavItem key={n.page} label={t(n.key)} icon={n.icon} isSelected={c?.page === n.page} onClick={() => c?.nav(n.page)} endContent={n.page === 'decisions' && pending ? <span className="nav-count">{pending}</span> : undefined} />)}
    </SideNavSection>
    <SideNavSection title={t('ui.nav.manage')}>
      {items.filter((n) => !main.includes(n)).map((n) => <SideNavItem key={n.page} label={t(n.key)} icon={n.icon} isSelected={c?.page === n.page} onClick={() => c?.nav(n.page)} />)}
    </SideNavSection>
  </SideNav>; }}</App.Consumer>;
}

function MiniShell({ children, pending, tools }: { children: ReactNode; pending: number; tools: JSX.Element }) {
  const { t } = useI18n();
  return <App.Consumer>{(c) => { const items = navFor(c); const main = items.filter((n) => NAV.indexOf(n) < 4); const rest = items.filter((n) => !main.includes(n));
    const tabs = [...main, ...(rest.length ? [{ page: 'menu', icon: Menu, key: 'ui.nav.more' }] : [])];
    return <VStack gap={0} className="mini">
    <HStack hAlign="between" vAlign="center" className="mini-head"><Logo onDark height={24} />{tools}</HStack>
    <VStack gap={0} className="mini-body">{children}</VStack>
    <HStack hAlign="between" className="mini-tabs">{tabs.map((n) => {
      const sel = c?.page === n.page || (n.page === 'menu' && rest.some((x) => x.page === c?.page));
      return <button key={n.page} className={`mini-tab ${sel ? 'is-sel' : ''}`} onClick={() => c?.nav(n.page)} aria-label={t(n.key)}>
        <Icon icon={n.icon} size="sm" /><span>{t(n.key)}</span>{n.page === 'decisions' && pending > 0 && <span className="nav-count">{pending}</span>}
      </button>;
    })}</HStack>
  </VStack>; }}</App.Consumer>;
}

function MobileMenu() {
  const { t } = useI18n();
  return <App.Consumer>{(c) => <VStack gap={2}><Card padding={4}><TimezoneSelect /></Card>
      {navFor(c).filter((n) => NAV.indexOf(n) >= 4).map((n) => <Card key={n.page} padding={4}><HStack gap={3} vAlign="center"><Icon icon={n.icon} size="md" color="accent" /><span className="grow"><Button label={t(n.key)} variant="ghost" onClick={() => c?.nav(n.page)} /></span></HStack></Card>)}</VStack>}</App.Consumer>;
}
