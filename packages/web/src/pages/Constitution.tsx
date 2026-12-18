import { useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextArea } from '@astryxdesign/core/TextArea';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, PageHead, SettingLink, isOwnerRole, useAction, useApp, useFmtDate, useLoad } from '../ui';
import { Switches } from './Overview';

const DOC_VARIANT: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'error'> = { proposed: 'warning', accepted: 'success', rejected: 'error', superseded: 'neutral' };

export function Constitution() {
  const { t, money } = useI18n();
  const c = useLoad<{ current: any; scope: any[] }>('constitution');
  const versions = useLoad<{ items: any[] }>('constitution/versions');
  const reload = () => { c.reload(); versions.reload(); };
  return <VStack gap={4}>
    <PageHead title={t('ui.constitution.title')} subtitle={t('ui.constitution.subtitle')} />
    <Card padding={5}>{c.loading ? <Loading /> : c.data?.current
      ? <VStack gap={2}><HStack gap={2}><Heading level={3}>{t('ui.constitution.version', { v: c.data.current.version })}</Heading><Badge label={t('ui.doc_status.' + c.data.current.status)} variant={DOC_VARIANT[c.data.current.status] ?? 'neutral'} /></HStack><Text type="body">{c.data.current.content}</Text></VStack>
      : <EmptyState title={t('ui.constitution.empty')} description={t('ui.constitution.empty_hint')} />}</Card>
    <Versions versions={versions} onChanged={reload} />
    <Switches />
    <Card padding={5}><VStack gap={3}><HStack hAlign="between"><Heading level={3}>{t('ui.constitution.scope')}</Heading><SettingLink k="budget.month" /></HStack>
      {c.data?.scope.map((s) => <VStack key={s.id} gap={1} className="scope-row">
        <HStack hAlign="between" vAlign="center"><Text type="label">{s.name}</Text><Text type="label">{t('ui.constitution.budget', { amount: money(s.budgetMonthMinor) })}</Text></HStack>
        <HStack gap={2} wrap="wrap">{s.autonomy.map((a: any) => <Badge key={a.id} label={`${a.action_class}: ${a.level}`} variant={a.level === 'L1' ? 'neutral' : 'info'} />)}</HStack>
      </VStack>)}
    </VStack></Card>
    <ErrorBanner error={c.error} />
  </VStack>;
}

function Versions({ versions, onChanged }: { versions: ReturnType<typeof useLoad<{ items: any[] }>>; onChanged: () => void }) {
  const { t } = useI18n(); const { me, nav } = useApp(); const fmtDate = useFmtDate();
  const owner = isOwnerRole(me);
  const act = useAction();
  const [draft, setDraft] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [publishAsk, setPublishAsk] = useState<string | null>(null);
  const [published, setPublished] = useState<{ version: number; cardId: string; code: string; reused: boolean } | null>(null);
  const items = versions.data?.items ?? [];
  const propose = () => act.run(async () => { await api('POST', 'constitution/versions', { content: draft.trim() }); setDraft(''); onChanged(); });
  const publish = (v: any) => act.run(async () => {
    const r = await api('POST', `constitution/versions/${v.id}/publish`, {});
    setPublished({ version: v.version, ...r }); setPublishAsk(null); onChanged();
  });
  return <Card padding={5}><VStack gap={3}>
    <Heading level={3}>{t('ui.constitution.versions')}</Heading>
    <Text type="supporting">{t('ui.constitution.versions_hint')}</Text>
    {published && <Banner status="warning" title={t(published.reused ? 'ui.constitution.publish_reused' : 'ui.constitution.publish_card', { v: published.version, code: published.code })}
      endContent={<Button label={t('ui.common.open')} size="sm" variant="secondary" onClick={() => nav('decisions', published.cardId)} />} />}
    <ErrorBanner error={act.error ?? versions.error} />
    {versions.loading ? <Loading /> : items.length === 0 ? <Text type="supporting">{t('ui.constitution.versions_empty')}</Text> : items.map((v: any) => <VStack key={v.id} gap={2} className="scope-row">
      <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
        <HStack gap={2} vAlign="center" wrap="wrap">
          <Text type="label">{t('ui.constitution.version', { v: v.version })}</Text>
          <Badge label={t('ui.doc_status.' + v.status)} variant={DOC_VARIANT[v.status] ?? 'neutral'} />
          <Text type="supporting">{fmtDate(v.decided_at ?? v.created_at)}</Text>
          <Text type="code" color="secondary">{String(v.content_hash).slice(0, 12)}…</Text>
        </HStack>
        <HStack gap={1}>
          <Button label={t(openId === v.id ? 'ui.constitution.hide' : 'ui.constitution.show')} size="sm" variant="ghost" onClick={() => setOpenId(openId === v.id ? null : v.id)} />
          {owner && v.status === 'proposed' && publishAsk !== v.id && <Button label={t('ui.constitution.publish')} size="sm" variant="primary" onClick={() => setPublishAsk(v.id)} data-testid={`publish-${v.version}`} />}
        </HStack>
      </HStack>
      {openId === v.id && <Text type="body">{v.content}</Text>}
      {owner && publishAsk === v.id && <Banner status="warning" title={t('ui.constitution.publish_confirm', { v: v.version })} description={t('ui.constitution.publish_hint')}
        endContent={<HStack gap={1}><Button label={t('ui.constitution.publish')} size="sm" variant="primary" isLoading={act.busy} onClick={() => void publish(v)} data-testid="publish-confirm" /><Button label={t('ui.common.cancel')} size="sm" variant="ghost" onClick={() => setPublishAsk(null)} /></HStack>} />}
    </VStack>)}
    {owner && <VStack gap={2}>
      <Heading level={4}>{t('ui.constitution.new_version')}</Heading>
      <TextArea label={t('ui.constitution.content')} value={draft} onChange={(v: string) => setDraft(v)} description={t('ui.constitution.content_hint')} />
      <HStack hAlign="end"><Button label={t('ui.constitution.propose')} variant="primary" isDisabled={draft.trim().length < 10} isLoading={act.busy} onClick={() => void propose()} data-testid="constitution-propose" /></HStack>
    </VStack>}
  </VStack></Card>;
}
