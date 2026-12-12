import { useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, PageHead, StatusBadge, useAction, useApp, useLoad , useFmtDate } from '../ui';

export function Treasury() {
  const fmtDate = useFmtDate();
  const { t, money, locale } = useI18n(); const { isOwner } = useApp();
  const bal = useLoad<{ items: any[]; balanced: boolean }>('treasury/balances');
  const ledger = useLoad<{ items: any[] }>(isOwner ? 'treasury/ledger' : null);
  const invoices = useLoad<{ items: any[] }>('treasury/invoices');
  const companies = useLoad<{ items: any[] }>('companies');
  const inis = useLoad<{ items: any[] }>('initiatives');
  const act = useAction();
  const [hook, setHook] = useState<any>(null);
  const [elig, setElig] = useState<any>(null);
  const [f, setF] = useState({ companyId: '', amount: '', description: '' });
  const accName = (id: string) => bal.data?.items.find((b) => b.id === id)?.name ?? id.slice(0, 8);
  const reloadAll = () => { bal.reload(); ledger.reload(); invoices.reload(); };
  const simulate = (invoiceId: string, tamper = false) => act.run(async () => { setHook(await api('POST', 'treasury/webhooks/tbank/simulate', { invoiceId, status: 'CONFIRMED', tamper })); reloadAll(); });
  const createInvoice = () => act.run(async () => {
    const ini = inis.data?.items.find((i) => i.company_id === f.companyId);
    await api('POST', 'treasury/invoices', { companyId: f.companyId, initiativeId: ini?.id, amountMinor: Math.round(Number(f.amount.replace(/[\s,]/g, '')) * 100), description: f.description || 'Invoice', idempotencyKey: `web-${Date.now()}` });
    invoices.reload();
  });
  return <VStack gap={4}>
    <PageHead title={t('ui.treasury.title')} subtitle={t('ui.treasury.subtitle')} actions={bal.data && <Badge label={bal.data.balanced ? t('ui.treasury.balanced') : t('ui.treasury.unbalanced')} variant={bal.data.balanced ? 'success' : 'error'} />} />
    <Card padding={0}><Table idKey="id" data={bal.data?.items ?? []} columns={[
      { key: 'n', header: t('ui.treasury.account'), width: proportional(1.4), renderCell: (b: any) => <VStack gap={0}><Text type="label">{b.name}</Text><Text type="supporting">{t(`ui.account.${b.kind}`)}</Text></VStack> },
      { key: 'b', header: t('ui.treasury.balance'), width: pixel(200), align: 'end', renderCell: (b: any) => <Text type="label">{money(b.balance_minor)}</Text> },
    ]} /></Card>
    {isOwner && <Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.treasury.ledger')}</Heading>
      <Table idKey="id" data={ledger.data?.items ?? []} columns={[
        { key: 'k', header: t('ui.treasury.tx'), width: proportional(1), renderCell: (x: any) => <VStack gap={0}><Text type="label">{t(`ui.tx_kind.${x.kind}`)}</Text><Text type="supporting">{fmtDate(x.created_at)}</Text></VStack> },
        { key: 'e', header: t('ui.treasury.entries'), width: proportional(2), renderCell: (x: any) => <VStack gap={0}>{(x.entries ?? []).map((e: any, i: number) => <HStack key={i} hAlign="between" gap={3}><Text type="supporting">{accName(e.account_id)}</Text><Text type="code" color={e.amount_minor < 0 ? 'secondary' : 'primary'}>{e.amount_minor > 0 ? '+' : ''}{money(e.amount_minor)}</Text></HStack>)}</VStack> },
        { key: 'p', header: '', width: pixel(140), renderCell: (x: any) => <Button label={t('ui.treasury.check_payout')} size="sm" variant="ghost" onClick={() => void act.run(async () => setElig({ tx: x.id, ...(await api('GET', `treasury/payouts/eligibility?transactionId=${x.id}`)) }))} /> },
      ]} />
      {elig && <Banner status={elig.eligible ? 'success' : 'info'} title={elig.eligible ? t('ui.treasury.payout_ok') : t('ui.treasury.payout_no', { reason: t(`ui.payout_reason.${elig.reason}`) })} />}
    </VStack></Card>}
    <Grid columns={2} gap={4} className="g-2">
      <Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.treasury.invoices')}</Heading>
        {invoices.data?.items.map((i) => <HStack key={i.id} hAlign="between" vAlign="center" gap={2}>
          <VStack gap={0}><Text type="label">{money(i.amount_minor)}</Text><Text type="supporting">{i.order_id} · {companies.data?.items.find((c) => c.id === i.company_id)?.name}</Text></VStack>
          <HStack gap={2} vAlign="center"><StatusBadge status={i.status} />{isOwner && <><Button label={t('ui.treasury.send_webhook')} size="sm" variant="secondary" onClick={() => void simulate(i.id)} data-testid="webhook" /><Button label={t('ui.treasury.forged')} size="sm" variant="ghost" onClick={() => void simulate(i.id, true)} /></>}</HStack>
        </HStack>)}
        {hook && <Banner status={hook.status === 200 ? 'success' : 'error'} title={t('ui.treasury.webhook_result', { status: hook.status, response: hook.response.slice(0, 80) })} description={<Text type="code">{JSON.stringify(hook.notification)}</Text>} />}
      </VStack></Card>
      {isOwner && <Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.treasury.new_invoice')}</Heading>
        <Selector label={t('ui.common.company')} value={f.companyId} onChange={(v: string) => setF({ ...f, companyId: v })} options={(companies.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }))} />
        <TextInput label={t('ui.treasury.amount_rub')} value={f.amount} onChange={(v) => setF({ ...f, amount: v })} />
        <TextInput label={t('ui.treasury.description')} value={f.description} onChange={(v) => setF({ ...f, description: v })} />
        <HStack hAlign="end"><Button label={t('ui.common.create')} variant="primary" onClick={() => void createInvoice()} /></HStack>
      </VStack></Card>}
    </Grid>
    <ErrorBanner error={act.error ?? bal.error} />
  </VStack>;
}
