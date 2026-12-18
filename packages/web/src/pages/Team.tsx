import { useEffect, useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { MultiSelector } from '@astryxdesign/core/MultiSelector';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, PageHead, isOwnerRole, useAction, useApp, useFmtDate, useLoad } from '../ui';

const ROLES = ['owner', 'director', 'accountant', 'auditor'];
const STATE_VARIANT: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'error'> = { pending: 'warning', accepted: 'success', revoked: 'neutral', expired: 'neutral', active: 'success', suspended: 'error' };

export function Team() {
  const { t } = useI18n(); const { me } = useApp();
  const [tick, setTick] = useState(0);
  if (!isOwnerRole(me)) return <Banner status="info" title={t('ui.team.owner_only')} />;
  return <VStack gap={4}>
    <PageHead title={t('ui.team.title')} subtitle={t('ui.team.subtitle')} />
    <Members />
    <Grid columns={2} gap={4} className="g-2"><InviteForm onInvited={() => setTick((x) => x + 1)} /><MailStatus /></Grid>
    <Invitations tick={tick} />
  </VStack>;
}

function Members() {
  const { t } = useI18n(); const { me } = useApp(); const fmtDate = useFmtDate();
  const members = useLoad<{ items: any[] }>('team/members');
  const companies = useLoad<{ items: any[] }>('companies');
  const act = useAction();
  const [confirm, setConfirm] = useState<string | null>(null);
  const coName = (id: string) => companies.data?.items.find((c) => c.id === id)?.name ?? id.slice(0, 8);
  const patch = (id: string, body: Record<string, unknown>) => act.run(async () => { await api('PATCH', 'team/members/' + id, body); setConfirm(null); members.reload(); });
  return <Card padding={0}><VStack gap={0}>
    <HStack padding={5} paddingBlockEnd={2}><Heading level={3}>{t('ui.team.members')}</Heading></HStack>
    <ErrorBanner error={act.error ?? members.error} />
    {members.loading ? <Loading /> : <Table idKey="id" data={members.data?.items ?? []} columns={[
      { key: 'n', header: t('ui.team.name'), width: proportional(1.3), renderCell: (m: any) => <VStack gap={0}><Text type="label">{m.displayName}</Text><Text type="supporting">{m.email ?? '—'}</Text></VStack> },
      { key: 'r', header: t('ui.team.role'), width: pixel(190), renderCell: (m: any) => <Selector label={t('ui.team.role')} isLabelHidden value={m.role} isDisabled={act.busy} onChange={(v: string) => { if (v !== m.role) void patch(m.id, { role: v }); }} options={ROLES.map((r) => ({ value: r, label: t('ui.role.' + r) }))} data-testid={'member-role-' + m.id} /> },
      { key: 's', header: t('ui.team.status'), width: pixel(150), renderCell: (m: any) => <VStack gap={1}><Badge label={t('ui.team.status_' + m.status)} variant={STATE_VARIANT[m.status] ?? 'neutral'} />{m.companyScope?.length > 0 && <Text type="supporting">{m.companyScope.map(coName).join(', ')}</Text>}</VStack> },
      { key: 'l', header: t('ui.team.last_session'), width: pixel(190), renderCell: (m: any) => <VStack gap={0}><Text type="supporting">{m.lastSessionAt ? fmtDate(m.lastSessionAt) : '—'}</Text><Text type="supporting">{m.totpEnabled ? t('ui.team.totp_on') : t('ui.team.totp_off')}</Text></VStack> },
      { key: 'x', header: '', width: pixel(230), renderCell: (m: any) => m.id === me.id ? <Text type="supporting">{t('ui.team.you')}</Text>
        : confirm === m.id ? <HStack gap={1}><Button label={t('ui.team.suspend_confirm')} size="sm" variant="destructive" isLoading={act.busy} onClick={() => void patch(m.id, { status: 'suspended' })} /><Button label={t('ui.common.cancel')} size="sm" variant="ghost" onClick={() => setConfirm(null)} /></HStack>
        : m.status === 'suspended' ? <Button label={t('ui.team.activate')} size="sm" variant="secondary" onClick={() => void patch(m.id, { status: 'active' })} />
        : <Button label={t('ui.team.suspend')} size="sm" variant="secondary" onClick={() => setConfirm(m.id)} /> },
    ]} />}
  </VStack></Card>;
}

function InviteForm({ onInvited }: { onInvited: () => void }) {
  const { t } = useI18n();
  const companies = useLoad<{ items: any[] }>('companies');
  const act = useAction();
  const [f, setF] = useState({ email: '', fullName: '', role: 'auditor', companyIds: [] as string[] });
  const [res, setRes] = useState<any>(null);
  const [copied, setCopied] = useState(false);
  const invite = () => act.run(async () => {
    const r = await api('POST', 'team/invitations', { email: f.email.trim(), ...(f.fullName.trim() ? { fullName: f.fullName.trim() } : {}), role: f.role, ...(f.companyIds.length ? { companyIds: f.companyIds } : {}) });
    setRes(r); setCopied(false); setF({ email: '', fullName: '', role: 'auditor', companyIds: [] }); onInvited();
  });
  const copy = async () => { try { await navigator.clipboard.writeText(res.inviteUrl); setCopied(true); } catch { setCopied(false); } };
  return <Card padding={5}><VStack gap={3}>
    <Heading level={3}>{t('ui.team.invite')}</Heading>
    <TextInput label={t('ui.login.email')} value={f.email} onChange={(v) => setF({ ...f, email: v })} htmlName="invite-email" isRequired />
    <TextInput label={t('ui.team.name')} value={f.fullName} onChange={(v) => setF({ ...f, fullName: v })} isOptional />
    <Selector label={t('ui.team.role')} value={f.role} onChange={(v: string) => setF({ ...f, role: v })} options={ROLES.map((r) => ({ value: r, label: t('ui.role.' + r) }))} />
    <MultiSelector label={t('ui.team.companies')} value={f.companyIds} onChange={(v: string[]) => setF({ ...f, companyIds: v })} options={(companies.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }))} placeholder={t('ui.team.companies_all')} />
    <ErrorBanner error={act.error} />
    <HStack hAlign="end"><Button label={t('ui.team.invite_submit')} variant="primary" isLoading={act.busy} isDisabled={!f.email.trim()} onClick={() => void invite()} data-testid="invite-submit" /></HStack>
    {res && <Banner status={res.emailSent ? 'success' : 'warning'} title={res.emailSent ? t('ui.team.invite_sent', { email: res.email }) : t('ui.team.invite_not_sent', { email: res.email })}
      description={<VStack gap={2}><Text type="supporting">{t('ui.team.invite_link_hint')}</Text><Text type="code" className="break">{res.inviteUrl}</Text>
        <HStack gap={2} vAlign="center"><Button label={t('ui.team.copy_link')} size="sm" variant="secondary" onClick={() => void copy()} />{copied && <Text type="supporting">{t('ui.team.copied')}</Text>}</HStack></VStack>} />}
  </VStack></Card>;
}

function MailStatus() {
  const { t } = useI18n(); const { me } = useApp();
  const st = useLoad<any>('email/status');
  const act = useAction();
  const [to, setTo] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const s = st.data;
  const row = (label: string, value: unknown) => <HStack hAlign="between" gap={3}><Text type="supporting">{label}</Text><Text type="code">{value == null || value === '' ? '—' : String(value)}</Text></HStack>;
  return <Card padding={5}><VStack gap={3}>
    <HStack hAlign="between" vAlign="center"><Heading level={3}>{t('ui.team.mail')}</Heading>{s && <Badge label={s.configured ? t('ui.team.mail_configured') : t('ui.team.mail_not_configured')} variant={s.configured ? 'success' : 'warning'} />}</HStack>
    {st.loading && <Loading />}
    {s && <VStack gap={1}>{row(t('ui.team.mail_host'), s.host && s.port ? s.host + ':' + s.port : s.host)}{row(t('ui.team.mail_security'), s.security)}{row(t('ui.team.mail_user'), s.user)}{row(t('ui.team.mail_from'), s.from)}</VStack>}
    <TextInput label={t('ui.team.mail_to')} value={to} onChange={setTo} placeholder={me.email ?? ''} isOptional />
    {sent && <Banner status="success" title={t('ui.team.mail_test_sent', { to: sent })} />}
    <ErrorBanner error={act.error ?? st.error} />
    <HStack hAlign="end"><Button label={t('ui.team.mail_test')} variant="secondary" isLoading={act.busy} isDisabled={!s?.configured} onClick={() => void act.run(async () => { setSent(null); const r = await api('POST', 'email/test', to.trim() ? { to: to.trim() } : {}); setSent(r.to); })} data-testid="email-test" /></HStack>
  </VStack></Card>;
}

function Invitations({ tick }: { tick: number }) {
  const { t } = useI18n(); const fmtDate = useFmtDate();
  const inv = useLoad<{ items: any[] }>('team/invitations', [tick]);
  const act = useAction();
  const [confirm, setConfirm] = useState<string | null>(null);
  const items = inv.data?.items ?? [];
  useEffect(() => undefined, [tick]);
  return <Card padding={0}><VStack gap={0}>
    <HStack padding={5} paddingBlockEnd={2}><Heading level={3}>{t('ui.team.invitations')}</Heading></HStack>
    <ErrorBanner error={act.error ?? inv.error} />
    {inv.loading ? <Loading /> : items.length === 0 ? <HStack padding={5}><Text type="supporting">{t('ui.team.invitations_empty')}</Text></HStack>
    : <Table idKey="id" data={items} columns={[
      { key: 'e', header: t('ui.login.email'), width: proportional(1.4), renderCell: (i: any) => <VStack gap={0}><Text type="label">{i.email}</Text>{i.fullName && <Text type="supporting">{i.fullName}</Text>}</VStack> },
      { key: 'r', header: t('ui.team.role'), width: pixel(150), renderCell: (i: any) => <Text type="body">{t('ui.role.' + i.role)}</Text> },
      { key: 's', header: t('ui.team.status'), width: pixel(150), renderCell: (i: any) => <Badge label={t('ui.team.invite_' + i.state)} variant={STATE_VARIANT[i.state] ?? 'neutral'} /> },
      { key: 'm', header: t('ui.team.mail_sent'), width: pixel(170), renderCell: (i: any) => <Text type="supporting">{i.emailSentAt ? fmtDate(i.emailSentAt) : t('ui.team.mail_not_sent')}</Text> },
      { key: 'x', header: t('ui.team.expires'), width: pixel(190), renderCell: (i: any) => <Text type="supporting">{fmtDate(i.expiresAt)}</Text> },
      { key: 'a', header: '', width: pixel(220), renderCell: (i: any) => i.state !== 'pending' ? null : confirm === i.id
        ? <HStack gap={1}><Button label={t('ui.team.revoke_confirm')} size="sm" variant="destructive" isLoading={act.busy} onClick={() => void act.run(async () => { await api('DELETE', 'team/invitations/' + i.id); setConfirm(null); inv.reload(); })} /><Button label={t('ui.common.cancel')} size="sm" variant="ghost" onClick={() => setConfirm(null)} /></HStack>
        : <Button label={t('ui.team.revoke')} size="sm" variant="secondary" onClick={() => setConfirm(i.id)} /> },
    ]} />}
  </VStack></Card>;
}
