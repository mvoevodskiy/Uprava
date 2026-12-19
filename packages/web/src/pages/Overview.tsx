import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Switch } from '@astryxdesign/core/Switch';
import { Banner } from '@astryxdesign/core/Banner';
import { useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { BarsChart } from '../components/Chart';
import { CompanyLink } from '../components/EntityNav';
import { ErrorBanner, Loading, PageHead, StatusBadge, isOwnerRole, useAction, useApp, useLoad } from '../ui';

export function Switches() {
  const { t } = useI18n(); const { me, nav, refreshCounts } = useApp(); const isOwner = isOwnerRole(me);
  const sw = useLoad<{ items: Array<{ key: string; blocking: boolean }> }>('switches');
  const act = useAction();
  const [card, setCard] = useState<any>(null);
  const toggle = (key: string, blocking: boolean) => act.run(async () => {
    const r = await api('PUT', `switches/${key}`, { blocking });
    setCard(r.card ?? null); sw.reload(); refreshCounts();
  });
  return <Card padding={5}><VStack gap={3}>
    <HStack hAlign="between" vAlign="center"><Heading level={3}>{t('ui.switches.title')}</Heading><Text type="supporting">{t('ui.switches.hint')}</Text></HStack>
    {sw.data?.items.map((s) => <HStack key={s.key} hAlign="between" vAlign="center" gap={3}>
      <VStack gap={0}><Text type="label">{t(`ui.switches.${s.key}`)}</Text><Text type="supporting">{s.blocking ? t('ui.switches.blocked') : t('ui.switches.allowed')}</Text></VStack>
      <Switch label={t(`ui.switches.${s.key}`)} isLabelHidden value={!s.blocking} isDisabled={!isOwner || act.busy} onChange={(on: boolean) => void toggle(s.key, !on)} data-testid={`switch-${s.key}`} />
    </HStack>)}
    {card && <Banner status="warning" title={t('ui.switches.card_created', { code: card.code })} endContent={<Button label={t('ui.common.open')} size="sm" variant="secondary" onClick={() => nav('decisions', card.id)} />} />}
    <ErrorBanner error={act.error ?? sw.error} />
  </VStack></Card>;
}

export function Overview() {
  const { t, money, locale } = useI18n(); const { nav } = useApp();
  const cards = useLoad<{ items: any[] }>('cards?status=PENDING');
  const companies = useLoad<{ items: any[] }>('companies');
  const bal = useLoad<{ items: any[]; balanced: boolean }>('treasury/balances');
  const ready = useLoad<any>('/ready');
  const subs = (bal.data?.items ?? []).filter((b) => b.kind === 'company_subaccount');
  const coName = (id: string) => companies.data?.items.find((c) => c.id === id)?.name ?? '—';
  return <VStack gap={4}>
    <PageHead title={t('ui.overview.title')} subtitle={t('ui.overview.subtitle', { count: cards.data?.items.length ?? 0 })} />
    <Grid columns={3} gap={4} className="g-3">
      <Card padding={5}><VStack gap={1}><Text type="supporting">{t('ui.overview.pending')}</Text><Text type="display-3">{cards.data?.items.length ?? '…'}</Text></VStack></Card>
      <Card padding={5}><VStack gap={1}><Text type="supporting">{t('ui.overview.cash')}</Text><Text type="display-3">{money(subs.reduce((s, b) => s + Number(b.balance_minor), 0))}</Text></VStack></Card>
      <Card padding={5}><VStack gap={2}><Text type="supporting">{t('ui.overview.health')}</Text>
        {ready.data ? <HStack gap={2} wrap="wrap">{Object.entries(ready.data.checks ?? {}).map(([k, v]) => <Badge key={k} label={`${t(`ui.health.${k}`)}: ${v ? t('ui.health.up') : t('ui.health.down')}`} variant={v ? 'success' : 'error'} />)}</HStack> : <Loading />}
        {bal.data && <Badge label={bal.data.balanced ? t('ui.treasury.balanced') : t('ui.treasury.unbalanced')} variant={bal.data.balanced ? 'success' : 'error'} />}
      </VStack></Card>
    </Grid>
    <Grid columns={2} gap={4} className="g-2">
      <Card padding={5}><VStack gap={3}>
        <HStack hAlign="between" vAlign="center"><Heading level={3}>{t('ui.overview.waiting')}</Heading><Button label={t('ui.overview.all_decisions')} size="sm" variant="ghost" onClick={() => nav('decisions')} /></HStack>
        {cards.loading && <Loading />}
        {cards.data?.items.length === 0 && <Text type="supporting">{t('ui.decisions.empty')}</Text>}
        {cards.data?.items.slice(0, 6).map((c) => <button key={c.id} className="row-btn" onClick={() => nav('decisions', c.id)} data-testid="pending-card">
          <HStack gap={3} vAlign="center" hAlign="between">
            <HStack gap={2} vAlign="center"><Text type="code" color="secondary">{c.code}</Text><Text type="label">{t(`ui.card_type.${c.card_type}`)}</Text></HStack>
            <HStack gap={2} vAlign="center">{c.amount_minor != null && <Text type="label">{money(c.amount_minor)}</Text>}{c.requires_totp && <Badge label={t('ui.decisions.totp_badge')} variant="warning" />}<StatusBadge status={c.status} /></HStack>
          </HStack>
        </button>)}
      </VStack></Card>
      <Switches />
    </Grid>
    <Grid columns={2} gap={4} className="g-2">
      <Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.overview.balances')}</Heading>
        {subs.length > 0 ? <BarsChart labels={subs.map((s) => coName(s.company_id))} values={subs.map((s) => Number(s.balance_minor))} format={(v) => money(v)} axisFormat={(v) => new Intl.NumberFormat(locale.startsWith('en') ? 'en-US' : 'ru-RU', { notation: 'compact', maximumFractionDigits: 1 }).format(v / 100)} key={locale} /> : <Loading />}
      </VStack></Card>
      <Card padding={5}><VStack gap={3}><HStack hAlign="between" vAlign="center"><Heading level={3}>{t('ui.overview.companies')}</Heading><Button label={t('ui.common.open')} size="sm" variant="ghost" onClick={() => nav('companies')} /></HStack>
        {companies.data?.items.map((c) => <HStack key={c.id} hAlign="between" vAlign="center">
          <VStack gap={0}><CompanyLink id={c.id} name={c.name} /><Text type="supporting">{c.slug} · {t(`ui.company_role.${c.role}`)}</Text></VStack>
          <Text type="label">{money(subs.find((s) => s.company_id === c.id)?.balance_minor ?? 0)}</Text>
        </HStack>)}
      </VStack></Card>
    </Grid>
    <ErrorBanner error={cards.error ?? companies.error ?? bal.error} />
  </VStack>;
}
