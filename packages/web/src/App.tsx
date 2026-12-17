import { useCallback, useEffect, useMemo, useState, type JSX } from 'react';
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
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { LayoutDashboard, Inbox, Building2, Wallet, Settings2, Languages, ScrollText, Landmark, Banknote, Cpu, LogOut, Moon, Sun, Menu } from 'lucide-react';
import { kabinetTheme } from './theme/kabinet.js';
import { api, loadSession, saveSession, setUnauthorizedHandler, type Session } from './api';
import { useI18n } from './i18n';
import { App, ErrorBanner, useAction, type Me } from './ui';
import { Logo } from './components/Logo';
import { Overview } from './pages/Overview';
import { Decisions } from './pages/Decisions';
import { Companies } from './pages/Companies';
import { Treasury } from './pages/Treasury';
import { Bank } from './pages/Bank';
import { Settings } from './pages/Settings';
import { Dictionaries } from './pages/Dictionaries';
import { AuditRuns } from './pages/AuditRuns';
import { Constitution } from './pages/Constitution';
import { Providers } from './pages/Providers';
import { TimezoneSelect } from './components/TimezoneSelect';

const ruAstryx = Object.fromEntries(Object.entries(ruRaw).map(([k, v]) => [k, v.defaultMessage]));

// Telegram passes initData in the URL hash (tgWebAppData); read it once before the hash router takes over.
const bootHash = new URLSearchParams(location.hash.replace(/^#/, ''));
const tgInitData = bootHash.get('tgWebAppData') ?? window.Telegram?.WebApp?.initData ?? '';
const MINI = new URLSearchParams(location.search).get('tg') === '1' || !!tgInitData;
if (tgInitData) history.replaceState(null, '', location.pathname + location.search + '#/overview');

const PAGES: Record<string, () => JSX.Element> = { overview: Overview, decisions: Decisions, companies: Companies, treasury: Treasury, bank: Bank, settings: Settings, dictionaries: Dictionaries, audit: AuditRuns, constitution: Constitution, providers: Providers };
const NAV = [
  { page: 'overview', icon: LayoutDashboard, key: 'ui.nav.overview' },
  { page: 'decisions', icon: Inbox, key: 'ui.nav.decisions' },
  { page: 'companies', icon: Building2, key: 'ui.nav.companies' },
  { page: 'treasury', icon: Wallet, key: 'ui.nav.treasury' },
  { page: 'bank', icon: Banknote, key: 'ui.nav.bank' },
  { page: 'constitution', icon: Landmark, key: 'ui.nav.constitution' },
  { page: 'providers', icon: Cpu, key: 'ui.nav.providers' },
  { page: 'settings', icon: Settings2, key: 'ui.nav.settings' },
  { page: 'dictionaries', icon: Languages, key: 'ui.nav.dictionaries' },
  { page: 'audit', icon: ScrollText, key: 'ui.nav.audit' },
];

const parse = () => { const [page = 'overview', arg = ''] = location.hash.replace(/^#\/?/, '').split('/'); return { page: PAGES[page] || page === 'menu' ? page : 'overview', arg: decodeURIComponent(arg) }; };

export function Root() {
  const { locale, setLocale, ready } = useI18n();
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
  const logout = async () => { await api('POST', 'auth/logout').catch(() => undefined); saveSession(null); setSession(null); setMe(null); };
  const ctx = useMemo(() => me ? { me, setMe, nav, page: route.page, arg: route.arg, mini: MINI, isOwner: me.kind === 'owner', refreshCounts } : null, [me, nav, route, refreshCounts]);

  const tools = <Tools mode={mode} setMode={setMode} onLogout={session ? logout : undefined} signedIn={!!(session && me)} />;
  const miniTools = <Tools mode={mode} setMode={setMode} onLogout={session ? logout : undefined} tz={false} signedIn={!!(session && me)} />;
  let body: JSX.Element;
  if (!ready) body = <section className="boot" />;
  else if (!session || !ctx) body = <Login onSession={(s) => { saveSession(s); setSession(s); }} tools={tools} />;
  else {
    const Page = PAGES[route.page] ?? (route.page === 'menu' ? MobileMenu : Overview);
    body = <App.Provider value={ctx}>{MINI
      ? <MiniShell pending={pending} tools={miniTools}><Page /></MiniShell>
      : <AppShell sideNav={<Nav pending={pending} />} contentPadding={8} variant="wash" height="auto"><VStack gap={0}><TopBar tools={tools} />{<Page key={route.page} />}</VStack></AppShell>}</App.Provider>;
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
    <Text type="label" color="secondary">{t('ui.app.holding')} · {c?.me.displayName} · {t(c?.isOwner ? 'ui.role.owner' : 'ui.role.observer')}</Text>
    {tools}
  </HStack>}</App.Consumer>;
}

function Nav({ pending }: { pending: number }) {
  const { t } = useI18n();
  return <App.Consumer>{(c) => <SideNav header={<VStack gap={1} paddingBlock={1}><Logo onDark height={30} /><Text type="supporting" className="nav-sub">{t('ui.app.holding')}</Text></VStack>}>
    <SideNavSection title={t('ui.nav.main')}>
      {NAV.slice(0, 4).map((n) => <SideNavItem key={n.page} label={t(n.key)} icon={n.icon} isSelected={c?.page === n.page} onClick={() => c?.nav(n.page)} endContent={n.page === 'decisions' && pending ? <span className="nav-count">{pending}</span> : undefined} />)}
    </SideNavSection>
    <SideNavSection title={t('ui.nav.manage')}>
      {NAV.slice(4).map((n) => <SideNavItem key={n.page} label={t(n.key)} icon={n.icon} isSelected={c?.page === n.page} onClick={() => c?.nav(n.page)} />)}
    </SideNavSection>
  </SideNav>}</App.Consumer>;
}

function MiniShell({ children, pending, tools }: { children: JSX.Element; pending: number; tools: JSX.Element }) {
  const { t } = useI18n();
  const tabs = [...NAV.slice(0, 4), { page: 'menu', icon: Menu, key: 'ui.nav.more' }];
  return <App.Consumer>{(c) => <VStack gap={0} className="mini">
    <HStack hAlign="between" vAlign="center" className="mini-head"><Logo onDark height={24} />{tools}</HStack>
    <VStack gap={0} className="mini-body">{children}</VStack>
    <HStack hAlign="between" className="mini-tabs">{tabs.map((n) => {
      const sel = c?.page === n.page || (n.page === 'menu' && NAV.slice(4).some((x) => x.page === c?.page));
      return <button key={n.page} className={`mini-tab ${sel ? 'is-sel' : ''}`} onClick={() => c?.nav(n.page)} aria-label={t(n.key)}>
        <Icon icon={n.icon} size="sm" /><span>{t(n.key)}</span>{n.page === 'decisions' && pending > 0 && <span className="nav-count">{pending}</span>}
      </button>;
    })}</HStack>
  </VStack>}</App.Consumer>;
}

function MobileMenu() {
  const { t } = useI18n();
  return <App.Consumer>{(c) => <VStack gap={2}><Card padding={4}><TimezoneSelect /></Card>
      {NAV.slice(4).map((n) => <Card key={n.page} padding={4}><HStack gap={3} vAlign="center"><Icon icon={n.icon} size="md" color="accent" /><span className="grow"><Button label={t(n.key)} variant="ghost" onClick={() => c?.nav(n.page)} /></span></HStack></Card>)}</VStack>}</App.Consumer>;
}

function Login({ onSession, tools }: { onSession: (s: Session) => void; tools: JSX.Element }) {
  const { t } = useI18n();
  const [accounts, setAccounts] = useState<Array<{ personId: string; displayName: string; role: string; password: string }>>([]);
  const [personId, setPersonId] = useState('');
  const [password, setPassword] = useState('');
  const act = useAction();
  useEffect(() => { api('GET', 'dev/accounts').then((r) => { setAccounts(r.items); if (r.items[0]) { setPersonId(r.items[0].personId); } }).catch(() => undefined); }, []);
  const submit = () => act.run(async () => {
    const s = await api<Session>('POST', MINI ? 'dev/miniapp-login' : 'auth/login', { personId, password });
    onSession(s);
  });
  return <VStack gap={0} className="login-wrap">
    <HStack hAlign="end" padding={4}>{tools}</HStack>
    <Card padding={8} className="login-card">
      <VStack gap={5}>
        <Logo height={40} />
        <VStack gap={1}><Text type="large">{t(MINI ? 'ui.login.title_mini' : 'ui.login.title')}</Text><Text type="supporting">{t('ui.login.subtitle')}</Text></VStack>
        {accounts.length > 0
          ? <Selector label={t('ui.login.account')} value={personId} onChange={(v: string) => setPersonId(v)} options={accounts.map((a) => ({ value: a.personId, label: `${a.displayName} · ${t(a.role === 'owner' ? 'ui.role.owner' : 'ui.role.observer')}` }))} />
          : <TextInput label={t('ui.login.person_id')} value={personId} onChange={setPersonId} />}
        <TextInput label={t('ui.login.password')} type="password" value={password} onChange={setPassword} onEnter={submit} htmlName="password" autoComplete="current-password" />
        {accounts.length > 0 && <Text type="supporting">{t('ui.login.demo_hint', { owner: accounts.find((a) => a.role === 'owner')?.password ?? '', observer: accounts.find((a) => a.role === 'observer')?.password ?? '' })}</Text>}
        <ErrorBanner error={act.error} />
        <Button label={t('ui.login.submit')} variant="primary" onClick={submit} isLoading={act.busy} data-testid="login-submit" />
      </VStack>
    </Card>
  </VStack>;
}
