import { CompanyLink } from '../components/EntityNav';
import { useEffect, useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, PageHead, SettingLink, StatusBadge, fmtSetting, useAction, useApp, useLoad , useFmtDate } from '../ui';

export function Decisions() {
  const { arg } = useApp();
  return arg ? <CardDetail id={arg} /> : <Queue />;
}

function Queue() {
  const fmtDate = useFmtDate();
  const { t, money, locale } = useI18n(); const { nav, isOwner } = useApp();
  const [status, setStatus] = useState('PENDING');
  const cards = useLoad<{ items: any[] }>(`cards${status === 'all' ? '' : `?status=${status}`}`, [status]);
  const rules = useLoad<{ items: any[] }>('rules');
  const act = useAction();
  return <VStack gap={4}>
    <PageHead title={t('ui.decisions.title')} subtitle={t('ui.decisions.subtitle')} actions={<SegmentedControl value={status} onChange={(v: string) => setStatus(v)} label={t('ui.decisions.filter')} size="sm">
      <SegmentedControlItem value="PENDING" label={t('ui.status.pending')} /><SegmentedControlItem value="EXECUTED" label={t('ui.status.executed')} /><SegmentedControlItem value="all" label={t('ui.common.all')} />
    </SegmentedControl>} />
    <Card padding={0}>{cards.loading ? <Loading /> : <Table hasHover idKey="id" data={cards.data?.items ?? []} columns={[
      { key: 'code', header: t('ui.decisions.col_card'), width: proportional(1.6), renderCell: (c: any) => <button className="row-btn" onClick={() => nav('decisions', c.id)} data-testid="card-row"><VStack gap={0}><HStack gap={2}><Text type="code" color="secondary">{c.code}</Text><Text type="label">{t(`ui.card_type.${c.card_type}`)}</Text></HStack><Text type="supporting">{c.action_class}</Text></VStack></button> },
      { key: 'amount', header: t('ui.decisions.col_amount'), width: pixel(170), renderCell: (c: any) => <HStack gap={2}><Text type="label">{c.amount_minor != null ? money(c.amount_minor) : '—'}</Text>{c.requires_totp && <Badge label={t('ui.decisions.totp_badge')} variant="warning" />}</HStack> },
      { key: 'expires', header: t('ui.decisions.col_expires'), width: pixel(190), renderCell: (c: any) => <Text type="supporting">{fmtDate(c.expires_at)}</Text> },
      { key: 'status', header: t('ui.decisions.col_status'), width: pixel(130), renderCell: (c: any) => <StatusBadge status={c.status} /> },
    ]} />}</Card>
    {cards.data?.items.length === 0 && <Text type="supporting">{t('ui.decisions.empty')}</Text>}
    <Card padding={5}><VStack gap={3}>
      <HStack hAlign="between" vAlign="center"><Heading level={3}>{t('ui.rules.title')}</Heading><SettingLink k="rule.ttl" /></HStack>
      {rules.data?.items.length === 0 && <Text type="supporting">{t('ui.rules.empty')}</Text>}
      {rules.data?.items.map((r) => <HStack key={r.id} hAlign="between" vAlign="center" gap={3}>
        <VStack gap={0}><Text type="label">{r.action_type} · {r.max_amount_minor != null ? money(r.max_amount_minor) : '—'}</Text><Text type="supporting">{t('ui.rules.until', { date: fmtDate(r.expires_at) })}{r.revoked_at ? ` · ${t('ui.rules.revoked')}` : ''}</Text></VStack>
        {!r.revoked_at && isOwner && <Button label={t('ui.rules.revoke')} size="sm" variant="secondary" onClick={() => void act.run(async () => { await api('DELETE', `rules/${r.id}`); rules.reload(); })} />}
      </HStack>)}
      <ErrorBanner error={act.error ?? rules.error} />
    </VStack></Card>
  </VStack>;
}

function useCountdown(deadline: string | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!deadline) return; const i = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(i); }, [deadline]);
  return deadline ? Math.max(0, Math.ceil((new Date(deadline).getTime() - now) / 1000)) : 0;
}

function CardDetail({ id }: { id: string }) {
  const fmtDate = useFmtDate();
  const i18n = useI18n(); const { t, money, locale } = i18n; const { nav, isOwner, me, refreshCounts } = useApp();
  const card = useLoad<any>(`cards/${id}`, [id]);
  const defs = useLoad<{ items: any[] }>('settings/definitions');
  const totpThreshold = useLoad<{ items: any[] }>('settings');
  const [totp, setTotp] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);
  const [rule, setRule] = useState<any>(null);
  const act = useAction();
  const c = card.data;
  const left = useCountdown(c && (c.status === 'PENDING' || c.status === 'AWAITING_SECOND_TAP') ? c.second_tap_deadline : null);
  if (card.error) return <ErrorBanner error={card.error} />;
  if (!c) return <Loading />;
  const needTotp = c.requires_totp && me.channel === 'telegram_miniapp';
  const open = c.status === 'PENDING' || c.status === 'AWAITING_SECOND_TAP';
  const threshold = totpThreshold.data?.items.find((x) => x.key === 'confirm.totp.threshold')?.value;
  const firstTap = () => act.run(async () => { await api('POST', `cards/${c.id}/confirm`); card.reload(); });
  const decide = (decision: 'approve' | 'reject' | 'return') => act.run(async () => {
    const r = await api('POST', `cards/${c.id}/decide`, { decision, paramsHash: c.params_hash, ...(decision === 'approve' && needTotp ? { totp } : {}) });
    setResult(r); card.reload(); refreshCounts();
  }).then(() => card.reload());
  const settingType = c.params?.target?.key ? defs.data?.items.find((d) => d.key === c.params.target.key)?.type : undefined;
  return <VStack gap={4}>
    <PageHead title={`${c.code} · ${t(`ui.card_type.${c.card_type}`)}`} subtitle={c.action_class} actions={<Button label={t('ui.common.back')} variant="secondary" size="sm" onClick={() => nav('decisions')} />} />
    <Card padding={6} className={`dcard ${open ? 'is-open' : ''}`}><VStack gap={4}>
      <HStack gap={2} vAlign="center" wrap="wrap"><StatusBadge status={c.status} /><Badge label={t('ui.decisions.opa_card')} variant="info" />{c.requires_totp && <Badge label={t('ui.decisions.totp_badge')} variant="warning" />}</HStack>
      {c.amount_minor != null && <Text type="display-3">{money(c.amount_minor)}</Text>}
      {c.params?.target?.key && <Text type="large">{c.params.target.key}: {fmtSetting(c.params.from, settingType, i18n)} → {fmtSetting(c.params.to, settingType, i18n)}</Text>}
      <MetadataList columns={2}>
        {c.company_id && <MetadataListItem label={t('ui.common.company')}><CompanyLink id={c.company_id} name={c.company_name ?? c.company_id.slice(0, 8)} /></MetadataListItem>}
        <MetadataListItem label={t('ui.decisions.created')}>{fmtDate(c.created_at)}</MetadataListItem>
        <MetadataListItem label={t('ui.decisions.expires')}>{fmtDate(c.expires_at)}</MetadataListItem>
        <MetadataListItem label={t('ui.decisions.decided')}>{c.decided_at ? `${fmtDate(c.decided_at)} · ${c.decided_via ?? ''}` : '—'}</MetadataListItem>
        <MetadataListItem label={t('ui.decisions.params_hash')}><Text type="code">{String(c.params_hash).slice(0, 16)}…</Text></MetadataListItem>
      </MetadataList>
      <VStack gap={1}><Text type="label">{t('ui.decisions.frozen_params')}</Text><pre className="params" data-testid="frozen-params">{JSON.stringify(c.params, null, 2)}</pre></VStack>
      {c.requires_totp && <HStack gap={2} vAlign="center" wrap="wrap"><Text type="supporting">{t('ui.decisions.totp_rule', { threshold: money(threshold) })}</Text><SettingLink k="confirm.totp.threshold" /></HStack>}
      {open && isOwner && <VStack gap={3}>
        {needTotp && <HStack gap={2} vAlign="end" wrap="wrap"><TextInput label={t('ui.decisions.totp_label')} value={totp} onChange={setTotp} placeholder="000000" htmlName="totp" width={180} />
          {me.devMode && <Button label={t('ui.decisions.dev_code')} size="sm" variant="ghost" onClick={() => void api('GET', 'dev/totp').then((r) => { setDevCode(r.code); setTotp(r.code); }).catch(() => setDevCode(null))} />}{devCode && <Text type="code">{devCode}</Text>}</HStack>}
        {!(c.second_tap_deadline && left > 0)
          ? <HStack gap={2} wrap="wrap"><Button label={t('ui.decisions.approve_first')} variant="primary" onClick={() => void firstTap()} isLoading={act.busy} data-testid="first-tap" />
              <Button label={t('ui.decisions.return')} variant="secondary" onClick={() => void decide('return')} /><Button label={t('ui.decisions.reject')} variant="destructive" onClick={() => void decide('reject')} data-testid="reject" /></HStack>
          : <VStack gap={2}><Banner status="warning" title={t('ui.decisions.second_tap', { seconds: left })} description={<HStack gap={1}><Text type="supporting">{t('ui.decisions.window_hint')}</Text><SettingLink k="confirm.two_tap.window" /></HStack>} />
              <HStack gap={2}><Button label={t('ui.decisions.approve_second', { seconds: left })} variant="primary" onClick={() => void decide('approve')} isLoading={act.busy} data-testid="second-tap" isDisabled={needTotp && totp.length < 6} />
              <Button label={t('ui.decisions.reject')} variant="destructive" onClick={() => void decide('reject')} /></HStack></VStack>}
      </VStack>}
      {result?.card && <Banner status="success" title={t('ui.decisions.done', { status: t(`ui.status.${String(result.card.status).toLowerCase()}`) })} />}
      {(c.status === 'APPROVED' || c.status === 'EXECUTED') && isOwner && c.action_class !== 'setting.change' && !rule && <HStack gap={2} vAlign="center" wrap="wrap">
        <Button label={t('ui.decisions.always_allow')} variant="secondary" onClick={() => void act.run(async () => setRule(await api('POST', `cards/${c.id}/always-allow`, { maxAmountMinor: c.amount_minor ?? undefined })))} data-testid="always-allow" />
        <Text type="supporting">{t('ui.decisions.always_allow_hint')}</Text><SettingLink k="rule.ttl" /></HStack>}
      {rule && <Banner status="success" title={t('ui.rules.created', { date: fmtDate(rule.expires_at) })} />}
      <ErrorBanner error={act.error} />
    </VStack></Card>
  </VStack>;
}
