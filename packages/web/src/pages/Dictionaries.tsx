import { useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, PageHead, StatusBadge, isOwnerRole, useAction, useApp, useLoad , useFmtDate } from '../ui';

export function Dictionaries() {
  const fmtDate = useFmtDate();
  const { t, locale } = useI18n(); const { me } = useApp(); const isOwner = isOwnerRole(me);
  const langs = useLoad<{ items: any[]; portalDefault: string }>('i18n/languages');
  const [loc, setLoc] = useState('en');
  const [status, setStatus] = useState('draft');
  const [q, setQ] = useState('');
  const entries = useLoad<{ items: any[] }>(`i18n/entries?locale=${loc}${status === 'all' ? '' : `&status=${status}`}`, [loc, status]);
  const log = useLoad<{ items: any[] }>(`i18n/audit?locale=${loc}`, [loc]);
  const [draft, setDraft] = useState({ key: '', message: '' });
  const [fmt, setFmt] = useState('csv');
  const [imp, setImp] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const act = useAction();
  const reload = () => { entries.reload(); log.reload(); };
  const decide = (key: string, approve: boolean) => act.run(async () => { await api('POST', `i18n/entries/${loc}/${key}/${approve ? 'approve' : 'reject'}`); reload(); });
  const exportFile = () => act.run(async () => {
    const text = await api<string>('GET', `i18n/export?format=${fmt}&locales=ru,en`, undefined, { text: true });
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a'); a.href = url; a.download = `uprava-dictionaries.${fmt === 'xliff' ? 'xlf' : fmt}`; a.click(); URL.revokeObjectURL(url);
  });
  const rows = (entries.data?.items ?? []).filter((e) => !q || e.key.includes(q) || String(e.message).toLowerCase().includes(q.toLowerCase()));
  return <VStack gap={4}>
    <PageHead title={t('ui.dict.title')} subtitle={t('ui.dict.subtitle')} />
    <Grid columns={3} gap={3} className="g-3">
      <Selector label={t('ui.dict.portal_default')} value={langs.data?.portalDefault ?? 'ru'} isDisabled={!isOwner} onChange={(v: string) => void act.run(async () => { await api('PUT', `i18n/languages/${v}`, { isDefault: true }); langs.reload(); })} options={(langs.data?.items ?? []).filter((l) => l.is_enabled).map((l) => ({ value: l.locale, label: l.name }))} />
      <Selector label={t('ui.dict.locale')} value={loc} onChange={(v: string) => setLoc(v)} options={(langs.data?.items ?? []).map((l) => ({ value: l.locale, label: l.name }))} />
      <Selector label={t('ui.dict.status')} value={status} onChange={(v: string) => setStatus(v)} options={['draft', 'approved', 'rejected', 'all'].map((s) => ({ value: s, label: s === 'all' ? t('ui.common.all') : t(`ui.status.${s.toLowerCase()}`) }))} />
    </Grid>
    <TextInput label={t('ui.common.search')} value={q} onChange={setQ} hasClear width={360} />
    <ErrorBanner error={act.error ?? entries.error} />
    <Card padding={0}><Table idKey="key" data={rows.slice(0, 200)} columns={[
      { key: 'k', header: t('ui.dict.key'), width: proportional(1), renderCell: (e: any) => <Text type="code">{e.key}</Text> },
      { key: 'm', header: t('ui.dict.message'), width: proportional(1.6), renderCell: (e: any) => <VStack gap={0}><Text type="body">{e.message}</Text>{e.approved_message && e.approved_message !== e.message && <Text type="supporting">{t('ui.dict.shown_now')}: {e.approved_message}</Text>}</VStack> },
      { key: 's', header: t('ui.dict.status'), width: pixel(120), renderCell: (e: any) => <StatusBadge status={e.status} /> },
      { key: 'x', header: '', width: pixel(220), renderCell: (e: any) => <HStack gap={1}>
        {isOwner && <Button label={t('ui.common.edit')} size="sm" variant="ghost" onClick={() => setDraft({ key: e.key, message: e.message })} />}
        {isOwner && e.status === 'draft' && <><Button label={t('ui.dict.approve')} size="sm" variant="primary" onClick={() => void decide(e.key, true)} /><Button label={t('ui.dict.reject')} size="sm" variant="secondary" onClick={() => void decide(e.key, false)} /></>}
      </HStack> },
    ]} /></Card>
    <Grid columns={2} gap={4} className="g-2">
      {isOwner && (<Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.dict.draft_title')}</Heading><Text type="supporting">{t('ui.dict.draft_hint')}</Text>
        <TextInput label={t('ui.dict.key')} value={draft.key} onChange={(v) => setDraft({ ...draft, key: v })} />
        <TextArea label={t('ui.dict.message')} value={draft.message} onChange={(v: string) => setDraft({ ...draft, message: v })} />
        <HStack hAlign="end"><Button label={t('ui.dict.save_draft')} variant="primary" onClick={() => void act.run(async () => { await api('PUT', `i18n/entries/${loc}/${draft.key}`, { message: draft.message }); setStatus('draft'); reload(); })} /></HStack>
      </VStack></Card>)}
      <Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.dict.exchange')}</Heading>
        <Selector label={t('ui.dict.format')} value={fmt} onChange={(v: string) => setFmt(v)} options={[{ value: 'json', label: 'JSON (ICU)' }, { value: 'csv', label: 'CSV' }, { value: 'xliff', label: 'XLIFF' }]} />
        <Button label={t('ui.dict.export')} variant="secondary" onClick={() => void exportFile()} />
        {isOwner && (<TextArea label={t('ui.dict.import')} value={imp} onChange={(v: string) => setImp(v)} description={t('ui.dict.import_hint')} />)}
        {isOwner && (<Button label={t('ui.dict.import_btn')} variant="secondary" onClick={() => void act.run(async () => { const r = await api('POST', `i18n/import?format=${fmt}`, undefined, { raw: imp }); setMsg(t('ui.dict.imported', { count: r.drafted })); reload(); })} />)}
        {msg && <Banner status="success" title={msg} />}
      </VStack></Card>
    </Grid>
    <Card padding={5}><VStack gap={2}><Heading level={3}>{t('ui.dict.audit')}</Heading>
      {(log.data?.items ?? []).slice(0, 15).map((x: any, i: number) => <HStack key={i} gap={3} hAlign="between"><Text type="code">{x.key}</Text><Text type="supporting">{x.old_status ?? '∅'} → {x.new_status} · {x.actor ?? x.changed_by ?? ''} · {fmtDate(x.created_at ?? x.at)}</Text></HStack>)}
    </VStack></Card>
  </VStack>;
}
