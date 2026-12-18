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
import { ErrorBanner, Loading, PageHead, canManage, useAction, useApp, useLoad } from '../ui';

// priority column: lower number = tried first
const TYPES = ['grok_build', 'cursor_agent', 'codex', 'claude', 'qwen', 'openai_compatible'] as const;
const AUTH = ['subscription', 'cli_profile', 'api_key'] as const;
const EMPTY = { providerType: 'grok_build', slug: '', name: '', authMode: 'subscription', baseUrl: '', modelName: '', secretRef: '', priority: '100', companyId: '', extraParams: '' };

/** «Модели и подписки»: several instances per provider type; only secret references, never key values. */
export function Providers() {
  const { t } = useI18n(); const { me } = useApp(); const isOwner = canManage(me);
  const list = useLoad<{ items: any[] }>('providers');
  const companies = useLoad<{ items: any[] }>('companies');
  const [f, setF] = useState({ ...EMPTY });
  const act = useAction();
  const items = list.data?.items ?? [];
  const coName = (id: string | null) => (id ? companies.data?.items.find((c) => c.id === id)?.name ?? '—' : t('ui.providers.holding_wide'));
  const active = items.filter((p) => p.enabled);
  const another = (p: any) => setF({ ...EMPTY, providerType: p.providerType, authMode: p.authMode, baseUrl: p.baseUrl ?? '', modelName: p.modelName ?? '', slug: `${p.slug}-2`, name: `${p.name} 2` });
  const submit = () => act.run(async () => {
    let extra: Record<string, unknown> | undefined;
    if (f.extraParams.trim()) { try { extra = JSON.parse(f.extraParams); } catch { throw Object.assign(new Error(t('ui.providers.extra_invalid')), { code: 'provider.invalid_params' }); } }
    await api('POST', 'providers', {
      slug: f.slug, name: f.name, providerType: f.providerType, authMode: f.authMode, baseUrl: f.baseUrl || undefined, modelName: f.modelName || undefined,
      secretRef: f.secretRef || undefined, priority: Number(f.priority) || 100, companyId: f.companyId || undefined, extraParams: extra,
    });
    setF({ ...EMPTY }); list.reload();
  });
  const toggle = (p: any) => act.run(async () => { await (p.enabled ? api('DELETE', `providers/${p.id}`) : api('PUT', `providers/${p.id}`, { enabled: true })); list.reload(); });
  return <VStack gap={4}>
    <PageHead title={t('ui.providers.title')} subtitle={t('ui.providers.subtitle')} />
    <Grid columns={3} gap={3} className="g-3">
      <Card padding={4}><VStack gap={1}><Text type="supporting">{t('ui.providers.active')}</Text><Heading level={2}>{active.length}</Heading></VStack></Card>
      <Card padding={4}><VStack gap={1}><Text type="supporting">{t('ui.providers.types_in_use')}</Text><Heading level={2}>{new Set(active.map((p) => p.providerType)).size}</Heading></VStack></Card>
      <Card padding={4}><VStack gap={1}><Text type="supporting">{t('ui.providers.templates')}</Text><Heading level={2}>{items.length - active.length}</Heading></VStack></Card>
    </Grid>
    <Banner status="info" title={t('ui.providers.secrets_title')} description={t('ui.providers.secrets_hint')} />
    <ErrorBanner error={act.error} />
    <Card padding={0}><Table idKey="id" data={items} columns={[
      { key: 'name', header: t('ui.providers.name'), width: proportional(2), renderCell: (p: any) => <VStack gap={0}><Text type="label">{p.name}</Text><Text type="code">{p.slug}</Text></VStack> },
      { key: 'type', header: t('ui.providers.type'), width: pixel(150), renderCell: (p: any) => <Badge label={t(`ui.provider_type.${p.providerType}`)} /> },
      { key: 'auth', header: t('ui.providers.auth_mode'), width: proportional(2), renderCell: (p: any) => <VStack gap={0}><Text>{t(`ui.auth_mode.${p.authMode}`)}</Text><Text type="supporting">{p.hasSecret ? p.secretRef : t('ui.providers.no_secret')}</Text></VStack> },
      { key: 'model', header: t('ui.providers.model'), width: proportional(2), renderCell: (p: any) => <VStack gap={0}><Text>{p.modelName ?? '—'}</Text>{p.baseUrl && <Text type="supporting">{p.baseUrl}</Text>}</VStack> },
      { key: 'scope', header: t('ui.providers.scope'), width: pixel(130), renderCell: (p: any) => <Text>{coName(p.companyId)}</Text> },
      { key: 'priority', header: '№', width: pixel(56), renderCell: (p: any) => <Text>{p.priority}</Text> },
      { key: 'state', header: t('ui.providers.state'), width: pixel(110), renderCell: (p: any) => <Badge label={t(p.enabled ? 'ui.providers.enabled' : 'ui.providers.disabled')} variant={p.enabled ? 'success' : 'neutral'} /> },
      ...(isOwner ? [{ key: 'act', header: '', width: pixel(130), renderCell: (p: any) => <VStack gap={1}>
        <Button label={t(p.enabled ? 'ui.providers.disable' : 'ui.providers.enable')} size="sm" variant="secondary" onClick={() => void toggle(p)} />
        <Button label={t('ui.providers.add_another')} size="sm" variant="ghost" onClick={() => another(p)} />
      </VStack> }] : []),
    ]} /></Card>
    {list.loading && <Loading />}
    {isOwner && <Card padding={5}><VStack gap={3}>
      <Heading level={3}>{t('ui.providers.add')}</Heading>
      <Text type="supporting">{t('ui.providers.add_hint')}</Text>
      <Grid columns={3} gap={3} className="g-3">
        <Selector label={t('ui.providers.type')} value={f.providerType} onChange={(v: string) => setF({ ...f, providerType: v })} options={TYPES.map((x) => ({ value: x, label: t(`ui.provider_type.${x}`) }))} />
        <TextInput label={t('ui.providers.slug')} value={f.slug} onChange={(v) => setF({ ...f, slug: v })} placeholder="grok-team-b" />
        <TextInput label={t('ui.providers.name')} value={f.name} onChange={(v) => setF({ ...f, name: v })} />
        <Selector label={t('ui.providers.auth_mode')} value={f.authMode} onChange={(v: string) => setF({ ...f, authMode: v })} options={AUTH.map((x) => ({ value: x, label: t(`ui.auth_mode.${x}`) }))} />
        <TextInput label={t('ui.providers.base_url')} value={f.baseUrl} onChange={(v) => setF({ ...f, baseUrl: v })} placeholder="https://llm.example.com/v1" description={f.providerType === 'openai_compatible' ? t('ui.providers.base_url_required') : undefined} />
        <TextInput label={t('ui.providers.model')} value={f.modelName} onChange={(v) => setF({ ...f, modelName: v })} />
        <TextInput label={t('ui.providers.secret_ref')} value={f.secretRef} onChange={(v) => setF({ ...f, secretRef: v })} placeholder="vault://grok/team-b" description={t('ui.providers.secret_ref_hint')} />
        <TextInput label={t('ui.providers.priority')} value={f.priority} onChange={(v) => setF({ ...f, priority: v })} />
        <Selector label={t('ui.providers.scope')} value={f.companyId} onChange={(v: string) => setF({ ...f, companyId: v })} options={[{ value: '', label: t('ui.providers.holding_wide') }, ...(companies.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
      </Grid>
      <TextInput label={t('ui.providers.extra_params')} value={f.extraParams} onChange={(v) => setF({ ...f, extraParams: v })} placeholder='{"temperature": 0.2}' description={t('ui.providers.extra_hint')} />
      <HStack hAlign="end"><Button label={t('ui.common.add')} variant="primary" onClick={() => void submit()} /></HStack>
    </VStack></Card>}
  </VStack>;
}
