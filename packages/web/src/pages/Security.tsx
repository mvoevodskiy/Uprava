import { useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, PageHead, roleOf, useAction, useApp, useFmtDate, useLoad } from '../ui';

export function Security() {
  const { t } = useI18n(); const { me } = useApp();
  return <VStack gap={4}>
    <PageHead title={t('ui.security.title')} subtitle={t('ui.security.subtitle', { name: me.displayName ?? '', role: t('ui.role.' + roleOf(me)) })} />
    <Grid columns={2} gap={4} className="g-2"><PasswordCard /><TotpCard /></Grid>
    <Sessions />
  </VStack>;
}

function PasswordCard() {
  const { t } = useI18n();
  const act = useAction();
  const [f, setF] = useState({ current: '', next: '', repeat: '' });
  const [mismatch, setMismatch] = useState(false);
  const [done, setDone] = useState(false);
  const save = () => {
    if (f.next !== f.repeat) { setMismatch(true); return; }
    setMismatch(false);
    void act.run(async () => { await api('POST', 'auth/password', { currentPassword: f.current, newPassword: f.next }); setF({ current: '', next: '', repeat: '' }); setDone(true); });
  };
  return <Card padding={5}><VStack gap={3}>
    <Heading level={3}>{t('ui.security.password')}</Heading>
    <TextInput label={t('ui.security.current_password')} type="password" value={f.current} onChange={(v) => setF({ ...f, current: v })} autoComplete="current-password" />
    <TextInput label={t('ui.login.new_password')} type="password" value={f.next} onChange={(v) => setF({ ...f, next: v })} autoComplete="new-password" description={t('ui.login.password_policy')} />
    <TextInput label={t('ui.login.repeat_password')} type="password" value={f.repeat} onChange={(v) => setF({ ...f, repeat: v })} autoComplete="new-password" onEnter={save} />
    {mismatch && <Banner status="error" title={t('ui.login.password_mismatch')} />}
    {done && <Banner status="success" title={t('ui.security.password_changed')} />}
    <ErrorBanner error={act.error} />
    <HStack hAlign="end"><Button label={t('ui.security.password_submit')} variant="primary" isLoading={act.busy} isDisabled={!f.current || !f.next} onClick={save} data-testid="password-change" /></HStack>
  </VStack></Card>;
}

function TotpCard() {
  const { t } = useI18n(); const { me, setMe } = useApp();
  const st = useLoad<{ enabled: boolean; pending: boolean }>('auth/totp');
  const act = useAction();
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState('');
  const [done, setDone] = useState(false);
  const enabled = st.data?.enabled ?? !!me.totpEnabled;
  return <Card padding={5}><VStack gap={3}>
    <HStack hAlign="between" vAlign="center"><Heading level={3}>{t('ui.security.totp')}</Heading>{st.data && <Badge label={enabled ? t('ui.security.totp_enabled') : t('ui.security.totp_disabled')} variant={enabled ? 'success' : 'neutral'} />}</HStack>
    <Text type="supporting">{t('ui.security.totp_hint')}</Text>
    {!setup && <HStack hAlign="end"><Button label={t(enabled ? 'ui.security.totp_reset' : 'ui.security.totp_setup')} variant="secondary" isLoading={act.busy} onClick={() => void act.run(async () => { setDone(false); setSetup(await api('POST', 'auth/totp/setup', {})); })} data-testid="totp-setup" /></HStack>}
    {setup && <VStack gap={2}>
      <Text type="supporting">{t('ui.security.totp_scan')}</Text>
      <Text type="label">{t('ui.security.totp_secret')}</Text><Text type="code" className="break" data-testid="totp-secret">{setup.secret}</Text>
      <Text type="label">{t('ui.security.totp_uri')}</Text><a href={setup.otpauthUri} className="break"><Text type="code" className="break">{setup.otpauthUri}</Text></a>
      <HStack gap={2} vAlign="end" wrap="wrap">
        <TextInput label={t('ui.security.totp_code')} value={code} onChange={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} placeholder="000000" htmlName="totp-confirm" width={180} />
        <Button label={t('ui.security.totp_confirm')} variant="primary" isLoading={act.busy} isDisabled={code.length !== 6} onClick={() => void act.run(async () => {
          await api('POST', 'auth/totp/enable', { code }); setSetup(null); setCode(''); setDone(true); st.reload(); setMe(await api('GET', 'auth/me'));
        })} data-testid="totp-confirm" />
        <Button label={t('ui.common.cancel')} variant="ghost" onClick={() => { setSetup(null); setCode(''); }} />
      </HStack>
    </VStack>}
    {done && <Banner status="success" title={t('ui.security.totp_done')} />}
    <ErrorBanner error={act.error ?? st.error} />
  </VStack></Card>;
}

function Sessions() {
  const { t } = useI18n(); const fmtDate = useFmtDate();
  const ss = useLoad<{ items: any[] }>('auth/sessions');
  const act = useAction();
  const items = ss.data?.items ?? [];
  const others = items.filter((s) => !s.current).length;
  return <Card padding={0}><VStack gap={0}>
    <HStack hAlign="between" vAlign="center" padding={5} paddingBlockEnd={2}><Heading level={3}>{t('ui.security.sessions')}</Heading>
      {others > 0 && <Button label={t('ui.security.revoke_others')} size="sm" variant="secondary" isLoading={act.busy} onClick={() => void act.run(async () => { await api('POST', 'auth/sessions/revoke-others', {}); ss.reload(); })} />}</HStack>
    <ErrorBanner error={act.error ?? ss.error} />
    {ss.loading ? <Loading /> : <Table idKey="id" data={items} columns={[
      { key: 'c', header: t('ui.security.channel'), width: proportional(1), renderCell: (s: any) => <HStack gap={2} vAlign="center"><Text type="label">{t('ui.security.channel_' + s.channel) === 'ui.security.channel_' + s.channel ? s.channel : t('ui.security.channel_' + s.channel)}</Text>{s.current && <Badge label={t('ui.security.current')} variant="info" />}</HStack> },
      { key: 'a', header: t('ui.security.created'), width: proportional(1), renderCell: (s: any) => <Text type="supporting">{fmtDate(s.createdAt)}</Text> },
      { key: 'e', header: t('ui.security.expires'), width: proportional(1), renderCell: (s: any) => <Text type="supporting">{fmtDate(s.expiresAt)}</Text> },
      { key: 'x', header: '', width: pixel(150), renderCell: (s: any) => s.current ? null : <Button label={t('ui.security.revoke')} size="sm" variant="secondary" onClick={() => void act.run(async () => { await api('DELETE', 'auth/sessions/' + s.id); ss.reload(); })} /> },
    ]} />}
  </VStack></Card>;
}
