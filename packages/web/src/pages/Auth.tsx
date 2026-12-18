import { useEffect, useState, type ReactNode } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Card } from '@astryxdesign/core/Card';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { api, type Session } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, useAction } from '../ui';
import { Logo } from '../components/Logo';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const hashQuery = () => new URLSearchParams(location.hash.split('?')[1] ?? '');

function Frame({ tools, children }: { tools: ReactNode; children: ReactNode }) {
  return <VStack gap={0} className="login-wrap">
    <HStack hAlign="end" padding={4}>{tools}</HStack>
    <Card padding={8} className="login-card"><VStack gap={5}><Logo height={40} />{children}</VStack></Card>
  </VStack>;
}

interface AuthConfig { devMode: boolean; emailLogin: boolean; passwordReset: boolean }

export function Login({ onSession, tools, mini }: { onSession: (s: Session) => void; tools: ReactNode; mini: boolean }) {
  const { t } = useI18n();
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [accounts, setAccounts] = useState<Array<{ personId: string; displayName: string; role: string; password: string }>>([]);
  const [login, setLogin] = useState('');
  const [personId, setPersonId] = useState('');
  const [password, setPassword] = useState('');
  const act = useAction();
  useEffect(() => {
    api<AuthConfig>('GET', 'auth/config').catch(() => ({ devMode: false, emailLogin: true, passwordReset: false })).then((c) => {
      setCfg(c);
      // Dev-only helper: never requested in production, so no 404s there.
      if (c.devMode) api('GET', 'dev/accounts').then((r) => { setAccounts(r.items); if (r.items[0]) setPersonId(r.items[0].personId); }).catch(() => undefined);
    });
  }, []);
  const submit = () => act.run(async () => {
    const id = login.trim();
    const body = accounts.length > 0 && personId && !id ? { personId, password }
      : UUID.test(id) ? { personId: id, password }
      : { email: id, password };
    const s = await api<Session>('POST', mini ? 'dev/miniapp-login' : 'auth/login', body);
    onSession(s);
  });
  if (!cfg) return <Frame tools={tools}><Loading /></Frame>;
  return <Frame tools={tools}>
    <VStack gap={1}><Text type="large">{t(mini ? 'ui.login.title_mini' : 'ui.login.title')}</Text><Text type="supporting">{t('ui.login.subtitle')}</Text></VStack>
    {accounts.length > 0 && <Selector label={t('ui.login.account')} value={personId} onChange={(v: string) => { setPersonId(v); setLogin(''); }} options={accounts.map((a) => ({ value: a.personId, label: `${a.displayName} · ${t(a.role === 'owner' ? 'ui.role.owner' : 'ui.role.observer')}` }))} />}
    <TextInput label={t('ui.login.email')} value={login} onChange={(v) => { setLogin(v); if (v) setPersonId(''); }} description={cfg.devMode ? t('ui.login.email_hint_dev') : undefined} htmlName="email" autoComplete="username" onEnter={submit} />
    <TextInput label={t('ui.login.password')} type="password" value={password} onChange={setPassword} onEnter={submit} htmlName="password" autoComplete="current-password" />
    {accounts.length > 0 && <Text type="supporting">{t('ui.login.demo_hint', { owner: accounts.find((a) => a.role === 'owner')?.password ?? '', observer: accounts.find((a) => a.role === 'observer')?.password ?? '' })}</Text>}
    <ErrorBanner error={act.error} />
    <Button label={t('ui.login.submit')} variant="primary" onClick={submit} isLoading={act.busy} data-testid="login-submit" />
    <HStack hAlign="center"><a href="#/forgot-password" data-testid="forgot-password">{t('ui.login.forgot')}</a></HStack>
  </Frame>;
}

export function ForgotPassword({ tools }: { tools: ReactNode }) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(false);
  const act = useAction();
  return <Frame tools={tools}>
    <VStack gap={1}><Text type="large">{t('ui.login.forgot_title')}</Text><Text type="supporting">{t('ui.login.forgot_hint')}</Text></VStack>
    {done ? <Banner status="success" title={t('ui.login.forgot_sent')} /> : <>
      <TextInput label={t('ui.login.email')} value={email} onChange={setEmail} htmlName="email" autoComplete="username" />
      <ErrorBanner error={act.error} />
      <Button label={t('ui.login.forgot_submit')} variant="primary" isLoading={act.busy} onClick={() => void act.run(async () => { await api('POST', 'auth/password-reset/request', { email: email.trim() }); setDone(true); })} />
    </>}
    <HStack hAlign="center"><a href="#/overview">{t('ui.login.back')}</a></HStack>
  </Frame>;
}

export function ResetPassword({ tools }: { tools: ReactNode }) {
  const { t } = useI18n();
  const token = hashQuery().get('token') ?? '';
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('');
  const [done, setDone] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const act = useAction();
  return <Frame tools={tools}>
    <VStack gap={1}><Text type="large">{t('ui.login.reset_title')}</Text><Text type="supporting">{t('ui.login.password_policy')}</Text></VStack>
    {done ? <Banner status="success" title={t('ui.login.reset_done')} /> : <>
      <TextInput label={t('ui.login.new_password')} type="password" value={pw} onChange={setPw} autoComplete="new-password" />
      <TextInput label={t('ui.login.repeat_password')} type="password" value={pw2} onChange={setPw2} autoComplete="new-password" />
      {mismatch && <Banner status="error" title={t('ui.login.password_mismatch')} />}
      {!token && <Banner status="error" title={t('ui.login.link_missing')} />}
      <ErrorBanner error={act.error} />
      <Button label={t('ui.login.reset_submit')} variant="primary" isLoading={act.busy} isDisabled={!token} onClick={() => {
        if (pw !== pw2) { setMismatch(true); return; } setMismatch(false);
        void act.run(async () => { await api('POST', 'auth/password-reset/confirm', { token, password: pw }); setDone(true); });
      }} />
    </>}
    <HStack hAlign="center"><a href="#/overview">{t('ui.login.back')}</a></HStack>
  </Frame>;
}

export function AcceptInvite({ tools, onSession }: { tools: ReactNode; onSession: (s: Session) => void }) {
  const { t } = useI18n();
  const token = hashQuery().get('token') ?? '';
  const [info, setInfo] = useState<{ email: string; fullName: string | null; role: string; holdingName: string } | null>(null);
  const [bad, setBad] = useState(false);
  const [name, setName] = useState('');
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const act = useAction();
  useEffect(() => {
    if (!token) { setBad(true); return; }
    api('GET', 'auth/invite/' + encodeURIComponent(token)).then((r) => { setInfo(r); setName(r.fullName ?? ''); }).catch(() => setBad(true));
  }, [token]);
  const accept = () => {
    if (pw !== pw2) { setMismatch(true); return; } setMismatch(false);
    void act.run(async () => {
      const s = await api<Session>('POST', 'auth/invite/accept', { token, password: pw, ...(name.trim() ? { fullName: name.trim() } : {}) });
      location.hash = '#/overview';
      onSession(s);
    });
  };
  return <Frame tools={tools}>
    <VStack gap={1}><Text type="large">{t('ui.invite.title')}</Text>{info && <Text type="supporting">{t('ui.invite.subtitle', { holding: info.holdingName })}</Text>}</VStack>
    {bad && <Banner status="error" title={t('ui.invite.invalid')} />}
    {!info && !bad && <Loading />}
    {info && <>
      <VStack gap={1}>
        <Text type="body">{t('ui.login.email')}: <b>{info.email}</b></Text>
        <Text type="body">{t('ui.team.role')}: <b>{t('ui.role.' + info.role)}</b></Text>
      </VStack>
      <TextInput label={t('ui.team.name')} value={name} onChange={setName} />
      <TextInput label={t('ui.login.new_password')} type="password" value={pw} onChange={setPw} autoComplete="new-password" description={t('ui.login.password_policy')} />
      <TextInput label={t('ui.login.repeat_password')} type="password" value={pw2} onChange={setPw2} autoComplete="new-password" />
      {mismatch && <Banner status="error" title={t('ui.login.password_mismatch')} />}
      <ErrorBanner error={act.error} />
      <Button label={t('ui.invite.accept')} variant="primary" isLoading={act.busy} onClick={accept} data-testid="invite-accept" />
    </>}
  </Frame>;
}
