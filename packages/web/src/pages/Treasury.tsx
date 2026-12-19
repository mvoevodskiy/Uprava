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
import { fmtRub, llmRubEstimate } from './Companies';
import { CompanyLink } from '../components/EntityNav';
import { useI18n } from '../i18n';
import { ErrorBanner, PageHead, StatusBadge, canBank, isOwnerRole, roleOf, seesHolding, useAction, useApp, useLoad, useFmtDate } from '../ui';

/** System subaccounts are stored with Russian names; show them in the viewer's language. */
const SYSTEM_NAMES: Record<string, string> = {
  'Касса холдинга': 'ui.account_name.holding_cash',
  'Фонд развития': 'ui.account_name.development_fund',
  'К выплате владельцу': 'ui.account_name.owner_payable',
  'Расчёты с Т-Банком': 'ui.account_name.psp_clearing',
  'Внешние расходы': 'ui.account_name.external_expense',
};

export function Treasury() {
  const fmtDate = useFmtDate();
  const { t, money } = useI18n(); const { me } = useApp();
  const owner = isOwnerRole(me);
  const bank = canBank(me);
  const holding = seesHolding(me);
  const dev = !!me.devMode;
  const bal = useLoad<{ items: any[]; balanced: boolean }>('treasury/balances');
  const ledger = useLoad<{ items: any[] }>(holding ? 'treasury/ledger' : null);
  const invoices = useLoad<{ items: any[] }>('treasury/invoices');
  const companies = useLoad<{ items: any[] }>('companies');
  const seesLlmCosts = ['owner', 'accountant', 'director', 'auditor'].includes(roleOf(me));
  const llm = useLoad<{ items: any[]; total: any }>(seesLlmCosts ? 'treasury/llm-costs' : null);
  const inis = useLoad<{ items: any[] }>('initiatives');
  const act = useAction();
  const [hook, setHook] = useState<any>(null);
  const [elig, setElig] = useState<any>(null);
  const [f, setF] = useState({ companyId: '', amount: '', description: '' });
  const accName = (b: any) => {
    const key = SYSTEM_NAMES[String(b.name ?? '').trim()];
    if (key) return t(key);
    if (b.kind === 'company_subaccount' && String(b.name ?? '').startsWith('Субсчёт '))
      return t('ui.account_name.company_subaccount', { name: companies.data?.items.find((c) => c.id === b.company_id)?.name ?? String(b.name).slice('Субсчёт '.length) });
    return b.name ?? String(b.id).slice(0, 8);
  };
  const accById = (id: string) => { const b = bal.data?.items.find((x) => x.id === id); return b ? accName(b) : id.slice(0, 8); };
  const reloadAll = () => { bal.reload(); ledger.reload(); invoices.reload(); };
  const simulate = (invoiceId: string, tamper = false) => act.run(async () => { setHook(await api('POST', 'treasury/webhooks/tbank/simulate', { invoiceId, status: 'CONFIRMED', tamper })); reloadAll(); });
  const createInvoice = () => act.run(async () => {
    const ini = inis.data?.items.find((i) => i.company_id === f.companyId);
    await api('POST', 'treasury/invoices', { companyId: f.companyId, initiativeId: ini?.id, amountMinor: Math.round(Number(f.amount.replace(/[\s,]/g, '')) * 100), description: f.description || 'Invoice', idempotencyKey: `web-${Date.now()}` });
    invoices.reload();
  });
  const checkPayout = (tx: string) => act.run(async () => setElig({ tx, ...(await api('GET', `treasury/payouts/eligibility?transactionId=${encodeURIComponent(tx)}`)) }));
  return <VStack gap={4}>
    <PageHead title={t('ui.treasury.title')} subtitle={t('ui.treasury.subtitle')} actions={bal.data && <Badge label={bal.data.balanced ? t('ui.treasury.balanced') : t('ui.treasury.unbalanced')} variant={bal.data.balanced ? 'success' : 'error'} />} />
    <Card padding={0}><Table idKey="id" data={bal.data?.items ?? []} columns={[
      { key: 'n', header: t('ui.treasury.account'), width: proportional(1.4), renderCell: (b: any) => <VStack gap={0}><HStack gap={2} vAlign="center"><Text type="label">{accName(b)}</Text>{b.company_archived && <Badge label={t('ui.companies.archived')} variant="warning" />}</HStack><Text type="supporting">{t(`ui.account.${b.kind}`)}</Text></VStack> },
      { key: 'b', header: t('ui.treasury.balance'), width: pixel(200), align: 'end', renderCell: (b: any) => <Text type="label">{money(b.balance_minor)}</Text> },
    ]} /></Card>
    {seesLlmCosts && <LlmCostsCard data={llm.data} error={llm.error} />}
    {owner && <PayoutCard ledger={ledger.data?.items ?? []} elig={elig} onCheck={checkPayout} busy={act.busy} fmtDate={fmtDate} />}
    {holding && <Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.treasury.ledger')}</Heading>
      <Table idKey="id" data={ledger.data?.items ?? []} columns={[
        { key: 'k', header: t('ui.treasury.tx'), width: proportional(1), renderCell: (x: any) => <VStack gap={0}><Text type="label">{t(`ui.tx_kind.${x.kind}`)}</Text><Text type="supporting">{fmtDate(x.created_at)}</Text></VStack> },
        { key: 'e', header: t('ui.treasury.entries'), width: proportional(2), renderCell: (x: any) => <VStack gap={0}>{(x.entries ?? []).map((e: any, i: number) => <HStack key={i} hAlign="between" gap={3}><Text type="supporting">{accById(e.account_id)}</Text><Text type="code" color={e.amount_minor < 0 ? 'secondary' : 'primary'}>{e.amount_minor > 0 ? '+' : ''}{money(e.amount_minor)}</Text></HStack>)}</VStack> },
        ...(owner ? [{ key: 'p', header: '', width: pixel(140), renderCell: (x: any) => <Button label={t('ui.treasury.check_payout')} size="sm" variant="ghost" onClick={() => void checkPayout(x.id)} /> }] : []),
      ]} />
    </VStack></Card>}
    <Grid columns={2} gap={4} className="g-2">
      <Card padding={5}><VStack gap={3}><Heading level={3}>{t(dev ? 'ui.treasury.invoices' : 'ui.treasury.invoices_plain')}</Heading>
        {invoices.data?.items.map((i) => <HStack key={i.id} hAlign="between" vAlign="center" gap={2}>
          <VStack gap={0}><Text type="label">{money(i.amount_minor)}</Text><Text type="supporting">{i.order_id} · {companies.data?.items.find((c) => c.id === i.company_id)?.name}</Text></VStack>
          <HStack gap={2} vAlign="center"><StatusBadge status={i.status} />{dev && bank && <><Button label={t('ui.treasury.send_webhook')} size="sm" variant="secondary" onClick={() => void simulate(i.id)} data-testid="webhook" /><Button label={t('ui.treasury.forged')} size="sm" variant="ghost" onClick={() => void simulate(i.id, true)} /></>}</HStack>
        </HStack>)}
        {dev && hook && <Banner status={hook.status === 200 ? 'success' : 'error'} title={t('ui.treasury.webhook_result', { status: hook.status, response: hook.response.slice(0, 80) })} description={<Text type="code">{JSON.stringify(hook.notification)}</Text>} />}
      </VStack></Card>
      {bank && <Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.treasury.new_invoice')}</Heading>
        <Selector label={t('ui.common.company')} value={f.companyId} onChange={(v: string) => setF({ ...f, companyId: v })} options={(companies.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }))} />
        <TextInput label={t('ui.treasury.amount_rub')} value={f.amount} onChange={(v) => setF({ ...f, amount: v })} />
        <TextInput label={t('ui.treasury.description')} value={f.description} onChange={(v) => setF({ ...f, description: v })} />
        <HStack hAlign="end"><Button label={t('ui.common.create')} variant="primary" onClick={() => void createInvoice()} /></HStack>
      </VStack></Card>}
    </Grid>
    <ErrorBanner error={act.error ?? bal.error} />
  </VStack>;
}

/** Explicit "Owner payout" card: pick a recent ledger transaction (or paste its ID) and check payout eligibility. */
function PayoutCard({ ledger, elig, onCheck, busy, fmtDate }: { ledger: any[]; elig: any; onCheck: (tx: string) => Promise<unknown>; busy: boolean; fmtDate: (v: any) => string }) {
  const { t, money } = useI18n();
  const [tx, setTx] = useState('');
  const [manual, setManual] = useState('');
  const credits = ledger.filter((x) => ['client_payment', 'internal_act'].includes(x.kind));
  const list = credits.length > 0 ? credits : ledger;
  const label = (x: any) => `${t(`ui.tx_kind.${x.kind}`)} · ${fmtDate(x.created_at)} · ${money(Math.max(0, ...(x.entries ?? []).map((e: any) => Number(e.amount_minor) || 0)))}`;
  const target = manual.trim() || tx;
  const chosen = ledger.find((x) => x.id === elig?.tx);
  return <Card padding={5}><VStack gap={3}>
    <Heading level={3}>{t('ui.treasury.payout_title')}</Heading>
    <Text type="supporting">{t('ui.treasury.payout_hint')}</Text>
    <Grid columns={2} gap={3} className="g-2">
      <Selector label={t('ui.treasury.payout_tx')} value={tx} onChange={(v: string) => { setTx(v); setManual(''); }} options={list.slice(0, 50).map((x) => ({ value: x.id, label: label(x) }))} placeholder={t('ui.treasury.payout_pick')} />
      <TextInput label={t('ui.treasury.payout_tx_id')} value={manual} onChange={setManual} isOptional placeholder="00000000-0000-0000-0000-000000000000" />
    </Grid>
    <HStack hAlign="end"><Button label={t('ui.treasury.payout_check')} variant="primary" isDisabled={!target} isLoading={busy} onClick={() => void onCheck(target)} data-testid="payout-check" /></HStack>
    {elig && <Banner status={elig.eligible ? 'success' : 'warning'}
      title={elig.eligible ? t('ui.treasury.payout_ok') : t('ui.treasury.payout_no', { reason: t(`ui.payout_reason.${elig.reason}`) })}
      description={<VStack gap={1}>
        {elig.eligible && elig.shareMinor != null && <Text type="supporting">{t('ui.treasury.payout_amount', { amount: money(elig.shareMinor) })}</Text>}
        <Text type="supporting">{chosen ? label(chosen) : String(elig.tx)}</Text>
      </VStack>} />}
  </VStack></Card>;
}

/** Spend of AI agents: tokens and estimated model cost per company, plus totals. Read-only. */
function LlmCostsCard({ data, error }: { data?: { items: any[]; total: any }; error: any }) {
  const { t } = useI18n();
  const num = (v: unknown) => Number(v ?? 0).toLocaleString('ru-RU');
  // Ruble estimate by the grok-4.7 tariff (8,34 ₽ / 1M input and 25,01 ₽ / 1M output tokens), shown next to USD.
  const rub = (x: any) => t('ui.treasury.llm_rub', { rub: fmtRub(llmRubEstimate(x)) });
  const usd = (micros: unknown) => t('ui.treasury.llm_usd', { usd: (Number(micros ?? 0) / 1_000_000).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) });
  const items = data?.items ?? [];
  const rows = data && items.length > 0 ? [...items, { ...(data.total ?? {}), companyId: '__total__', companyName: t('ui.treasury.llm_total'), isTotal: true }] : items;
  return <Card padding={5} data-testid="treasury-llm-costs"><VStack gap={3}>
    <Heading level={3}>{t('ui.treasury.llm_title')}</Heading>
    <Text type="supporting">{t('ui.treasury.llm_hint')}</Text>
    <Text type="supporting">{t('ui.treasury.llm_rub_hint')}</Text>
    <ErrorBanner error={error} />
    {data && items.length === 0 ? <Text type="supporting">{t('ui.treasury.llm_empty')}</Text> : <Table idKey="companyId" data={rows} columns={[
      { key: 'c', header: t('ui.treasury.llm_company'), width: proportional(1.6), renderCell: (x: any) => x.isTotal ? <Text type="label">{x.companyName}</Text> : (x.companyId ? <CompanyLink id={x.companyId} name={x.companyName || x.companyId} tab="finance" /> : <Text type="body">{x.companyName || '—'}</Text>) },
      { key: 'r', header: t('ui.treasury.llm_runs'), width: pixel(110), align: 'end', renderCell: (x: any) => <Text type={x.isTotal ? 'label' : 'body'}>{num(x.runs)}</Text> },
      { key: 'i', header: t('ui.treasury.llm_in'), width: pixel(160), align: 'end', renderCell: (x: any) => <Text type={x.isTotal ? 'label' : 'body'}>{num(x.inputTokens)}</Text> },
      { key: 'o', header: t('ui.treasury.llm_out'), width: pixel(160), align: 'end', renderCell: (x: any) => <Text type={x.isTotal ? 'label' : 'body'}>{num(x.outputTokens)}</Text> },
      { key: 'u', header: t('ui.treasury.llm_cost'), width: pixel(180), align: 'end', renderCell: (x: any) => <VStack gap={0} hAlign="end"><Text type={x.isTotal ? 'label' : 'body'}>{usd(x.usdMicros)}</Text><Text type="supporting" data-testid={`llm-rub-${x.companyId}`}>≈ {rub(x)}</Text></VStack> },
    ]} />}
  </VStack></Card>;
}
