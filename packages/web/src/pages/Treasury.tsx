import { useMemo, useState } from 'react';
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
import { fmtRub } from './Companies';
import { AgentLink, CompanyLink, RunLink, TaskLink } from '../components/EntityNav';
import { useI18n } from '../i18n';
import { ErrorBanner, PageHead, StatusBadge, canBank, isOwnerRole, roleOf, seesHolding, useAction, useApp, useLoad, useFmtDate } from '../ui';

const SYSTEM_NAMES: Record<string, string> = {
  'Касса холдинга': 'ui.account_name.holding_cash',
  'Фонд развития': 'ui.account_name.development_fund',
  'К выплате владельцу': 'ui.account_name.owner_payable',
  'Расчёты с Т-Банком': 'ui.account_name.psp_clearing',
  'Внешние расходы': 'ui.account_name.external_expense',
};

const fmtInt = (n: number) => Math.round(Number(n) || 0).toLocaleString('ru-RU');
const fmtTokens = (i: number, c: number, o: number, r: number) =>
  `${fmtInt(i)} / ${fmtInt(c)} / ${fmtInt(o)} / ${fmtInt(r)}`;

type KassaTab = 'overview' | 'operations' | 'limits' | 'holding';
type BreakdownMode = 'company' | 'agent' | 'model' | 'task';

export function Treasury() {
  const fmtDate = useFmtDate();
  const { t, money } = useI18n();
  const { me, navPath } = useApp();
  const owner = isOwnerRole(me);
  const bank = canBank(me);
  const holding = seesHolding(me);
  const dev = !!me.devMode;
  const role = roleOf(me);
  const seesKassa = ['owner', 'accountant', 'director', 'auditor'].includes(role);
  const canEditFinance = ['owner', 'accountant'].includes(role);

  const [tab, setTab] = useState<KassaTab>('overview');
  const [granularity, setGranularity] = useState<'hour' | 'day'>('hour');
  const [breakdown, setBreakdown] = useState<BreakdownMode>('company');

  // Operations filter state
  const [fCompany, setFCompany] = useState('');
  const [fAgent, setFAgent] = useState('');
  const [fModel, setFModel] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fFrom, setFFrom] = useState('');
  const [fTo, setFTo] = useState('');

  const opsQuery = useMemo(() => {
    const qs = new URLSearchParams();
    if (fCompany) qs.set('companyId', fCompany);
    if (fAgent) qs.set('agentId', fAgent);
    if (fModel) qs.set('model', fModel);
    if (fStatus) qs.set('status', fStatus);
    if (fFrom && /^\d{4}-\d{2}-\d{2}$/.test(fFrom.trim())) qs.set('from', new Date(fFrom.trim()).toISOString());
    if (fTo && /^\d{4}-\d{2}-\d{2}$/.test(fTo.trim())) qs.set('to', new Date(fTo.trim() + 'T23:59:59.999Z').toISOString());
    qs.set('limit', '150');
    const s = qs.toString();
    return s ? `kassa/operations?${s}` : 'kassa/operations';
  }, [fCompany, fAgent, fModel, fStatus, fFrom, fTo]);

  const overview = useLoad<any>(seesKassa ? `kassa/overview?granularity=${granularity}` : null, [granularity]);
  const operations = useLoad<{ items: any[]; total: number }>(seesKassa && tab === 'operations' ? opsQuery : null, [opsQuery, tab]);
  const companies = useLoad<{ items: any[] }>('companies');
  const bal = useLoad<{ items: any[]; balanced: boolean }>(tab === 'holding' ? 'treasury/balances' : null, [tab]);
  const ledger = useLoad<{ items: any[] }>(tab === 'holding' && holding ? 'treasury/ledger' : null, [tab]);
  const invoices = useLoad<{ items: any[] }>(tab === 'holding' ? 'treasury/invoices' : null, [tab]);
  const inis = useLoad<{ items: any[] }>(tab === 'holding' ? 'initiatives' : null, [tab]);

  const act = useAction();

  // Provider top-up / reconciliation inline panel state
  const [ledgerMode, setLedgerMode] = useState<null | 'topup' | 'reconciliation'>(null);
  const [ledgerAmount, setLedgerAmount] = useState('');
  const [ledgerNote, setLedgerNote] = useState('');

  // Tariff & FX editor state (owner only)
  const [editTariffs, setEditTariffs] = useState(false);
  const [tPattern, setTPattern] = useState('grok-4.7');
  const [tDisplay, setTDisplay] = useState('Grok 4.7');
  const [tCurrency, setTCurrency] = useState<'RUB' | 'USD'>('RUB');
  const [tIn, setTIn] = useState('8.34');
  const [tCache, setTCache] = useState('4.17');
  const [tOut, setTOut] = useState('25.01');
  const [tReason, setTReason] = useState('25.01');
  const [tUsdRate, setTUsdRate] = useState('');

  // Spending limit form state
  const [lScopeType, setLScopeType] = useState<'holding' | 'company' | 'agent'>('company');
  const [lScopeId, setLScopeId] = useState('');
  const [lPeriod, setLPeriod] = useState<'daily' | 'monthly'>('daily');
  const [lSoft, setLSoft] = useState('500');
  const [lHard, setLHard] = useState('1000');

  // Holding tab state
  const [hook, setHook] = useState<any>(null);
  const [elig, setElig] = useState<any>(null);
  const [invForm, setInvForm] = useState({ companyId: '', amount: '', description: '' });

  const kpi = overview.data?.kpi;
  const byCompany: any[] = overview.data?.byCompany ?? [];
  const byAgent: any[] = overview.data?.byAgent ?? [];
  const byModel: any[] = overview.data?.byModel ?? [];
  const byTask: any[] = overview.data?.byTask ?? [];
  const series: any[] = overview.data?.series ?? [];
  const tariffs: any[] = overview.data?.tariffs ?? [];
  const fx = overview.data?.fx;
  const limits: any[] = overview.data?.limits ?? [];
  const providerLedger: any[] = overview.data?.providerLedger ?? [];

  const companyList = companies.data?.items ?? [];
  const agentOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const a of byAgent) if (a.agentId) seen.set(a.agentId, `${a.agentName} (${a.companyName})`);
    return [...seen.entries()].map(([value, label]) => ({ value, label }));
  }, [byAgent]);

  const modelOptions = useMemo(() => {
    const set = new Set<string>();
    for (const m of byModel) if (m.model) set.add(m.model);
    for (const tf of tariffs) if (tf.modelPattern && tf.modelPattern !== 'default') set.add(tf.modelPattern);
    return [...set].sort().map((m) => ({ value: m, label: m }));
  }, [byModel, tariffs]);

  const refreshAll = () => {
    overview.reload();
    if (tab === 'operations') operations.reload();
    if (tab === 'holding') {
      bal.reload();
      ledger.reload();
      invoices.reload();
    }
  };

  const submitLedgerEntry = () => {
    const rubVal = Number(ledgerAmount.replace(',', '.'));
    if (!Number.isFinite(rubVal)) return;
    const minor = Math.round(rubVal * 100);
    void act.run(async () => {
      await api('POST', 'kassa/ledger', {
        entryType: ledgerMode,
        ...(ledgerMode === 'reconciliation' ? { actualBalanceMinor: minor } : { amountMinor: minor }),
        note: ledgerNote,
      });
      setLedgerMode(null);
      setLedgerAmount('');
      setLedgerNote('');
      refreshAll();
    });
  };

  const submitTariff = () => {
    void act.run(async () => {
      await api('PUT', 'kassa/tariffs', {
        modelPattern: tPattern.trim(),
        displayName: tDisplay.trim() || tPattern.trim(),
        currency: tCurrency,
        inputPer1M: Number(tIn.replace(',', '.')),
        cachedInputPer1M: Number(tCache.replace(',', '.')),
        outputPer1M: Number(tOut.replace(',', '.')),
        reasoningPer1M: Number(tReason.replace(',', '.')),
        ...(tUsdRate.trim() ? { usdToRub: Number(tUsdRate.replace(',', '.')) } : {}),
      });
      setEditTariffs(false);
      refreshAll();
    });
  };

  const submitLimit = () => {
    const soft = Math.round(Number(lSoft.replace(',', '.')) * 100);
    const hard = Math.round(Number(lHard.replace(',', '.')) * 100);
    if (!Number.isFinite(soft) || !Number.isFinite(hard)) return;
    void act.run(async () => {
      await api('PUT', 'kassa/limits', {
        scopeType: lScopeType,
        scopeId: lScopeType === 'holding' ? null : lScopeId || null,
        period: lPeriod,
        softLimitMinor: soft,
        hardLimitMinor: hard,
      });
      refreshAll();
    });
  };

  const downloadCsv = () => {
    void act.run(async () => {
      const path = opsQuery.replace(/^kassa\/operations/, 'kassa/operations.csv');
      const csv = await api<string>('GET', path, undefined, { text: true });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'kassa-operations.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });
  };

  const statusBadge = (status: string, httpStatus?: number | null) => {
    const label = t(`ui.kassa.status.${status}`) + (httpStatus && httpStatus >= 400 ? ` (${httpStatus})` : '');
    const variant = status === 'success' ? 'success' : status === 'failed' ? 'error' : 'warning';
    return <Badge variant={variant} label={label} />;
  };

  const limitBadge = (state: string) => {
    const variant = state === 'exceeded' ? 'error' : state === 'warning' ? 'warning' : 'success';
    return <Badge variant={variant} label={t(`ui.kassa.limits.state.${state}`)} />;
  };

  const maxBarRub = Math.max(1, ...series.map((s) => Number(s.rubMinor) || 0));

  const formatBucket = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return granularity === 'day'
      ? d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Moscow' })
      : d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
  };

  const accName = (b: any) => {
    const key = SYSTEM_NAMES[String(b.name ?? '').trim()];
    if (key) return t(key);
    if (b.kind === 'company_subaccount' && String(b.name ?? '').startsWith('Субсчёт ')) {
      return t('ui.account_name.company_subaccount', {
        name: companyList.find((c: any) => c.id === b.company_id)?.name ?? String(b.name).slice('Субсчёт '.length),
      });
    }
    return b.name ?? String(b.id).slice(0, 8);
  };
  const accById = (id: string) => {
    const b = bal.data?.items.find((x: any) => x.id === id);
    return b ? accName(b) : id.slice(0, 8);
  };
  const simulate = (invoiceId: string, tamper = false) => act.run(async () => {
    setHook(await api('POST', 'treasury/webhooks/tbank/simulate', { invoiceId, status: 'CONFIRMED', tamper }));
    refreshAll();
  });
  const createInvoice = () => act.run(async () => {
    const ini = inis.data?.items.find((i: any) => i.company_id === invForm.companyId);
    await api('POST', 'treasury/invoices', {
      companyId: invForm.companyId,
      initiativeId: ini?.id,
      amountMinor: Math.round(Number(invForm.amount.replace(/[\s,]/g, '')) * 100),
      description: invForm.description || 'Invoice',
      idempotencyKey: `web-${Date.now()}`,
    });
    invoices.reload();
  });
  const checkPayout = (tx: string) => act.run(async () => {
    setElig({ tx, ...(await api('GET', `treasury/payouts/eligibility?transactionId=${encodeURIComponent(tx)}`)) });
  });

  return (
    <VStack gap={5} data-testid="kassa-page">
      <PageHead
        title={t('ui.nav.treasury')}
        subtitle={t('ui.kassa.subtitle')}
        actions={
          <HStack gap={2} wrap="wrap">
            {canEditFinance && (
              <>
                <Button
                  label={t('ui.kassa.kpi.topup')}
                  variant="secondary"
                  size="sm"
                  onClick={() => { setLedgerMode('topup'); setLedgerAmount(''); setLedgerNote(''); }}
                />
                <Button
                  label={t('ui.kassa.kpi.reconcile')}
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setLedgerMode('reconciliation');
                    setLedgerAmount(kpi ? String((kpi.balanceMinor / 100).toFixed(2)) : '');
                    setLedgerNote('');
                  }}
                />
              </>
            )}
            <Button label={t('ui.common.refresh')} variant="secondary" size="sm" onClick={refreshAll} />
          </HStack>
        }
      />

      <ErrorBanner error={overview.error ?? act.error} />

      {/* Inline top-up / provider balance reconciliation panel */}
      {ledgerMode && (
        <Card padding={4} data-testid="kassa-ledger-form">
          <VStack gap={3}>
            <Heading level={3}>
              {ledgerMode === 'topup' ? t('ui.kassa.ledger.topup_title') : t('ui.kassa.ledger.reconcile_title')}
            </Heading>
            <HStack gap={3} wrap="wrap" vAlign="end">
              <div style={{ minWidth: 220 }}>
                <TextInput
                  label={ledgerMode === 'topup' ? t('ui.kassa.ledger.amount_rub') : t('ui.kassa.ledger.actual_balance_rub')}
                  value={ledgerAmount}
                  onChange={setLedgerAmount}
                />
              </div>
              <div style={{ minWidth: 280, flex: 1 }}>
                <TextInput label={t('ui.kassa.ledger.note')} value={ledgerNote} onChange={setLedgerNote} isOptional />
              </div>
              <Button label={t('ui.kassa.ledger.save')} variant="primary" isDisabled={act.busy} onClick={submitLedgerEntry} />
              <Button label={t('ui.kassa.ledger.cancel')} variant="secondary" onClick={() => setLedgerMode(null)} />
            </HStack>
          </VStack>
        </Card>
      )}

      {/* Top KPI Row */}
      {seesKassa && kpi && (
        <Grid columns={{ minWidth: 220 }} gap={4} data-testid="kassa-kpi-grid">
          <Card padding={4}>
            <VStack gap={1}>
              <Text type="supporting">{t('ui.kassa.kpi.balance')}</Text>
              <Heading level={2} data-testid="kassa-balance-value">{fmtRub(kpi.balanceMinor)}</Heading>
              <Text type="supporting">
                {kpi.projectedDaysRemaining !== null
                  ? t('ui.kassa.kpi.days_left', { days: kpi.projectedDaysRemaining })
                  : t('ui.kassa.kpi.no_burn')}
              </Text>
            </VStack>
          </Card>

          <Card padding={4}>
            <VStack gap={1}>
              <Text type="supporting">{t('ui.kassa.kpi.spend_24h')}</Text>
              <Heading level={2}>{fmtRub(kpi.spend24hMinor)}</Heading>
              <HStack gap={2} wrap="wrap" vAlign="center">
                <Text type="supporting">{t('ui.kassa.kpi.today', { amount: fmtRub(kpi.spendTodayMinor) })}</Text>
                {kpi.failedCalls24h > 0 && (
                  <Badge variant="error" label={t('ui.kassa.kpi.failed_24h', { count: kpi.failedCalls24h })} />
                )}
              </HStack>
            </VStack>
          </Card>

          <Card padding={4}>
            <VStack gap={1}>
              <Text type="supporting">{t('ui.kassa.kpi.spend_period')}</Text>
              <Heading level={2}>{fmtRub(kpi.spend7dMinor)}</Heading>
              <Text type="supporting">
                {t('ui.kassa.kpi.spend_30d', { amount: fmtRub(kpi.spend30dMinor), all: fmtRub(kpi.spendAllTimeMinor) })}
              </Text>
            </VStack>
          </Card>

          <Card padding={4}>
            <VStack gap={1}>
              <Text type="supporting">{t('ui.kassa.kpi.burn_rate')}</Text>
              <Heading level={2}>{t('ui.kassa.kpi.per_day', { amount: fmtRub(kpi.burnRateDailyMinor) })}</Heading>
              <Text type="supporting">
                {t('ui.kassa.kpi.calls_summary', { total: fmtInt(kpi.callsAllTime), failed: fmtInt(kpi.failedCallsAllTime) })}
              </Text>
            </VStack>
          </Card>
        </Grid>
      )}

      {seesKassa && kpi && kpi.unattributedRuns > 0 && (
        <Banner status="warning" title={t('ui.kassa.unattributed_warn', { count: kpi.unattributedRuns })} />
      )}

      {/* Navigation Tabs */}
      <HStack gap={2} wrap="wrap" data-testid="kassa-tabs">
        {(['overview', 'operations', 'limits', 'holding'] as KassaTab[]).map((k) => (
          <Button
            key={k}
            label={t(`ui.kassa.tab.${k}`)}
            variant={tab === k ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setTab(k)}
          />
        ))}
      </HStack>

      {/* TAB 1: OVERVIEW & ANALYTICS */}
      {tab === 'overview' && seesKassa && (
        <VStack gap={5}>
          {/* Time-series spend chart */}
          <Card padding={5} data-testid="kassa-series-card">
            <VStack gap={3}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={3}>{t('ui.kassa.series.title')}</Heading>
                <HStack gap={2}>
                  <Button label={t('ui.kassa.series.by_hour')} size="sm" variant={granularity === 'hour' ? 'primary' : 'secondary'} onClick={() => setGranularity('hour')} />
                  <Button label={t('ui.kassa.series.by_day')} size="sm" variant={granularity === 'day' ? 'primary' : 'secondary'} onClick={() => setGranularity('day')} />
                </HStack>
              </HStack>
              {series.length === 0 ? (
                <Text type="supporting">{t('ui.kassa.series.empty')}</Text>
              ) : (
                <div className="kassa-chart">
                  {series.map((pt) => {
                    const pct = Math.max(4, Math.round(((Number(pt.rubMinor) || 0) / maxBarRub) * 100));
                    const tip = `${formatBucket(pt.bucket)} — ${fmtRub(pt.rubMinor)} · ${fmtInt(pt.calls)} / ${fmtInt(pt.failedCalls)}`;
                    return (
                      <div key={pt.bucket} className="kassa-bar-col" title={tip}>
                        <div className={`kassa-bar${pt.failedCalls > 0 ? ' has-errors' : ''}`} style={{ height: `${pct}%` }} />
                        <span className="kassa-bar-label">{formatBucket(pt.bucket)}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </VStack>
          </Card>

          {/* Breakdowns (Company / Employee / Model / Task) */}
          <Card padding={5} data-testid="treasury-llm-costs">
            <VStack gap={3}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={3}>{t('ui.kassa.breakdown.title')}</Heading>
                <HStack gap={2} wrap="wrap">
                  {(['company', 'agent', 'model', 'task'] as BreakdownMode[]).map((m) => (
                    <Button
                      key={m}
                      label={t(`ui.kassa.breakdown.${m}`)}
                      size="sm"
                      variant={breakdown === m ? 'primary' : 'secondary'}
                      onClick={() => setBreakdown(m)}
                    />
                  ))}
                </HStack>
              </HStack>

              {breakdown === 'company' && (
                <Table
                  idKey="companyId"
                  data={byCompany.map((x, idx) => ({ ...x, companyId: x.companyId ?? `none-${idx}` }))}
                  columns={[
                    { key: 'c', header: t('ui.kassa.col.company'), width: proportional(1.6), renderCell: (x: any) => x.companyId && !String(x.companyId).startsWith('none-') ? <CompanyLink id={x.companyId} name={x.companyName} tab="finance" /> : <Text type="body">{x.companyName}</Text> },
                    { key: 'n', header: t('ui.kassa.col.calls'), width: pixel(90), align: 'end', renderCell: (x: any) => <Text type="body">{fmtInt(x.calls)}</Text> },
                    { key: 'f', header: t('ui.kassa.col.failed'), width: pixel(100), align: 'end', renderCell: (x: any) => x.failedCalls > 0 ? <Badge variant="error" label={fmtInt(x.failedCalls)} /> : <Text type="supporting">0</Text> },
                    { key: 'tok', header: t('ui.kassa.col.tokens'), width: proportional(1.5), align: 'end', renderCell: (x: any) => <Text type="supporting">{fmtTokens(x.inputTokens, x.cachedTokens, x.outputTokens, x.reasoningTokens)}</Text> },
                    { key: 'rub', header: t('ui.kassa.col.cost'), width: pixel(130), align: 'end', renderCell: (x: any) => <Text type="label" data-testid={`llm-rub-${x.companyId}`}>{fmtRub(x.rubMinor)}</Text> },
                  ]}
                />
              )}

              {breakdown === 'agent' && (
                <Table
                  idKey="key"
                  data={byAgent.map((x, idx) => ({ ...x, key: x.agentId ?? `none-${idx}` }))}
                  columns={[
                    { key: 'a', header: t('ui.kassa.col.employee'), width: proportional(1.5), renderCell: (x: any) => x.agentId && x.companyId ? <AgentLink companyId={x.companyId} agentId={x.agentId} name={x.agentName} /> : <Text type="body">{x.agentName}</Text> },
                    { key: 'c', header: t('ui.kassa.col.company'), width: proportional(1.2), renderCell: (x: any) => x.companyId ? <CompanyLink id={x.companyId} name={x.companyName} /> : <Text type="supporting">{x.companyName}</Text> },
                    { key: 'n', header: t('ui.kassa.col.calls'), width: pixel(80), align: 'end', renderCell: (x: any) => <Text type="body">{fmtInt(x.calls)}</Text> },
                    { key: 'f', header: t('ui.kassa.col.failed'), width: pixel(90), align: 'end', renderCell: (x: any) => x.failedCalls > 0 ? <Badge variant="error" label={fmtInt(x.failedCalls)} /> : <Text type="supporting">0</Text> },
                    { key: 'tok', header: t('ui.kassa.col.tokens'), width: proportional(1.4), align: 'end', renderCell: (x: any) => <Text type="supporting">{fmtTokens(x.inputTokens, x.cachedTokens, x.outputTokens, x.reasoningTokens)}</Text> },
                    { key: 'rub', header: t('ui.kassa.col.cost'), width: pixel(120), align: 'end', renderCell: (x: any) => <Text type="label">{fmtRub(x.rubMinor)}</Text> },
                  ]}
                />
              )}

              {breakdown === 'model' && (
                <Table
                  idKey="model"
                  data={byModel}
                  columns={[
                    { key: 'm', header: t('ui.kassa.col.model'), width: proportional(1.4), renderCell: (x: any) => <Text type="label">{x.model}</Text> },
                    { key: 'n', header: t('ui.kassa.col.calls'), width: pixel(90), align: 'end', renderCell: (x: any) => <Text type="body">{fmtInt(x.calls)}</Text> },
                    { key: 'f', header: t('ui.kassa.col.failed'), width: pixel(100), align: 'end', renderCell: (x: any) => x.failedCalls > 0 ? <Badge variant="error" label={fmtInt(x.failedCalls)} /> : <Text type="supporting">0</Text> },
                    { key: 'tok', header: t('ui.kassa.col.tokens'), width: proportional(1.6), align: 'end', renderCell: (x: any) => <Text type="supporting">{fmtTokens(x.inputTokens, x.cachedTokens, x.outputTokens, x.reasoningTokens)}</Text> },
                    { key: 'rub', header: t('ui.kassa.col.cost'), width: pixel(130), align: 'end', renderCell: (x: any) => <Text type="label">{fmtRub(x.rubMinor)}</Text> },
                  ]}
                />
              )}

              {breakdown === 'task' && (
                <Table
                  idKey="key"
                  data={byTask.map((x, idx) => ({ ...x, key: x.taskId ?? `notask-${idx}` }))}
                  columns={[
                    { key: 't', header: t('ui.kassa.col.task'), width: proportional(1.8), renderCell: (x: any) => x.taskId && x.companyId ? <TaskLink companyId={x.companyId} taskId={x.taskId} title={x.taskTitle} /> : <Text type="supporting">{x.taskTitle}</Text> },
                    { key: 'c', header: t('ui.kassa.col.company'), width: proportional(1.2), renderCell: (x: any) => x.companyId ? <CompanyLink id={x.companyId} name={x.companyName} /> : <Text type="supporting">{x.companyName}</Text> },
                    { key: 'n', header: t('ui.kassa.col.calls'), width: pixel(90), align: 'end', renderCell: (x: any) => <Text type="body">{fmtInt(x.calls)}</Text> },
                    { key: 'rub', header: t('ui.kassa.col.cost'), width: pixel(130), align: 'end', renderCell: (x: any) => <Text type="label">{fmtRub(x.rubMinor)}</Text> },
                  ]}
                />
              )}
            </VStack>
          </Card>

          {/* Explainability: How cost is calculated */}
          <Card padding={5} data-testid="kassa-explain-card">
            <VStack gap={3}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={3}>{t('ui.kassa.explain.title')}</Heading>
                {owner && (
                  <Button
                    label={t('ui.kassa.explain.edit_btn')}
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      if (!editTariffs && fx) setTUsdRate(String(fx.usdToRub));
                      setEditTariffs((v) => !v);
                    }}
                  />
                )}
              </HStack>
              <div className="kassa-formula">{t('ui.kassa.explain.formula')}</div>
              {fx && (
                <Text type="supporting">
                  {t('ui.kassa.explain.fx', { usd: fx.usdToRub, coef: fx.fxCoef, eff: fx.effectiveUsdToRub })}
                </Text>
              )}

              {editTariffs && owner && (
                <Card padding={4}>
                  <VStack gap={3}>
                    <Grid columns={{ minWidth: 180 }} gap={3}>
                      <TextInput label={t('ui.kassa.explain.model_pattern')} value={tPattern} onChange={setTPattern} />
                      <TextInput label={t('ui.kassa.explain.display_name')} value={tDisplay} onChange={setTDisplay} />
                      <Selector
                        label={t('ui.kassa.explain.currency')}
                        value={tCurrency}
                        onChange={(v: string) => setTCurrency(v === 'USD' ? 'USD' : 'RUB')}
                        options={[{ value: 'RUB', label: 'RUB' }, { value: 'USD', label: 'USD' }]}
                      />
                      <TextInput label={t('ui.kassa.explain.usd_rate')} value={tUsdRate} onChange={setTUsdRate} isOptional />
                      <TextInput label={t('ui.kassa.explain.in_1m')} value={tIn} onChange={setTIn} />
                      <TextInput label={t('ui.kassa.explain.cache_1m')} value={tCache} onChange={setTCache} />
                      <TextInput label={t('ui.kassa.explain.out_1m')} value={tOut} onChange={setTOut} />
                      <TextInput label={t('ui.kassa.explain.reason_1m')} value={tReason} onChange={setTReason} />
                    </Grid>
                    <HStack gap={2}>
                      <Button label={t('ui.kassa.explain.save')} variant="primary" size="sm" isDisabled={act.busy} onClick={submitTariff} />
                      <Button label={t('ui.kassa.ledger.cancel')} variant="secondary" size="sm" onClick={() => setEditTariffs(false)} />
                    </HStack>
                  </VStack>
                </Card>
              )}

              <Table
                idKey="id"
                data={tariffs}
                columns={[
                  { key: 'm', header: t('ui.kassa.col.model'), width: proportional(1.4), renderCell: (x: any) => <VStack gap={0}><Text type="label">{x.displayName}</Text><Text type="supporting">{x.modelPattern}</Text></VStack> },
                  { key: 'cur', header: t('ui.kassa.explain.currency'), width: pixel(80), renderCell: (x: any) => <Badge variant="neutral" label={x.currency} /> },
                  { key: 'in', header: t('ui.kassa.explain.in_1m'), width: pixel(110), align: 'end', renderCell: (x: any) => <Text type="body">{x.inputPer1M}</Text> },
                  { key: 'ca', header: t('ui.kassa.explain.cache_1m'), width: pixel(110), align: 'end', renderCell: (x: any) => <Text type="body">{x.cachedInputPer1M}</Text> },
                  { key: 'out', header: t('ui.kassa.explain.out_1m'), width: pixel(110), align: 'end', renderCell: (x: any) => <Text type="body">{x.outputPer1M}</Text> },
                  { key: 'rea', header: t('ui.kassa.explain.reason_1m'), width: pixel(120), align: 'end', renderCell: (x: any) => <Text type="body">{x.reasoningPer1M}</Text> },
                ]}
              />
            </VStack>
          </Card>
        </VStack>
      )}

      {/* TAB 2: OPERATIONS LEDGER & CSV EXPORT */}
      {tab === 'operations' && seesKassa && (
        <Card padding={5} data-testid="kassa-operations-card">
          <VStack gap={4}>
            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
              <VStack gap={0}>
                <Heading level={3}>{t('ui.kassa.ops.title')}</Heading>
                {operations.data && <Text type="supporting">{t('ui.kassa.ops.total', { total: operations.data.total })}</Text>}
              </VStack>
              <Button label={t('ui.kassa.ops.export_csv')} variant="secondary" size="sm" isDisabled={act.busy} onClick={downloadCsv} />
            </HStack>

            <Grid columns={{ minWidth: 165 }} gap={2}>
              <Selector
                label={t('ui.kassa.col.company')}
                value={fCompany}
                onChange={setFCompany}
                options={[{ value: '', label: t('ui.kassa.ops.filter_company') }, ...companyList.map((c: any) => ({ value: c.id, label: c.name }))]}
              />
              <Selector
                label={t('ui.kassa.col.employee')}
                value={fAgent}
                onChange={setFAgent}
                options={[{ value: '', label: t('ui.kassa.ops.filter_agent') }, ...agentOptions]}
              />
              <Selector
                label={t('ui.kassa.col.model')}
                value={fModel}
                onChange={setFModel}
                options={[{ value: '', label: t('ui.kassa.ops.filter_model') }, ...modelOptions]}
              />
              <Selector
                label={t('ui.kassa.col.status')}
                value={fStatus}
                onChange={setFStatus}
                options={[
                  { value: '', label: t('ui.kassa.ops.filter_status') },
                  { value: 'success', label: t('ui.kassa.status.success') },
                  { value: 'retry', label: t('ui.kassa.status.retry') },
                  { value: 'failed', label: t('ui.kassa.status.failed') },
                ]}
              />
              <TextInput label={t('ui.kassa.ops.from')} value={fFrom} onChange={setFFrom} placeholder="YYYY-MM-DD" isOptional />
              <TextInput label={t('ui.kassa.ops.to')} value={fTo} onChange={setFTo} placeholder="YYYY-MM-DD" isOptional />
            </Grid>

            {(fCompany || fAgent || fModel || fStatus || fFrom || fTo) && (
              <HStack gap={2}>
                <Button
                  label={t('ui.kassa.ops.reset')}
                  size="sm"
                  variant="secondary"
                  onClick={() => { setFCompany(''); setFAgent(''); setFModel(''); setFStatus(''); setFFrom(''); setFTo(''); }}
                />
              </HStack>
            )}

            <ErrorBanner error={operations.error} />
            {operations.data && operations.data.items.length === 0 ? (
              <Text type="supporting">{t('ui.kassa.ops.empty')}</Text>
            ) : (
              <Table
                idKey="id"
                data={operations.data?.items ?? []}
                columns={[
                  { key: 'ts', header: t('ui.kassa.col.time'), width: pixel(145), renderCell: (x: any) => <Text type="supporting">{fmtDate(x.createdAt)}</Text> },
                  { key: 'co', header: t('ui.kassa.col.company'), width: proportional(1.1), renderCell: (x: any) => x.companyId ? <CompanyLink id={x.companyId} name={x.companyName || x.companyId} /> : <Text type="supporting">—</Text> },
                  { key: 'ag', header: t('ui.kassa.col.employee'), width: proportional(1.1), renderCell: (x: any) => x.agentId && x.companyId ? <AgentLink companyId={x.companyId} agentId={x.agentId} name={x.agentName || x.agentId} /> : <Text type="supporting">{x.agentName || '—'}</Text> },
                  {
                    key: 'run',
                    header: t('ui.kassa.col.run'),
                    width: proportional(1.1),
                    renderCell: (x: any) => (
                      <VStack gap={0}>
                        {x.runId ? (
                          <RunLink runId={x.runId} label={x.runId} />
                        ) : <Text type="supporting">—</Text>}
                        {x.taskTitle && (x.taskId && x.companyId ? <TaskLink companyId={x.companyId} taskId={x.taskId} title={x.taskTitle}><Text type="supporting">{x.taskTitle}</Text></TaskLink> : <Text type="supporting">{x.taskTitle}</Text>)}
                      </VStack>
                    ),
                  },
                  { key: 'm', header: t('ui.kassa.col.model'), width: pixel(110), renderCell: (x: any) => <Text type="body">{x.model}</Text> },
                  { key: 'tok', header: t('ui.kassa.col.tokens'), width: proportional(1.3), align: 'end', renderCell: (x: any) => <Text type="supporting">{fmtTokens(x.inputTokens, x.cachedTokens, x.outputTokens, x.reasoningTokens)}</Text> },
                  { key: 'rub', header: t('ui.kassa.col.cost'), width: pixel(110), align: 'end', renderCell: (x: any) => <VStack gap={0} hAlign="end"><Text type="label">{fmtRub(x.rubMinor)}</Text>{x.durationMs ? <Text type="supporting">{(x.durationMs / 1000).toFixed(1)}s</Text> : null}</VStack> },
                  { key: 'st', header: t('ui.kassa.col.status'), width: pixel(135), renderCell: (x: any) => statusBadge(x.status, x.httpStatus) },
                ]}
              />
            )}
          </VStack>
        </Card>
      )}

      {/* TAB 3: BUDGETS & SPENDING LIMITS */}
      {tab === 'limits' && seesKassa && (
        <VStack gap={4} data-testid="kassa-limits-section">
          <Card padding={5}>
            <VStack gap={3}>
              <Heading level={3}>{t('ui.kassa.limits.title')}</Heading>
              <Text type="supporting">{t('ui.kassa.limits.hint')}</Text>

              {limits.length === 0 ? (
                <Text type="supporting">{t('ui.kassa.limits.empty')}</Text>
              ) : (
                <VStack gap={3}>
                  {limits.map((lim) => (
                    <Card key={lim.id} padding={4}>
                      <VStack gap={2}>
                        <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                          <HStack gap={2} vAlign="center">
                            <Text type="label">{lim.scopeName}</Text>
                            <Badge variant="neutral" label={t(`ui.kassa.limits.period_${lim.period}`)} />
                            {limitBadge(lim.state)}
                          </HStack>
                          <HStack gap={2} vAlign="center">
                            <Text type="label">
                              {fmtRub(lim.spentMinor)} / {fmtRub(lim.hardLimitMinor || lim.softLimitMinor)} ({lim.utilizationPct}%)
                            </Text>
                            {canEditFinance && (
                              <Button
                                label={t('ui.kassa.limits.delete')}
                                size="sm"
                                variant="secondary"
                                isDisabled={act.busy}
                                onClick={() => void act.run(async () => { await api('DELETE', `kassa/limits/${lim.id}`); refreshAll(); })}
                              />
                            )}
                          </HStack>
                        </HStack>
                        <div className="kassa-progress-track">
                          <div
                            className={`kassa-progress-fill ${lim.state}`}
                            style={{ width: `${Math.min(100, Math.max(2, lim.utilizationPct))}%` }}
                          />
                        </div>
                        <Text type="supporting">
                          {t('ui.kassa.limits.soft_rub')}: {fmtRub(lim.softLimitMinor)} · {t('ui.kassa.limits.hard_rub')}: {fmtRub(lim.hardLimitMinor)}
                        </Text>
                      </VStack>
                    </Card>
                  ))}
                </VStack>
              )}

              {canEditFinance && (
                <Card padding={4}>
                  <VStack gap={3}>
                    <Grid columns={{ minWidth: 180 }} gap={3}>
                      <Selector
                        label={t('ui.kassa.limits.scope_company')}
                        value={lScopeType}
                        onChange={(v: string) => { setLScopeType(v as any); setLScopeId(''); }}
                        options={[
                          { value: 'holding', label: t('ui.kassa.limits.scope_holding') },
                          { value: 'company', label: t('ui.kassa.limits.scope_company') },
                          { value: 'agent', label: t('ui.kassa.limits.scope_agent') },
                        ]}
                      />
                      {lScopeType === 'company' && (
                        <Selector
                          label={t('ui.kassa.col.company')}
                          value={lScopeId}
                          onChange={setLScopeId}
                          options={[{ value: '', label: '—' }, ...companyList.map((c: any) => ({ value: c.id, label: c.name }))]}
                        />
                      )}
                      {lScopeType === 'agent' && (
                        <Selector
                          label={t('ui.kassa.col.employee')}
                          value={lScopeId}
                          onChange={setLScopeId}
                          options={[{ value: '', label: '—' }, ...agentOptions]}
                        />
                      )}
                      <Selector
                        label={t('ui.kassa.limits.period_daily')}
                        value={lPeriod}
                        onChange={(v: string) => setLPeriod(v === 'monthly' ? 'monthly' : 'daily')}
                        options={[
                          { value: 'daily', label: t('ui.kassa.limits.period_daily') },
                          { value: 'monthly', label: t('ui.kassa.limits.period_monthly') },
                        ]}
                      />
                      <TextInput label={t('ui.kassa.limits.soft_rub')} value={lSoft} onChange={setLSoft} />
                      <TextInput label={t('ui.kassa.limits.hard_rub')} value={lHard} onChange={setLHard} />
                    </Grid>
                    <HStack>
                      <Button
                        label={t('ui.kassa.limits.save')}
                        variant="primary"
                        size="sm"
                        isDisabled={act.busy || (lScopeType !== 'holding' && !lScopeId)}
                        onClick={submitLimit}
                      />
                    </HStack>
                  </VStack>
                </Card>
              )}
            </VStack>
          </Card>
        </VStack>
      )}

      {/* TAB 4: HOLDING ACCOUNTS, PROVIDER LEDGER & LEGACY TREASURY */}
      {tab === 'holding' && (
        <VStack gap={5}>
          {/* Provider balance top-ups & reconciliations history */}
          <Card padding={5}>
            <VStack gap={3}>
              <Heading level={3}>{t('ui.kassa.ledger.history_title')}</Heading>
              {providerLedger.length === 0 ? (
                <Text type="supporting">{t('ui.kassa.ledger.empty')}</Text>
              ) : (
                <Table
                  idKey="id"
                  data={providerLedger}
                  columns={[
                    { key: 'd', header: t('ui.kassa.col.time'), width: pixel(155), renderCell: (x: any) => <Text type="supporting">{fmtDate(x.createdAt)}</Text> },
                    { key: 't', header: t('ui.kassa.col.status'), width: pixel(160), renderCell: (x: any) => <Badge variant={x.entryType === 'topup' ? 'success' : 'warning'} label={t(`ui.kassa.ledger.type.${x.entryType}`)} /> },
                    { key: 'a', header: t('ui.kassa.col.cost'), width: pixel(130), align: 'end', renderCell: (x: any) => <Text type="label">{fmtRub(x.amountMinor)}</Text> },
                    { key: 'b', header: t('ui.kassa.kpi.balance'), width: pixel(130), align: 'end', renderCell: (x: any) => <Text type="body">{x.balanceAfterMinor !== null ? fmtRub(x.balanceAfterMinor) : '—'}</Text> },
                    { key: 'n', header: t('ui.kassa.ledger.note'), width: proportional(1.8), renderCell: (x: any) => <Text type="supporting">{x.note || '—'}</Text> },
                  ]}
                />
              )}
            </VStack>
          </Card>

          <ErrorBanner error={bal.error} />
          {bal.data && <Banner status={bal.data.balanced ? 'success' : 'error'} title={t(bal.data.balanced ? 'ui.treasury.balanced' : 'ui.treasury.unbalanced')} />}

          <Card padding={0}>
            <Table
              idKey="id"
              data={bal.data?.items ?? []}
              columns={[
                { key: 'n', header: t('ui.treasury.account'), width: proportional(1.4), renderCell: (b: any) => <VStack gap={0}><HStack gap={2} vAlign="center"><Text type="label">{accName(b)}</Text>{b.company_archived && <Badge label={t('ui.companies.archived')} variant="warning" />}</HStack><Text type="supporting">{t(`ui.account.${b.kind}`)}</Text></VStack> },
                { key: 'b', header: t('ui.treasury.balance'), width: pixel(200), align: 'end', renderCell: (b: any) => <Text type="label">{money(b.balance_minor)}</Text> },
              ]}
            />
          </Card>

          {owner && <PayoutCard ledger={ledger.data?.items ?? []} elig={elig} onCheck={checkPayout} busy={act.busy} fmtDate={fmtDate} />}

          {holding && (
            <Card padding={5}>
              <VStack gap={3}>
                <Heading level={3}>{t('ui.treasury.ledger')}</Heading>
                <Table
                  idKey="id"
                  data={ledger.data?.items ?? []}
                  columns={[
                    { key: 'k', header: t('ui.treasury.tx'), width: proportional(1), renderCell: (x: any) => <VStack gap={0}><Text type="label">{t(`ui.tx_kind.${x.kind}`)}</Text><Text type="supporting">{fmtDate(x.created_at)}</Text></VStack> },
                    { key: 'e', header: t('ui.treasury.entries'), width: proportional(2), renderCell: (x: any) => <VStack gap={0}>{(x.entries ?? []).map((e: any, i: number) => <HStack key={i} hAlign="between" gap={3}><Text type="supporting">{accById(e.account_id)}</Text><Text type="code" color={e.amount_minor < 0 ? 'secondary' : 'primary'}>{e.amount_minor > 0 ? '+' : ''}{money(e.amount_minor)}</Text></HStack>)}</VStack> },
                    ...(owner ? [{ key: 'p', header: '', width: pixel(140), renderCell: (x: any) => <Button label={t('ui.treasury.check_payout')} size="sm" variant="ghost" onClick={() => void checkPayout(x.id)} /> }] : []),
                  ]}
                />
              </VStack>
            </Card>
          )}

          <Grid columns={2} gap={4} className="g-2">
            <Card padding={5}>
              <VStack gap={3}>
                <Heading level={3}>{t(dev ? 'ui.treasury.invoices' : 'ui.treasury.invoices_plain')}</Heading>
                {invoices.data?.items.map((i: any) => (
                  <HStack key={i.id} hAlign="between" vAlign="center" gap={2}>
                    <VStack gap={0}>
                      <Text type="label">{money(i.amount_minor)}</Text>
                      <Text type="supporting">{i.order_id} · {companyList.find((c: any) => c.id === i.company_id)?.name}</Text>
                    </VStack>
                    <HStack gap={2} vAlign="center">
                      <StatusBadge status={i.status} />
                      {dev && bank && (
                        <>
                          <Button label={t('ui.treasury.send_webhook')} size="sm" variant="secondary" onClick={() => void simulate(i.id)} data-testid="webhook" />
                          <Button label={t('ui.treasury.forged')} size="sm" variant="ghost" onClick={() => void simulate(i.id, true)} />
                        </>
                      )}
                    </HStack>
                  </HStack>
                ))}
                {dev && hook && (
                  <Banner
                    status={hook.status === 200 ? 'success' : 'error'}
                    title={t('ui.treasury.webhook_result', { status: hook.status, response: hook.response.slice(0, 80) })}
                    description={<Text type="code">{JSON.stringify(hook.notification)}</Text>}
                  />
                )}
              </VStack>
            </Card>

            {bank && (
              <Card padding={5}>
                <VStack gap={3}>
                  <Heading level={3}>{t('ui.treasury.new_invoice')}</Heading>
                  <Selector label={t('ui.common.company')} value={invForm.companyId} onChange={(v: string) => setInvForm({ ...invForm, companyId: v })} options={companyList.map((c: any) => ({ value: c.id, label: c.name }))} />
                  <TextInput label={t('ui.treasury.amount_rub')} value={invForm.amount} onChange={(v) => setInvForm({ ...invForm, amount: v })} />
                  <TextInput label={t('ui.treasury.description')} value={invForm.description} onChange={(v) => setInvForm({ ...invForm, description: v })} />
                  <HStack hAlign="end">
                    <Button label={t('ui.common.create')} variant="primary" onClick={() => void createInvoice()} />
                  </HStack>
                </VStack>
              </Card>
            )}
          </Grid>
        </VStack>
      )}
    </VStack>
  );
}

function PayoutCard({ ledger, elig, onCheck, busy, fmtDate }: { ledger: any[]; elig: any; onCheck: (tx: string) => Promise<unknown>; busy: boolean; fmtDate: (v: any) => string }) {
  const { t, money } = useI18n();
  const [tx, setTx] = useState('');
  const [manual, setManual] = useState('');
  const credits = ledger.filter((x) => ['client_payment', 'internal_act'].includes(x.kind));
  const list = credits.length > 0 ? credits : ledger;
  const label = (x: any) => `${t(`ui.tx_kind.${x.kind}`)} · ${fmtDate(x.created_at)} · ${money(Math.max(0, ...(x.entries ?? []).map((e: any) => Number(e.amount_minor) || 0)))}`;
  const target = manual.trim() || tx;
  const chosen = ledger.find((x) => x.id === elig?.tx);
  return (
    <Card padding={5}>
      <VStack gap={3}>
        <Heading level={3}>{t('ui.treasury.payout_title')}</Heading>
        <Text type="supporting">{t('ui.treasury.payout_hint')}</Text>
        <Grid columns={2} gap={3} className="g-2">
          <Selector label={t('ui.treasury.payout_tx')} value={tx} onChange={(v: string) => { setTx(v); setManual(''); }} options={list.slice(0, 50).map((x) => ({ value: x.id, label: label(x) }))} placeholder={t('ui.treasury.payout_pick')} />
          <TextInput label={t('ui.treasury.payout_tx_id')} value={manual} onChange={setManual} isOptional placeholder="00000000-0000-0000-0000-000000000000" />
        </Grid>
        <HStack hAlign="end">
          <Button label={t('ui.treasury.payout_check')} variant="primary" isDisabled={!target} isLoading={busy} onClick={() => void onCheck(target)} data-testid="payout-check" />
        </HStack>
        {elig && (
          <Banner
            status={elig.eligible ? 'success' : 'warning'}
            title={elig.eligible ? t('ui.treasury.payout_ok') : t('ui.treasury.payout_no', { reason: t(`ui.payout_reason.${elig.reason}`) })}
            description={
              <VStack gap={1}>
                {elig.eligible && elig.shareMinor != null && <Text type="supporting">{t('ui.treasury.payout_amount', { amount: money(elig.shareMinor) })}</Text>}
                <Text type="supporting">{chosen ? label(chosen) : String(elig.tx)}</Text>
              </VStack>
            }
          />
        )}
      </VStack>
    </Card>
  );
}
