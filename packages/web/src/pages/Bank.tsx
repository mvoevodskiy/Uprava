/** «Банк»: bank accounts and balances, statements and file imports («загрузки»), outgoing payments behind OPA / owner cards, reconciliation. */
import { useEffect, useMemo, useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { FileInput } from '@astryxdesign/core/FileInput';
import { Selector } from '@astryxdesign/core/Selector';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, PageHead, SettingLink, canAudit, canBank, useAction, useApp, useFmtDate, useLoad } from '../ui';
import {
  MATCH_TONE, PAYMENT_TONE, bytesToBase64, canRefresh, canSend, currencyCode, guessFormat, importSummary, newIdempotencyKey, paymentBody, reconciliation,
  shortAccount, sumOverdraftRubMinor, sumOwnRubMinor, textToBase64, validatePaymentForm, type ImportResponse, type MatchStatus, type PaymentField, type PaymentForm, type BankPaymentStatus,
} from '../bank';

type Account = { accountNumber: string; name: string; currency: string; status: string; main: boolean; bankBik: string; accountType: string; balanceMinor: number; availableMinor: number; overdraftMinor?: number; availableWithOverdraftMinor?: number };
type Operation = { id: string; account_number: string; operation_date: string; direction: 'credit' | 'debit'; amount_minor: number; currency: string; purpose: string | null; document_number: string | null;
  counterparty: { name?: string; inn?: string; account?: string }; source: 'api' | 'import'; source_format: string; match_status: MatchStatus; bank_payment_id: string | null; bank_invoice_id: string | null; transaction_id: string | null };

function PayStatus({ status }: { status: string }) {
  const { t } = useI18n();
  return <Badge label={t('ui.bank.pay_status.' + status)} variant={PAYMENT_TONE[status as BankPaymentStatus] ?? 'neutral'} />;
}
function MatchBadge({ status }: { status: MatchStatus }) {
  const { t } = useI18n();
  return <Badge label={t('ui.bank.match.' + status)} variant={MATCH_TONE[status] ?? 'neutral'} />;
}
function Amount({ op }: { op: Pick<Operation, 'direction' | 'amount_minor' | 'currency'> }) {
  const { money } = useI18n();
  const sign = op.direction === 'credit' ? '+' : '−';
  const rub = currencyCode(op.currency) === 'RUB';
  return <Text type="code" color={op.direction === 'credit' ? 'primary' : 'secondary'}>{sign}{rub ? money(Number(op.amount_minor)) : (Number(op.amount_minor) / 100).toFixed(2) + ' ' + currencyCode(op.currency)}</Text>;
}

export function Bank() {
  const { t } = useI18n(); const { me, arg } = useApp();
  // Read: every role that may GET /bank/* (owner, director, accountant, auditor); write: owner and accountant.
  const canRead = canAudit(me) || canBank(me); const canWrite = canBank(me);
  const [tab, setTab] = useState(['accounts', 'statements', 'payments', 'reconciliation'].includes(arg) ? arg : 'accounts');
  useEffect(() => { if (['accounts', 'statements', 'payments', 'reconciliation'].includes(arg)) setTab(arg); }, [arg]);
  const cfg = useLoad<any>(canRead ? 'bank/config' : null);
  if (!canRead) return <VStack gap={4}><PageHead title={t('ui.bank.title')} subtitle={t('ui.bank.subtitle')} /><Banner status="info" title={t('ui.bank.owner_only')} /></VStack>;
  const c = cfg.data;
  return <VStack gap={4}>
    <PageHead title={t('ui.bank.title')} subtitle={t('ui.bank.subtitle')} actions={c && <>
      <Badge label={t('ui.bank.adapter.' + c.adapter)} variant={c.adapter === 'mock' ? 'neutral' : 'info'} />
      <Badge label={t('ui.bank.env.' + c.environment)} variant={c.environment === 'production' ? 'warning' : 'neutral'} />
      <Badge label={t('ui.bank.mode.' + c.paymentMode)} variant={c.paymentMode === 'pay' ? 'warning' : 'neutral'} />
      <SettingLink k="bank." />
    </>} />
    {c && c.adapter !== 'mock' && !c.secretsResolve?.token && <Banner status="warning" title={t('ui.bank.token_missing')} description={<Text type="code">{c.tokenRef ?? '—'}</Text>} />}
    {c && c.paymentMode === 'pay' && !c.secretsResolve?.mtls && <Banner status="warning" title={t('ui.bank.mtls_missing')} />}
    <ErrorBanner error={cfg.error} />
    <TabList value={tab} onChange={(v: string) => setTab(v)}>
      <Tab value="accounts" label={t('ui.bank.tab.accounts')} /><Tab value="statements" label={t('ui.bank.tab.statements')} />
      <Tab value="payments" label={t('ui.bank.tab.payments')} /><Tab value="reconciliation" label={t('ui.bank.tab.reconciliation')} />
    </TabList>
    {tab === 'accounts' && <Accounts canWrite={canWrite} />}
    {tab === 'statements' && <Statements canWrite={canWrite} />}
    {tab === 'payments' && <Payments canWrite={canWrite} />}
    {tab === 'reconciliation' && <Reconciliation />}
  </VStack>;
}

function Accounts({ canWrite }: { canWrite: boolean }) {
  const { t, money } = useI18n();
  const accounts = useLoad<{ items: Account[] }>('bank/accounts');
  const act = useAction();
  const [sync, setSync] = useState<{ account: string; r: any } | null>(null);
  const run = (accountNumber: string) => act.run(async () => setSync({ account: accountNumber, r: await api('POST', 'bank/statement/sync', { accountNumber }) }));
  const items = accounts.data?.items ?? [];
  const totalRub = sumOwnRubMinor(items);
  const totalOverdraftRub = sumOverdraftRubMinor(items);
  const fmtAcc = (a: Account, minor: number) => (currencyCode(a.currency) === 'RUB' ? money(minor) : (minor / 100).toFixed(2));
  return <VStack gap={3}>
    {sync && <Banner status="success" title={t('ui.bank.sync_done', { account: shortAccount(sync.account) })}
      description={t('ui.bank.sync_result', { inserted: sync.r.inserted, duplicates: sync.r.duplicates, matched: sync.r.matched, unmatched: sync.r.unmatched, pages: sync.r.pages })} />}
    {sync?.r.truncated && <Banner status="warning" title={t('ui.bank.sync_truncated')} />}
    <ErrorBanner error={act.error ?? accounts.error} />
    <Card padding={0}>
      {accounts.data && !items.length ? <EmptyState title={t('ui.bank.no_accounts')} isCompact /> :
      <Table idKey="accountNumber" data={items} columns={[
        { key: 'n', header: t('ui.bank.account'), width: proportional(1.6), renderCell: (a: Account) => <VStack gap={0}><HStack gap={2} vAlign="center"><Text type="label">{a.name}</Text>{a.main && <Badge label={t('ui.bank.main')} variant="info" />}</HStack><Text type="code" color="secondary">{a.accountNumber}</Text></VStack> },
        { key: 'ty', header: t('ui.bank.type'), width: proportional(0.8), renderCell: (a: Account) => <VStack gap={0}><Text type="supporting">{a.accountType}</Text><Text type="supporting">{t('ui.bank.bik', { bik: a.bankBik })} · {currencyCode(a.currency)}</Text></VStack> },
        { key: 'b', header: t('ui.bank.balance'), width: pixel(170), align: 'end', renderCell: (a: Account) => <Text type="label">{fmtAcc(a, Number(a.balanceMinor))}</Text> },
        { key: 'av', header: t('ui.bank.available'), width: pixel(190), align: 'end', renderCell: (a: Account) => <VStack gap={0} hAlign="end">
          <Text type="supporting">{fmtAcc(a, Number(a.availableMinor))}</Text>
          {Number(a.overdraftMinor ?? 0) > 0 && <Text type="supporting" color="secondary">{t('ui.bank.overdraft', { amount: fmtAcc(a, Number(a.overdraftMinor)) })}</Text>}
        </VStack> },
        ...(canWrite ? [{ key: 'x', header: '', width: pixel(210), renderCell: (a: Account) => <Button label={t('ui.bank.sync')} size="sm" variant="secondary" isDisabled={act.busy} onClick={() => void run(a.accountNumber)} /> }] : []),
      ]} />}
    </Card>
    {items.length > 0 && <VStack gap={1} hAlign="end">
      <Text type="label">{t('ui.bank.total_rub', { amount: money(totalRub) })}</Text>
      {totalOverdraftRub > 0 && <Text type="supporting" color="secondary">{t('ui.bank.overdraft', { amount: money(totalOverdraftRub) })}</Text>}
    </VStack>}
  </VStack>;
}

function Statements({ canWrite }: { canWrite: boolean }) {
  const { t } = useI18n(); const fmtDate = useFmtDate();
  const accounts = useLoad<{ items: Account[] }>('bank/accounts');
  const [account, setAccount] = useState('all');
  const ops = useLoad<{ items: Operation[] }>('bank/operations' + (account !== 'all' ? '?accountNumber=' + account : ''), [account]);
  const accOptions = [{ value: 'all', label: t('ui.common.all') }, ...(accounts.data?.items ?? []).map((a) => ({ value: a.accountNumber, label: a.name + ' · ' + shortAccount(a.accountNumber) }))];
  return <VStack gap={4}>
    {canWrite && <ImportCard accounts={accounts.data?.items ?? []} onDone={() => ops.reload()} />}
    <Card padding={5}><VStack gap={3}>
      <HStack hAlign="between" vAlign="center" gap={3}><Heading level={3}>{t('ui.bank.operations')}</Heading>
        <span style={{ minWidth: 280 }}><Selector label={t('ui.bank.account')} isLabelHidden value={account} onChange={(v: string) => setAccount(v)} options={accOptions} /></span></HStack>
      <ErrorBanner error={ops.error} />
      <OperationsTable items={ops.data?.items ?? []} fmtDate={fmtDate} empty={!!ops.data} />
    </VStack></Card>
  </VStack>;
}

function OperationsTable({ items, fmtDate, empty }: { items: Operation[]; fmtDate: (v: string) => string; empty: boolean }) {
  const { t } = useI18n(); const { nav } = useApp();
  if (empty && !items.length) return <EmptyState title={t('ui.bank.no_operations')} description={t('ui.bank.no_operations_hint')} isCompact />;
  return <Table idKey="id" data={items} textOverflow="wrap" columns={[
    { key: 'd', header: t('ui.bank.date'), width: pixel(130), renderCell: (o: Operation) => <VStack gap={0}><Text type="label">{fmtDate(o.operation_date).split(' ')[0]}</Text><Text type="supporting">{o.source === 'import' ? t('ui.bank.source.import', { format: o.source_format }) : t('ui.bank.source.api')}</Text></VStack> },
    { key: 'a', header: t('ui.bank.amount'), width: pixel(160), align: 'end', renderCell: (o: Operation) => <Amount op={o} /> },
    { key: 'c', header: t('ui.bank.counterparty'), width: proportional(1.2), renderCell: (o: Operation) => <VStack gap={0}><Text type="label">{o.counterparty?.name ?? '—'}</Text><Text type="supporting">{o.counterparty?.inn ? t('ui.bank.inn', { inn: o.counterparty.inn }) : ''}{o.document_number ? ' · № ' + o.document_number : ''}</Text></VStack> },
    { key: 'p', header: t('ui.bank.purpose'), width: proportional(1.8), renderCell: (o: Operation) => <Text type="supporting">{o.purpose ?? '—'}</Text> },
    { key: 's', header: t('ui.bank.match_col'), width: pixel(170), renderCell: (o: Operation) => <VStack gap={1}><MatchBadge status={o.match_status} />
      {o.bank_payment_id && <a className="setting-link" href="#/bank/payments" onClick={(e) => { e.preventDefault(); nav('bank', 'payments'); }}>{t('ui.bank.linked_payment')}</a>}
      {o.bank_invoice_id && <Text type="supporting">{t('ui.bank.linked_invoice')}</Text>}</VStack> },
  ]} />;
}

function ImportCard({ accounts, onDone }: { accounts: Account[]; onDone: () => void }) {
  const { t } = useI18n();
  const act = useAction();
  const [mode, setMode] = useState<'file' | 'paste'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [format, setFormat] = useState('auto');
  const [encoding, setEncoding] = useState('auto');
  const [account, setAccount] = useState('');
  const [res, setRes] = useState<ImportResponse | null>(null);
  const effFormat = format !== 'auto' ? format : mode === 'file' && file ? guessFormat(file.name) : undefined;
  const needsAccount = effFormat === 'csv' || (mode === 'paste' && format !== '1c' && !/^\s*1CClientBankExchange/.test(text));
  const ready = (mode === 'file' ? !!file : text.trim().length > 0) && (!needsAccount || /^\d{20}$/.test(account));
  const submit = () => act.run(async () => {
    const contentBase64 = mode === 'file' ? bytesToBase64(new Uint8Array(await file!.arrayBuffer())) : textToBase64(text);
    const r = await api<ImportResponse>('POST', 'bank/imports', {
      contentBase64, filename: mode === 'file' ? file!.name : undefined, format: format === 'auto' ? undefined : format,
      encoding: mode === 'paste' ? 'utf-8' : encoding === 'auto' ? undefined : encoding, accountNumber: account || undefined,
    });
    setRes(r); onDone();
  });
  const s = res && importSummary(res);
  return <Card padding={5}><VStack gap={3}>
    <HStack hAlign="between" vAlign="center"><VStack gap={0}><Heading level={3}>{t('ui.bank.import.title')}</Heading><Text type="supporting">{t('ui.bank.import.hint')}</Text></VStack>
      <SegmentedControl value={mode} onChange={(v: string) => setMode(v as 'file' | 'paste')} label={t('ui.bank.import.mode')} size="sm">
        <SegmentedControlItem value="file" label={t('ui.bank.import.file')} /><SegmentedControlItem value="paste" label={t('ui.bank.import.paste')} />
      </SegmentedControl></HStack>
    {mode === 'file'
      ? <FileInput label={t('ui.bank.import.file')} value={file} onChange={(f) => setFile(Array.isArray(f) ? f[0] ?? null : f)} accept=".txt,.csv,text/plain,text/csv" mode="dropzone" description={t('ui.bank.import.file_hint')} />
      : <TextArea label={t('ui.bank.import.paste')} value={text} onChange={(v: string) => setText(v)} rows={8} description={t('ui.bank.import.paste_hint')} />}
    <Grid columns={3} gap={3} className="g-3">
      <Selector label={t('ui.bank.import.format')} value={format} onChange={(v: string) => setFormat(v)} options={[{ value: 'auto', label: t('ui.bank.import.auto') }, { value: '1c', label: t('ui.bank.import.format_1c') }, { value: 'csv', label: 'CSV' }]} />
      <Selector label={t('ui.bank.import.encoding')} value={mode === 'paste' ? 'utf-8' : encoding} isDisabled={mode === 'paste'} onChange={(v: string) => setEncoding(v)} options={[{ value: 'auto', label: t('ui.bank.import.auto') }, { value: 'windows-1251', label: 'Windows-1251' }, { value: 'utf-8', label: 'UTF-8' }, { value: 'ibm866', label: 'CP866' }]} />
      {accounts.length > 0
        ? <Selector label={t('ui.bank.import.account')} value={account} onChange={(v: string) => setAccount(v)} placeholder={t('ui.bank.import.account_ph')} options={accounts.map((a) => ({ value: a.accountNumber, label: a.name + ' · ' + shortAccount(a.accountNumber) }))} description={needsAccount ? t('ui.bank.import.account_csv') : undefined} />
        : <TextInput label={t('ui.bank.import.account')} value={account} onChange={(v) => setAccount(v.replace(/\D/g, '').slice(0, 20))} description={t('ui.bank.import.account_csv')} />}
    </Grid>
    <HStack hAlign="end"><Button label={t('ui.bank.import.submit')} variant="primary" isDisabled={!ready || act.busy} isLoading={act.busy} onClick={() => void submit()} data-testid="bank-import" /></HStack>
    <ErrorBanner error={act.error} />
    {s && <Banner status={s.duplicateFile ? 'info' : s.imported ? 'success' : 'info'} title={s.duplicateFile ? t('ui.bank.import.duplicate_file') : t('ui.bank.import.done', { format: res!.format === '1c' ? t('ui.bank.import.format_1c') : 'CSV', encoding: res!.encoding })}
      description={<HStack gap={4} className="wrap">
        <Text type="label">{t('ui.bank.import.imported', { n: s.imported })}</Text>
        <Text type="supporting">{t('ui.bank.import.duplicates', { n: s.duplicates })}</Text>
        <Text type="supporting">{t('ui.bank.import.skipped', { n: s.skipped })}</Text>
        <Text type="supporting">{t('ui.bank.import.matched', { matched: s.matched, unmatched: s.unmatched })}</Text>
      </HStack>} />}
  </VStack></Card>;
}

const emptyForm = (): PaymentForm => ({ companyId: '', fromAccount: '', amount: '', purpose: '', recipient: { name: '', inn: '', kpp: '', bik: '', account: '', corrAccount: '', bankName: '' } });

function Payments({ canWrite }: { canWrite: boolean }) {
  const { t, money } = useI18n(); const { nav, refreshCounts } = useApp(); const fmtDate = useFmtDate();
  const [status, setStatus] = useState('all');
  const payments = useLoad<{ items: any[] }>('bank/payments' + (status !== 'all' ? '?status=' + status : ''), [status]);
  const companies = useLoad<{ items: any[] }>('companies');
  const accounts = useLoad<{ items: Account[] }>('bank/accounts');
  const inis = useLoad<{ items: any[] }>('initiatives');
  const act = useAction();
  const [f, setF] = useState<PaymentForm>(emptyForm);
  const [key, setKey] = useState(newIdempotencyKey);
  const [touched, setTouched] = useState(false);
  const [res, setRes] = useState<any>(null);
  const errs = useMemo(() => new Set(validatePaymentForm(f)), [f]);
  const err = (k: PaymentField) => (touched && errs.has(k) ? { type: 'error' as const, message: t('ui.bank.pay.invalid.' + k.replace('recipient.', '').replace(/[A-Z]/g, (ch) => '_' + ch.toLowerCase())) } : undefined);
  const setR = (k: keyof PaymentForm['recipient'], v: string) => setF({ ...f, recipient: { ...f.recipient, [k]: v } });
  const companyName = (id: string) => companies.data?.items.find((c) => c.id === id)?.name ?? id.slice(0, 8);
  const submit = () => { setTouched(true); if (errs.size) return; void act.run(async () => {
    const ini = inis.data?.items.find((i) => i.company_id === f.companyId);
    const r = await api('POST', 'bank/payments', paymentBody(f, key, ini?.id));
    setRes(r); setF(emptyForm()); setKey(newIdempotencyKey()); setTouched(false); payments.reload(); refreshCounts();
  }); };
  const step = (id: string, op: 'send' | 'refresh') => act.run(async () => { setRes({ step: op, ...(await api('POST', 'bank/payments/' + id + '/' + op)) }); payments.reload(); });
  const fromOptions = (accounts.data?.items ?? []).map((a) => ({ value: a.accountNumber, label: a.name + ' · ' + shortAccount(a.accountNumber) }));
  return <VStack gap={4}>
    {res?.decision === 'card' && res.card && <Banner status="warning" title={t('ui.bank.pay.card', { code: res.card.code })} description={t('ui.bank.pay.card_hint')} endContent={<Button label={t('ui.common.open')} size="sm" variant="secondary" onClick={() => nav('decisions', res.card.id)} />} />}
    {res?.decision === 'allow' && <Banner status="success" title={t(res.sent ? 'ui.bank.pay.allowed_sent' : 'ui.bank.pay.allowed')} />}
    {res?.decision === 'existing' && <Banner status="info" title={t('ui.bank.pay.existing')} />}
    {res?.step && <Banner status="info" title={t('ui.bank.pay.step_done', { status: t('ui.bank.pay_status.' + (res.payment?.status ?? res.status ?? 'unknown')) })} />}
    <ErrorBanner error={act.error ?? payments.error} />
    {canWrite && <Card padding={5}><VStack gap={3}>
      <VStack gap={0}><Heading level={3}>{t('ui.bank.pay.new')}</Heading><Text type="supporting">{t('ui.bank.pay.new_hint')}</Text></VStack>
      <Grid columns={3} gap={3} className="g-3">
        <Selector label={t('ui.common.company')} value={f.companyId} onChange={(v: string) => setF({ ...f, companyId: v })} options={(companies.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }))} status={err('companyId')} />
        {fromOptions.length
          ? <Selector label={t('ui.bank.pay.from')} value={f.fromAccount} onChange={(v: string) => setF({ ...f, fromAccount: v })} options={fromOptions} status={err('fromAccount')} />
          : <TextInput label={t('ui.bank.pay.from')} value={f.fromAccount} onChange={(v) => setF({ ...f, fromAccount: v.trim() })} status={err('fromAccount')} />}
        <TextInput label={t('ui.treasury.amount_rub')} value={f.amount} onChange={(v) => setF({ ...f, amount: v })} inputMode="decimal" status={err('amount')} />
      </Grid>
      <TextInput label={t('ui.bank.purpose')} value={f.purpose} onChange={(v) => setF({ ...f, purpose: v })} description={t('ui.bank.pay.purpose_hint', { n: 210 - f.purpose.length })} status={err('purpose')} />
      <Heading level={4}>{t('ui.bank.pay.recipient')}</Heading>
      <Grid columns={3} gap={3} className="g-3">
        <TextInput label={t('ui.bank.pay.r_name')} value={f.recipient.name} onChange={(v) => setR('name', v)} status={err('recipient.name')} />
        <TextInput label={t('ui.bank.pay.r_inn')} value={f.recipient.inn} onChange={(v) => setR('inn', v.trim())} inputMode="numeric" status={err('recipient.inn')} />
        <TextInput label={t('ui.bank.pay.r_kpp')} value={f.recipient.kpp} onChange={(v) => setR('kpp', v.trim())} inputMode="numeric" isOptional status={err('recipient.kpp')} />
        <TextInput label={t('ui.bank.pay.r_account')} value={f.recipient.account} onChange={(v) => setR('account', v.trim())} inputMode="numeric" status={err('recipient.account')} />
        <TextInput label={t('ui.bank.pay.r_bik')} value={f.recipient.bik} onChange={(v) => setR('bik', v.trim())} inputMode="numeric" status={err('recipient.bik')} />
        <TextInput label={t('ui.bank.pay.r_corr')} value={f.recipient.corrAccount} onChange={(v) => setR('corrAccount', v.trim())} inputMode="numeric" isOptional status={err('recipient.corrAccount')} />
      </Grid>
      <HStack hAlign="between" vAlign="center"><HStack gap={2} vAlign="center"><Text type="supporting">{t('ui.bank.pay.autolimit_hint')}</Text><SettingLink k="bank.payment.autolimit" /></HStack>
        <Button label={t('ui.bank.pay.submit')} variant="primary" isDisabled={act.busy} isLoading={act.busy} onClick={submit} data-testid="bank-pay" /></HStack>
    </VStack></Card>}
    <Card padding={5}><VStack gap={3}>
      <HStack hAlign="between" vAlign="center"><Heading level={3}>{t('ui.bank.pay.list')}</Heading>
        <SegmentedControl value={status} onChange={(v: string) => setStatus(v)} label={t('ui.decisions.filter')} size="sm">
          <SegmentedControlItem value="all" label={t('ui.common.all')} /><SegmentedControlItem value="awaiting_card" label={t('ui.bank.pay_status.awaiting_card')} />
          <SegmentedControlItem value="sent" label={t('ui.bank.pay_status.sent')} /><SegmentedControlItem value="failed" label={t('ui.bank.pay_status.failed')} />
        </SegmentedControl></HStack>
      {payments.data && !payments.data.items.length ? <EmptyState title={t('ui.bank.pay.empty')} isCompact /> :
      <Table idKey="id" data={payments.data?.items ?? []} textOverflow="wrap" columns={[
        { key: 'n', header: t('ui.bank.pay.doc'), width: pixel(150), renderCell: (p: any) => <VStack gap={0}><Text type="label">№ {p.document_number}</Text><Text type="supporting">{fmtDate(p.created_at)}</Text></VStack> },
        { key: 'r', header: t('ui.bank.pay.recipient'), width: proportional(1.3), renderCell: (p: any) => <VStack gap={0}><Text type="label">{p.recipient?.name}</Text><Text type="supporting">{t('ui.bank.inn', { inn: p.recipient?.inn })} · {companyName(p.company_id)}</Text></VStack> },
        { key: 'p', header: t('ui.bank.purpose'), width: proportional(1.5), renderCell: (p: any) => <Text type="supporting">{p.purpose}</Text> },
        { key: 'a', header: t('ui.bank.amount'), width: pixel(140), align: 'end', renderCell: (p: any) => <Text type="label">{money(Number(p.amount_minor))}</Text> },
        { key: 's', header: t('ui.decisions.col_status'), width: pixel(200), renderCell: (p: any) => <VStack gap={1}><PayStatus status={p.status} />
          <Text type="supporting">{p.approval_kind === 'opa_allow' ? t('ui.bank.pay.by_opa') : p.approval_kind === 'card' ? t('ui.bank.pay.by_card') : ''}{p.mode ? ' · ' + t('ui.bank.mode.' + p.mode) : ''}</Text>
          {p.error_code && <Text type="code" color="secondary">{p.error_code}</Text>}</VStack> },
        { key: 'x', header: '', width: pixel(170), renderCell: (p: any) => <VStack gap={1}>
          {p.card_id && <Button label={t('ui.bank.pay.open_card')} size="sm" variant="ghost" onClick={() => nav('decisions', p.card_id)} />}
          {canWrite && canSend(p.status) && <Button label={t('ui.bank.pay.send')} size="sm" variant="secondary" isDisabled={act.busy} onClick={() => void step(p.id, 'send')} />}
          {canWrite && canRefresh(p.status) && <Button label={t('ui.bank.pay.refresh')} size="sm" variant="ghost" isDisabled={act.busy} onClick={() => void step(p.id, 'refresh')} />}
        </VStack> },
      ]} />}
    </VStack></Card>
  </VStack>;
}

function Reconciliation() {
  const { t, money } = useI18n(); const fmtDate = useFmtDate();
  const all = useLoad<{ items: Operation[] }>('bank/operations');
  const [status, setStatus] = useState<MatchStatus | 'all'>('unmatched');
  const items = all.data?.items ?? [];
  const r = reconciliation(items);
  const shown = status === 'all' ? items : items.filter((o) => o.match_status === status);
  const stat = (k: MatchStatus) => <Card padding={4} key={k}><VStack gap={1}><HStack><MatchBadge status={k} /></HStack>
    <Heading level={2}>{r[k].count}</Heading><Text type="supporting">+{money(r[k].creditMinor)} / −{money(r[k].debitMinor)}</Text></VStack></Card>;
  return <VStack gap={4}>
    <Grid columns={4} gap={3} className="g-4">{(['matched', 'unmatched', 'ignored', 'foreign_currency'] as MatchStatus[]).map(stat)}</Grid>
    <Text type="supporting">{t('ui.bank.recon.share', { pct: Math.round(r.matchedShare * 100), total: r.total })}</Text>
    <Card padding={5}><VStack gap={3}>
      <HStack hAlign="between" vAlign="center"><Heading level={3}>{t('ui.bank.recon.title')}</Heading>
        <SegmentedControl value={status} onChange={(v: string) => setStatus(v as MatchStatus | 'all')} label={t('ui.decisions.filter')} size="sm">
          <SegmentedControlItem value="unmatched" label={t('ui.bank.match.unmatched')} /><SegmentedControlItem value="matched" label={t('ui.bank.match.matched')} /><SegmentedControlItem value="all" label={t('ui.common.all')} />
        </SegmentedControl></HStack>
      <Text type="supporting">{t('ui.bank.recon.hint')}</Text>
      <ErrorBanner error={all.error} />
      <OperationsTable items={shown} fmtDate={fmtDate} empty={!!all.data} />
    </VStack></Card>
  </VStack>;
}
