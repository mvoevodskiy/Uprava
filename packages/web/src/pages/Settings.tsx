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
import { ErrorBanner, PageHead, fmtSetting, useAction, useApp, useLoad , useFmtDate } from '../ui';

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
  const { t } = useI18n(); const { arg, isOwner } = useApp();
  const [tab, setTab] = useState('all');
  return <VStack gap={4}>
    <PageHead title={t('ui.settings.title')} subtitle={t('ui.settings.subtitle')} actions={!isOwner && <Badge label={t('ui.settings.read_only')} variant="warning" />} />
    <TabList value={tab} onChange={(v: string) => setTab(v)}>
      <Tab value="all" label={t('ui.settings.tab_all')} /><Tab value="company" label={t('ui.settings.tab_company')} /><Tab value="history" label={t('ui.settings.tab_history')} />
    </TabList>
    {tab === 'all' && <SettingsTable focus={arg} />}
    {tab === 'company' && <CompanyTab />}
    {tab === 'history' && <History />}
  </VStack>;
}

function SettingsTable({ focus, companyId }: { focus?: string; companyId?: string }) {
  const i18n = useI18n(); const { t } = i18n; const { isOwner, nav, refreshCounts } = useApp();
  const [q, setQ] = useState(focus ?? '');
  useEffect(() => { if (focus) setQ(focus); }, [focus]);
  const settings = useLoad<{ items: any[]; editable: boolean }>(`settings${companyId ? `?companyId=${companyId}` : ''}`, [companyId]);
  const defs = useLoad<{ items: any[] }>('settings/definitions');
  const [edit, setEdit] = useState<{ key: string; text: string } | null>(null);
  const [res, setRes] = useState<any>(null);
  const act = useAction();
  const def = (k: string) => defs.data?.items.find((d) => d.key === k);
  const rows = useMemo(() => (settings.data?.items ?? []).filter((s) => !companyId || def(s.key)?.scope === 'company')
    .filter((s) => !q || s.key.includes(q.toLowerCase()) || t(`ui.section.${s.section}`).toLowerCase().includes(q.toLowerCase())), [settings.data, defs.data, q, companyId, t]);
  const save = (key: string, value: unknown, reset = false) => act.run(async () => {
    const r = await api('PUT', `settings/${key}`, reset ? { reset: true, ...(companyId ? { scope: 'company', companyId } : {}) } : { value, ...(companyId ? { scope: 'company', companyId } : {}) });
    setRes(r); setEdit(null); settings.reload(); refreshCounts();
  });
  return <VStack gap={3}>
    <HStack gap={3} vAlign="end"><TextInput label={t('ui.settings.search')} value={q} onChange={setQ} hasClear placeholder="confirm.totp" htmlName="settings-search" width={360} /><Text type="supporting">{t('ui.settings.count', { count: rows.length })}</Text></HStack>
    {res?.status === 'card_required' && <Banner status="warning" title={t('ui.settings.card_required', { code: res.card.code })} description={t('ui.settings.card_required_hint')} endContent={<Button label={t('ui.common.open')} size="sm" variant="secondary" onClick={() => nav('decisions', res.card.id)} data-testid="open-setting-card" />} />}
    {res?.status === 'applied' && <Banner status="success" title={t('ui.settings.applied')} />}
    <ErrorBanner error={act.error ?? settings.error} />
    <Card padding={0}><Table idKey="key" data={rows} columns={[
      { key: 'key', header: t('ui.settings.key'), width: proportional(1.4), renderCell: (s: any) => <VStack gap={0}><Text type="code">{s.key}</Text><Text type="supporting">{t(`ui.section.${s.section}`)}{def(s.key)?.scope === 'company' ? ` · ${t('ui.settings.per_company')}` : ''}</Text></VStack> },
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
  const { t, locale } = useI18n(); const { isOwner, nav, refreshCounts } = useApp();
  const h = useLoad<{ items: any[] }>(isOwner ? 'settings/history' : null);
  const act = useAction(); const [res, setRes] = useState<any>(null);
  if (!isOwner) return <Banner status="info" title={t('ui.settings.read_only')} />;
  return <VStack gap={3}>
    {res?.card && <Banner status="warning" title={t('ui.settings.card_required', { code: res.card.code })} endContent={<Button label={t('ui.common.open')} size="sm" variant="secondary" onClick={() => nav('decisions', res.card.id)} />} />}
    {res?.status === 'applied' && <Banner status="success" title={t('ui.settings.applied')} />}
    <ErrorBanner error={act.error ?? h.error} />
    <Card padding={0}><Table idKey="id" data={h.data?.items ?? []} columns={[
      { key: 'k', header: t('ui.settings.key'), width: proportional(1.2), renderCell: (x: any) => <VStack gap={0}><Text type="code">{x.key}</Text><Text type="supporting">{fmtDate(x.created_at ?? x.changed_at)}</Text></VStack> },
      { key: 'v', header: t('ui.settings.change'), width: proportional(1.2), renderCell: (x: any) => <Text type="code">{JSON.stringify(x.old_value)} → {JSON.stringify(x.new_value)}</Text> },
      { key: 'r', header: t('ui.settings.risk'), width: pixel(140), renderCell: (x: any) => x.raises_risk ? <Badge label={t('ui.settings.raises')} variant="warning" /> : <Text type="supporting">—</Text> },
      { key: 'x', header: '', width: pixel(140), renderCell: (x: any) => <Button label={t('ui.settings.rollback')} size="sm" variant="secondary" onClick={() => void act.run(async () => { setRes(await api('POST', `settings/history/${x.id}/rollback`)); h.reload(); refreshCounts(); })} /> },
    ]} /></Card>
  </VStack>;
}
