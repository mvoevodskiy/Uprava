import { useEffect, useMemo, useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, PageHead, canAudit, fmtSetting, isOwnerRole, useAction, useApp, useLoad , useFmtDate } from '../ui';
import { canRegisterWebhook, telegramMissing, type TelegramStatus } from '../telegram';

/** Editable text ⇄ stored value: money in rubles, bps in percent, other numbers as-is. */
function toInput(v: unknown, type?: string) {
  if (v === null || v === undefined) return '';
  if (type === 'money_minor') return String(Number(v) / 100);
  if (type === 'bps') return String(Number(v) / 100);
  return typeof v === 'string' ? v : JSON.stringify(v);
}
function fromInput(s: string, type?: string): unknown {
  const n = Number(s.replace(/[\s\u00a0]/g, '').replace(',', '.'));
  switch (type) {
    case 'money_minor': return Math.round(n * 100);
    case 'bps': return Math.round(n * 100);
    case 'int': case 'duration_s': return Math.round(n);
    case 'decimal': return n;
    case 'bool': return s === 'true';
    case 'enum': case 'locale': case 'string': return s;
    default: try { return JSON.parse(s); } catch { return s; }
  }
}

export function Settings() {
  const { t } = useI18n(); const { arg, me } = useApp(); const isOwner = isOwnerRole(me);
  const [tab, setTab] = useState('all');
  return <VStack gap={4}>
    <PageHead title={t('ui.settings.title')} subtitle={t('ui.settings.subtitle')} actions={!isOwner && <Badge label={t('ui.settings.read_only')} variant="warning" />} />
    <TabList value={tab} onChange={(v: string) => setTab(v)}>
      <Tab value="all" label={t('ui.settings.tab_all')} /><Tab value="company" label={t('ui.settings.tab_company')} /><Tab value="history" label={t('ui.settings.tab_history')} />{isOwner && <Tab value="telegram" label={t('ui.telegram.tab')} />}
    </TabList>
    {tab === 'all' && <SettingsTable focus={arg} />}
    {tab === 'company' && <CompanyTab />}
    {tab === 'history' && <History />}
    {tab === 'telegram' && isOwner && <TelegramTab />}
  </VStack>;
}

function SettingsTable({ focus, companyId }: { focus?: string; companyId?: string }) {
  const i18n = useI18n(); const { t } = i18n; const { me, nav, refreshCounts } = useApp(); const isOwner = isOwnerRole(me);
  const [q, setQ] = useState(focus ?? '');
  const [cat, setCat] = useState('');
  useEffect(() => { if (focus) setQ(focus); }, [focus]);
  const settings = useLoad<{ items: any[]; editable: boolean }>(`settings${companyId ? `?companyId=${companyId}` : ''}`, [companyId]);
  const defs = useLoad<{ items: any[] }>('settings/definitions');
  const [edit, setEdit] = useState<{ key: string; text: string } | null>(null);
  const [res, setRes] = useState<any>(null);
  const act = useAction();
  const def = (k: string) => defs.data?.items.find((d) => d.key === k);
  /** Human-readable title / description from the dictionary; falls back to the raw key when a translation is missing. */
  const titleOf = (k: string) => { const v = t(`settings.title.${k}`); return v === `settings.title.${k}` ? k : v; };
  const descOf = (k: string) => { const v = t(`settings.desc.${k}`); return v === `settings.desc.${k}` ? '' : v; };
  const unitOf = (k: string) => { const type = def(k)?.type; if (!type) return '—'; const v = t(`ui.settings.unit.${type}`); return v === `ui.settings.unit.${type}` ? type : v; };
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (settings.data?.items ?? []).filter((s) => !companyId || def(s.key)?.scope === 'company')
      .filter((s) => !cat || s.section === cat)
      .filter((s) => !needle || [s.key, t(`ui.section.${s.section}`), titleOf(s.key), descOf(s.key)].some((v) => String(v).toLowerCase().includes(needle)));
  }, [settings.data, defs.data, q, cat, companyId, t]);
  const sections = useMemo(() => [...new Set((settings.data?.items ?? []).filter((s) => !companyId || def(s.key)?.scope === 'company').map((s) => String(s.section)))].sort((a, b) => t(`ui.section.${a}`).localeCompare(t(`ui.section.${b}`))), [settings.data, defs.data, companyId, t]);
  const save = (key: string, value: unknown, reset = false) => act.run(async () => {
    const r = await api('PUT', `settings/${key}`, reset ? { reset: true, ...(companyId ? { scope: 'company', companyId } : {}) } : { value, ...(companyId ? { scope: 'company', companyId } : {}) });
    setRes(r); setEdit(null); settings.reload(); refreshCounts();
  });
  return <VStack gap={3}>
    <HStack gap={3} vAlign="end" wrap="wrap"><TextInput label={t('ui.settings.search')} value={q} onChange={setQ} hasClear placeholder={t('ui.settings.search')} htmlName="settings-search" width={360} />
      <Selector label={t('ui.settings.category')} value={cat} onChange={(v: string) => setCat(v)} options={[{ value: '', label: t('ui.settings.category_all') }, ...sections.map((x) => ({ value: x, label: t(`ui.section.${x}`) }))]} data-testid="settings-category" /><Text type="supporting">{t('ui.settings.count', { count: rows.length })}</Text></HStack>
    {res?.status === 'card_required' && <Banner status="warning" title={t('ui.settings.card_required', { code: res.card.code })} description={t('ui.settings.card_required_hint')} endContent={<Button label={t('ui.common.open')} size="sm" variant="secondary" onClick={() => nav('decisions', res.card.id)} data-testid="open-setting-card" />} />}
    {res?.status === 'applied' && <Banner status="success" title={t('ui.settings.applied')} />}
    <ErrorBanner error={act.error ?? settings.error} />
    <Card padding={0}><Table idKey="key" data={rows} columns={[
      { key: 'key', header: t('ui.settings.param_col'), width: proportional(2), renderCell: (s: any) => <VStack gap={0} data-testid={'setting-info-' + s.key}>
        <Text type="label" data-i18n-key={`settings.title.${s.key}`}>{titleOf(s.key)}</Text>
        {descOf(s.key) && <Text type="supporting" data-i18n-key={`settings.desc.${s.key}`}>{descOf(s.key)}</Text>}
        <Text type="code" color="secondary">{s.key}</Text>
        <Text type="supporting">{t(`ui.section.${s.section}`)}{def(s.key)?.scope === 'company' ? ` · ${t('ui.settings.per_company')}` : ''}</Text></VStack> },
      { key: 'unit', header: t('ui.settings.unit_col'), width: pixel(100), renderCell: (s: any) => <Text type="supporting" data-testid={'setting-unit-' + s.key}>{unitOf(s.key)}</Text> },
      { key: 'default', header: t('ui.settings.default_col'), width: pixel(130), renderCell: (s: any) => { const d = def(s.key)?.default; return <Text type="supporting" data-testid={'setting-default-' + s.key}>{d === null || d === undefined ? t('ui.settings.default_empty') : fmtSetting(d, def(s.key)?.type, i18n)}</Text>; } },
      { key: 'value', header: t('ui.settings.value'), width: proportional(1.4), renderCell: (s: any) => edit?.key === s.key
        ? <HStack gap={2} vAlign="end">{def(s.key)?.enumValues
            ? <Selector label={s.key} isLabelHidden value={edit!.text} onChange={(v: string) => setEdit({ key: s.key, text: v })} options={def(s.key).enumValues.map((e: string) => ({ value: e, label: e }))} />
            : <TextInput label={s.key} isLabelHidden value={edit!.text} onChange={(v) => setEdit({ key: s.key, text: v })} htmlName="setting-value" hasAutoFocus onEnter={() => void save(s.key, fromInput(edit!.text, def(s.key)?.type))} />}
            <Button label={t('ui.common.save')} size="sm" variant="primary" onClick={() => void save(s.key, fromInput(edit!.text, def(s.key)?.type))} data-testid="setting-save" /><Button label={t('ui.common.cancel')} size="sm" variant="ghost" onClick={() => setEdit(null)} /></HStack>
        : <HStack gap={2} vAlign="center"><Text type="label">{fmtSetting(s.value, def(s.key)?.type, i18n)}</Text>{s.source !== 'default' && <Badge label={t('ui.settings.changed')} variant="info" />}</HStack> },
      { key: 'risk', header: t('ui.settings.risk'), width: pixel(150), renderCell: (s: any) => s.risky ? <Badge label={t(`ui.risk.${def(s.key)?.riskDirection ?? 'change'}`)} variant="warning" /> : <Text type="supporting">—</Text> },
      { key: 'x', header: '', width: pixel(170), renderCell: (s: any) => isOwner && edit?.key !== s.key ? <HStack gap={1}><Button label={t('ui.common.edit')} size="sm" variant="secondary" onClick={() => setEdit({ key: s.key, text: toInput(s.value, def(s.key)?.type) })} data-testid={`edit-${s.key}`} />
        {s.source !== 'default' && <Button label={t('ui.settings.reset')} size="sm" variant="ghost" onClick={() => void save(s.key, null, true)} />}</HStack> : null },
    ]} /></Card>
  </VStack>;
}

function CompanyTab() {
  const { t } = useI18n();
  const companies = useLoad<{ items: any[] }>('companies');
  const [co, setCo] = useState('');
  const id = co || companies.data?.items[0]?.id || '';
  return <VStack gap={3}>
    <Selector label={t('ui.common.company')} value={id} onChange={(v: string) => setCo(v)} options={(companies.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }))} />
    {id && <SettingsTable companyId={id} key={id} />}
  </VStack>;
}

function History() {
  const fmtDate = useFmtDate();
  const { t, locale } = useI18n(); const { me, nav, refreshCounts } = useApp(); const isOwner = isOwnerRole(me); const audit = canAudit(me);
  const h = useLoad<{ items: any[] }>(audit ? 'settings/history' : null);
  const act = useAction(); const [res, setRes] = useState<any>(null);
  if (!audit) return <Banner status="info" title={t('ui.settings.read_only')} />;
  return <VStack gap={3}>
    {res?.card && <Banner status="warning" title={t('ui.settings.card_required', { code: res.card.code })} endContent={<Button label={t('ui.common.open')} size="sm" variant="secondary" onClick={() => nav('decisions', res.card.id)} />} />}
    {res?.status === 'applied' && <Banner status="success" title={t('ui.settings.applied')} />}
    <ErrorBanner error={act.error ?? h.error} />
    <Card padding={0}><Table idKey="id" data={h.data?.items ?? []} columns={[
      { key: 'k', header: t('ui.settings.key'), width: proportional(1.2), renderCell: (x: any) => <VStack gap={0}><Text type="code">{x.key}</Text><Text type="supporting">{fmtDate(x.created_at ?? x.changed_at)}</Text></VStack> },
      { key: 'v', header: t('ui.settings.change'), width: proportional(1.2), renderCell: (x: any) => <Text type="code">{JSON.stringify(x.old_value)} → {JSON.stringify(x.new_value)}</Text> },
      { key: 'r', header: t('ui.settings.risk'), width: pixel(140), renderCell: (x: any) => x.raises_risk ? <Badge label={t('ui.settings.raises')} variant="warning" /> : <Text type="supporting">—</Text> },
      { key: 'x', header: '', width: pixel(140), renderCell: (x: any) => isOwner ? <Button label={t('ui.settings.rollback')} size="sm" variant="secondary" onClick={() => void act.run(async () => { setRes(await api('POST', `settings/history/${x.id}/rollback`)); h.reload(); refreshCounts(); })} /> : null },
    ]} /></Card>
  </VStack>;
}

/** Telegram bot channel: decision cards in the owner's chat with two-tap approve / reject / return. */
function TelegramTab() {
  const { t } = useI18n(); const fmtDate = useFmtDate();
  const st = useLoad<TelegramStatus>('telegram/status');
  const act = useAction(); const [res, setRes] = useState<any>(null);
  const s = st.data;
  const missing = s ? telegramMissing(s) : [];
  return <VStack gap={3}>
    <ErrorBanner error={act.error ?? st.error} />
    {s && (missing.length === 0
      ? <Banner status="success" title={t('ui.telegram.ready')} description={t('ui.telegram.ready_hint')} />
      : <Banner status="warning" title={t('ui.telegram.missing')} description={<VStack gap={1}>{missing.map((m) => <Text key={m} type="supporting">• {t('ui.telegram.step.' + m)}</Text>)}</VStack>} />)}
    {res?.dispatch && <Banner status="info" title={t('ui.telegram.dispatched', { sent: res.dispatch.sent, closed: res.dispatch.closed, failed: res.dispatch.failed })} />}
    {res?.webhook && <Banner status="success" title={t('ui.telegram.webhook_registered')} description={<Text type="code">{res.webhook.url}</Text>} />}
    {s && <Card padding={4}><VStack gap={2}>
      <Heading level={3}>{t('ui.telegram.title')}</Heading>
      <Text type="supporting">{t('ui.telegram.hint')}</Text>
      <HStack gap={2}>
        <Badge label={t(s.configured ? 'ui.telegram.bot_on' : 'ui.telegram.bot_off')} variant={s.configured ? 'success' : 'warning'} />
        <Badge label={t(s.ownerChatBound ? 'ui.telegram.chat_bound' : 'ui.telegram.chat_unbound')} variant={s.ownerChatBound ? 'success' : 'warning'} />
        <Badge label={t(s.notifyCards ? 'ui.telegram.notify_on' : 'ui.telegram.notify_off')} variant={s.notifyCards ? 'info' : 'warning'} />
      </HStack>
      <Text type="supporting">{t('ui.telegram.webhook')}: <Text type="code">{(s.publicUrl ?? '…') + s.webhookPath}</Text></Text>
      <Text type="supporting">{t('ui.telegram.outbox', { sent: s.outbox.counts.sent, closed: s.outbox.counts.closed, failed: s.outbox.counts.failed, pending: s.outbox.counts.pending })}</Text>
      {s.outbox.lastError && <Text type="supporting">{t('ui.telegram.last_error')}: <Text type="code">{s.outbox.lastError}</Text>{s.outbox.lastErrorAt ? ' · ' + fmtDate(s.outbox.lastErrorAt) : ''}</Text>}
      <HStack gap={2}>
        <Button label={t('ui.telegram.dispatch')} size="sm" variant="primary" isDisabled={!s.configured || act.busy} onClick={() => void act.run(async () => { setRes({ dispatch: await api('POST', 'telegram/dispatch') }); st.reload(); })} data-testid="telegram-dispatch" />
        <Button label={t('ui.telegram.register_webhook')} size="sm" variant="secondary" isDisabled={!canRegisterWebhook(s) || act.busy} onClick={() => void act.run(async () => { setRes({ webhook: await api('POST', 'telegram/webhook/setup') }); st.reload(); })} data-testid="telegram-webhook" />
      </HStack>
    </VStack></Card>}
    <DigestCard />
  </VStack>;
}

interface DigestPreview {
  configured: boolean;
  schedule: { digestEnabled: boolean; digestTimes: string[]; blockersEnabled: boolean; blockerRepeatSeconds: number; timeZone: string };
  digest: { text: string; blockers: Array<{ key: string; text: string }> };
  recent: Array<{ id: string; kind: string; trigger: string; status: string; created_at: string }>;
}

/** Holding digest (ROADMAP 6.3): preview built from the live DB and manual send to the owner chat. */
function DigestCard() {
  const { t } = useI18n(); const fmtDate = useFmtDate();
  const act = useAction();
  const [pv, setPv] = useState<DigestPreview | null>(null);
  const [sent, setSent] = useState<{ status: string } | null>(null);
  const on = (b: boolean) => t(b ? 'ui.telegram.digest_on' : 'ui.telegram.digest_off');
  return <Card padding={4}><VStack gap={2}>
    <Heading level={3}>{t('ui.telegram.digest_title')}</Heading>
    <Text type="supporting">{t('ui.telegram.digest_hint')}</Text>
    <ErrorBanner error={act.error} />
    <HStack gap={2}>
      <Button label={t('ui.telegram.digest_preview')} size="sm" variant="secondary" isDisabled={act.busy} onClick={() => void act.run(async () => { setPv(await api('GET', 'telegram/digest/preview')); })} data-testid="digest-preview" />
      <Button label={t('ui.telegram.digest_send')} size="sm" variant="primary" isDisabled={act.busy} onClick={() => void act.run(async () => { const r = await api('POST', 'telegram/digest/send'); setSent(r); setPv(await api('GET', 'telegram/digest/preview')); })} data-testid="digest-send" />
    </HStack>
    {sent && <Banner status="info" title={t('ui.telegram.digest_result', { status: sent.status })} />}
    {pv && <VStack gap={1}>
      <Text type="supporting">{t('ui.telegram.digest_schedule', { times: pv.schedule.digestTimes.join(', '), tz: pv.schedule.timeZone, digest: on(pv.schedule.digestEnabled), blockers: on(pv.schedule.blockersEnabled) })}</Text>
      <Text type="supporting">{t('ui.telegram.digest_blockers', { count: pv.digest.blockers.length })}</Text>
      <pre data-testid="digest-text" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{pv.digest.text}</pre>
      {pv.recent.length > 0 && <Text type="supporting">{t('ui.telegram.digest_recent')}: {pv.recent.slice(0, 5).map((n) => n.kind + '/' + n.status + ' ' + fmtDate(n.created_at)).join(' · ')}</Text>}
    </VStack>}
  </VStack></Card>;
}
