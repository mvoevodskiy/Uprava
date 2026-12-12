import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, PageHead, SettingLink, useLoad } from '../ui';
import { Switches } from './Overview';

export function Constitution() {
  const { t, money } = useI18n();
  const c = useLoad<{ current: any; scope: any[] }>('constitution');
  return <VStack gap={4}>
    <PageHead title={t('ui.constitution.title')} subtitle={t('ui.constitution.subtitle')} />
    <Card padding={5}>{c.loading ? <Loading /> : c.data?.current
      ? <VStack gap={2}><HStack gap={2}><Heading level={3}>{t('ui.constitution.version', { v: c.data.current.version })}</Heading><Badge label={c.data.current.status} /></HStack><Text type="body">{c.data.current.content}</Text></VStack>
      : <EmptyState title={t('ui.constitution.empty')} description={t('ui.constitution.empty_hint')} />}</Card>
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
