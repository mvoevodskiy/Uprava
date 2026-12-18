import { useEffect, useRef, useState } from 'react';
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
import { ErrorBanner, Loading, PageHead, canManage, isOwnerRole, useAction, useApp, useLoad } from '../ui';

// priority column: lower number = tried first
const TYPES = ['grok_build', 'cursor_agent', 'codex', 'claude', 'qwen', 'openai_compatible'] as const;
const AUTH = ['subscription', 'cli_profile', 'api_key'] as const;
const EMPTY = { providerType: 'grok_build', slug: '', name: '', authMode: 'subscription', baseUrl: '', modelName: '', apiKey: '', priority: '100', companyId: '', extraParams: '' };

interface EditForm {
  id: string;
  slug: string;
  providerType: string;
  name: string;
  authMode: string;
  baseUrl: string;
  modelName: string;
  apiKey: string;
  priority: string;
  companyId: string;
  extraParams: string;
}

/** «Модели и подписки»: several instances per provider type; the API key is pasted directly and sealed on the server. */
export function Providers() {
  const { t } = useI18n(); const { me } = useApp(); const isOwner = canManage(me); const ownerRole = isOwnerRole(me);
  const list = useLoad<{ items: any[] }>('providers');
  const companies = useLoad<{ items: any[] }>('companies');
  const [f, setF] = useState({ ...EMPTY });
  const [edit, setEdit] = useState<EditForm | null>(null);
  const [keyFor, setKeyFor] = useState<string | null>(null);
  const [newKey, setNewKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const editPanelRef = useRef<HTMLDivElement | null>(null);
  const act = useAction();
  const items = list.data?.items ?? [];
  const coName = (id: string | null) => (id ? companies.data?.items.find((c) => c.id === id)?.name ?? '—' : t('ui.providers.holding_wide'));
  const active = items.filter((p) => p.enabled);

  useEffect(() => {
    if (edit && editPanelRef.current) {
      editPanelRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [edit?.id]);

  const startEdit = (p: any) => {
    setKeyFor(null);
    setNotice(null);
    act.clear();
    const extraObj = p.extraParams && typeof p.extraParams === 'object' && Object.keys(p.extraParams).length > 0 ? p.extraParams : null;
    setEdit({
      id: p.id,
      slug: p.slug,
      providerType: p.providerType,
      name: p.name ?? '',
      authMode: p.authMode ?? 'subscription',
      baseUrl: p.baseUrl ?? '',
      modelName: p.modelName ?? '',
      apiKey: '',
      priority: String(p.priority ?? 100),
      companyId: p.companyId ?? '',
      extraParams: extraObj ? JSON.stringify(extraObj, null, 2) : '',
    });
  };

  const saveEdit = () => act.run(async () => {
    if (!edit) return;
    let extra: Record<string, unknown> = {};
    if (edit.extraParams.trim()) {
      try { extra = JSON.parse(edit.extraParams); }
      catch { throw Object.assign(new Error(t('ui.providers.extra_invalid')), { code: 'provider.invalid_params' }); }
    }
    const apiKey = edit.apiKey.trim();
    const baseUrl = edit.baseUrl.trim();
    const modelName = edit.modelName.trim();
    setNotice(null);
    await api('PUT', `providers/${edit.id}`, {
      name: edit.name.trim(),
      authMode: apiKey ? 'api_key' : edit.authMode,
      baseUrl: baseUrl ? baseUrl : null,
      modelName: modelName ? modelName : null,
      apiKey: apiKey || undefined,
      priority: Number(edit.priority) || 100,
      companyId: edit.companyId ? edit.companyId : null,
      extraParams: extra,
    });
    const savedName = edit.name.trim() || edit.slug;
    setEdit(null);
    setNotice(t('ui.providers.updated', { name: savedName }));
    list.reload();
  });

  const another = (p: any) => setF({ ...EMPTY, providerType: p.providerType, authMode: p.authMode, baseUrl: p.baseUrl ?? '', modelName: p.modelName ?? '', slug: `${p.slug}-2`, name: `${p.name} 2` });
  const submit = () => act.run(async () => {
    let extra: Record<string, unknown> | undefined;
    if (f.extraParams.trim()) { try { extra = JSON.parse(f.extraParams); } catch { throw Object.assign(new Error(t('ui.providers.extra_invalid')), { code: 'provider.invalid_params' }); } }
    const apiKey = f.apiKey.trim();
    setNotice(null);
    await api('POST', 'providers', {
      slug: f.slug.trim() || undefined, name: f.name, providerType: f.providerType, authMode: apiKey ? 'api_key' : f.authMode, baseUrl: f.baseUrl || undefined, modelName: f.modelName || undefined,
      apiKey: apiKey || undefined, priority: Number(f.priority) || 100, companyId: f.companyId || undefined, extraParams: extra,
    });
    setF({ ...EMPTY }); if (apiKey) setNotice(t('ui.providers.key_saved')); list.reload();
  });
  const toggle = (p: any) => act.run(async () => { await (p.enabled ? api('DELETE', `providers/${p.id}`) : api('PUT', `providers/${p.id}`, { enabled: true })); list.reload(); });
  const makeDefault = (p: any) => act.run(async () => { setNotice(null); await api('POST', `providers/${p.id}/default`, { enabled: true }); setNotice(t('ui.providers.default_set', { name: p.name })); list.reload(); });
  const saveKey = (p: any) => act.run(async () => {
    await api('PUT', `providers/${p.id}`, { apiKey: newKey.trim() });
    setNewKey(''); setKeyFor(null); setNotice(t('ui.providers.key_saved')); list.reload();
  });
  const scopeOptions = [{ value: '', label: t('ui.providers.holding_wide') }, ...(companies.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }))];

  return <VStack gap={4}>
    <PageHead title={t('ui.providers.title')} subtitle={t('ui.providers.subtitle')} />
    <Grid columns={3} gap={3} className="g-3">
      <Card padding={4}><VStack gap={1}><Text type="supporting">{t('ui.providers.active')}</Text><Heading level={2}>{active.length}</Heading></VStack></Card>
      <Card padding={4}><VStack gap={1}><Text type="supporting">{t('ui.providers.types_in_use')}</Text><Heading level={2}>{new Set(active.map((p) => p.providerType)).size}</Heading></VStack></Card>
      <Card padding={4}><VStack gap={1}><Text type="supporting">{t('ui.providers.templates')}</Text><Heading level={2}>{items.length - active.length}</Heading></VStack></Card>
    </Grid>
    <Banner status="info" title={t('ui.providers.secrets_title')} description={t('ui.providers.secrets_hint')} />
    {notice && <Banner status="success" title={notice} />}
    <ErrorBanner error={act.error} />
    {isOwner && edit && <div ref={editPanelRef}><Card padding={5} data-testid="provider-edit-panel"><VStack gap={3}>
      <HStack hAlign="between" vAlign="center" gap={2}>
        <VStack gap={0}>
          <Heading level={3}>{t('ui.providers.edit_title', { name: edit.name || edit.slug })}</Heading>
          <HStack gap={2} vAlign="center">
            <Badge label={t(`ui.provider_type.${edit.providerType}`)} />
            <Text type="code">{edit.slug}</Text>
          </HStack>
        </VStack>
      </HStack>
      <Grid columns={3} gap={3} className="g-3">
        <TextInput label={t('ui.providers.name')} value={edit.name} onChange={(v: string) => setEdit({ ...edit, name: v })} />
        <Selector label={t('ui.providers.auth_mode')} value={edit.apiKey.trim() ? 'api_key' : edit.authMode} onChange={(v: string) => setEdit({ ...edit, authMode: v })} options={AUTH.map((x) => ({ value: x, label: t(`ui.auth_mode.${x}`) }))} />
        <TextInput label={t('ui.providers.base_url')} value={edit.baseUrl} onChange={(v: string) => setEdit({ ...edit, baseUrl: v })} placeholder="https://api.openai.com/v1" description={t('ui.providers.base_url_hint')} />
        <TextInput label={t('ui.providers.model')} value={edit.modelName} onChange={(v: string) => setEdit({ ...edit, modelName: v })} />
        {ownerRole && <TextInput label={t('ui.providers.api_key')} value={edit.apiKey} onChange={(v: string) => setEdit({ ...edit, apiKey: v })} type="password" placeholder="sk-..." description={t('ui.providers.api_key_keep_hint')} isOptional />}
        <TextInput label={t('ui.providers.priority')} value={edit.priority} onChange={(v: string) => setEdit({ ...edit, priority: v })} />
        <Selector label={t('ui.providers.scope')} value={edit.companyId} onChange={(v: string) => setEdit({ ...edit, companyId: v })} options={scopeOptions} />
      </Grid>
      <TextInput label={t('ui.providers.extra_params')} value={edit.extraParams} onChange={(v: string) => setEdit({ ...edit, extraParams: v })} placeholder='{"temperature": 0.2}' description={t('ui.providers.extra_hint')} />
      <HStack gap={2} hAlign="end">
        <Button label={t('ui.common.cancel')} variant="secondary" onClick={() => setEdit(null)} />
        <Button label={t('ui.common.save')} variant="primary" isDisabled={!edit.name.trim() || (edit.providerType === 'openai_compatible' && !edit.baseUrl.trim())} isLoading={act.busy} onClick={() => void saveEdit()} data-testid="provider-edit-save" />
      </HStack>
    </VStack></Card></div>}
    <Card padding={0}><Table idKey="id" data={items} columns={[
      { key: 'name', header: t('ui.providers.name'), width: proportional(2), renderCell: (p: any) => <VStack gap={0}><Text type="label">{p.name}</Text><Text type="code">{p.slug}</Text>
        {p.isUpravaDefault && <Badge label={t('ui.providers.default_badge')} variant="info" />}</VStack> },
      { key: 'type', header: t('ui.providers.type'), width: pixel(150), renderCell: (p: any) => <Badge label={t(`ui.provider_type.${p.providerType}`)} /> },
      { key: 'auth', header: t('ui.providers.auth_mode'), width: proportional(2), renderCell: (p: any) => <VStack gap={0}><Text>{t(`ui.auth_mode.${p.authMode}`)}</Text>
        <Text type="supporting">{p.hasCredentials ? t('ui.providers.key_stored') : p.hasSecret ? p.secretRef : t('ui.providers.no_secret')}</Text></VStack> },
      { key: 'model', header: t('ui.providers.model'), width: proportional(2), renderCell: (p: any) => <VStack gap={0}><Text>{p.modelName ?? '—'}</Text>{p.baseUrl && <Text type="supporting">{p.baseUrl}</Text>}</VStack> },
      { key: 'scope', header: t('ui.providers.scope'), width: pixel(130), renderCell: (p: any) => <Text>{coName(p.companyId)}</Text> },
      { key: 'priority', header: '№', width: pixel(56), renderCell: (p: any) => <Text>{p.priority}</Text> },
      { key: 'state', header: t('ui.providers.state'), width: pixel(110), renderCell: (p: any) => <Badge label={t(p.enabled ? 'ui.providers.enabled' : 'ui.providers.disabled')} variant={p.enabled ? 'success' : 'neutral'} /> },
      ...(isOwner ? [{ key: 'act', header: '', width: pixel(190), renderCell: (p: any) => <VStack gap={1}>
        <Button label={t('ui.common.edit')} size="sm" variant="secondary" onClick={() => startEdit(p)} data-testid={'provider-edit-' + p.slug} />
        {ownerRole && p.enabled && !p.isUpravaDefault && <Button label={t('ui.providers.make_default')} size="sm" variant="secondary" isDisabled={act.busy} onClick={() => void makeDefault(p)} data-testid={'provider-default-' + p.slug} />}
        {ownerRole && <Button label={t(p.hasCredentials ? 'ui.providers.update_key' : 'ui.providers.set_key')} size="sm" variant="ghost"
          onClick={() => { setEdit(null); setKeyFor(keyFor === p.id ? null : p.id); setNewKey(''); }} data-testid={'provider-key-' + p.slug} />}
        <Button label={t(p.enabled ? 'ui.providers.disable' : 'ui.providers.enable')} size="sm" variant="secondary" onClick={() => void toggle(p)} />
        <Button label={t('ui.providers.add_another')} size="sm" variant="ghost" onClick={() => another(p)} />
      </VStack> }] : []),
    ]} /></Card>
    {list.loading && <Loading />}
    {isOwner && ownerRole && keyFor && (() => { const p = items.find((x) => x.id === keyFor); return p ? <Card padding={4} data-testid="provider-key-panel"><VStack gap={3}>
      <Heading level={4}>{t('ui.providers.key_panel_title', { name: p.name })}</Heading>
      <TextInput label={t('ui.providers.api_key')} value={newKey} onChange={(v: string) => setNewKey(v)} type="password" placeholder="sk-..." description={t('ui.providers.api_key_hint')} />
      <HStack gap={2} hAlign="end">
        <Button label={t('ui.common.cancel')} variant="secondary" onClick={() => { setKeyFor(null); setNewKey(''); }} />
        <Button label={t('ui.common.save')} variant="primary" isDisabled={newKey.trim().length < 8} isLoading={act.busy} onClick={() => void saveKey(p)} data-testid="provider-key-save" />
      </HStack>
    </VStack></Card> : null; })()}
    {isOwner && <Card padding={5}><VStack gap={3}>
      <Heading level={3}>{t('ui.providers.add')}</Heading>
      <Text type="supporting">{t('ui.providers.add_hint')}</Text>
      <Grid columns={3} gap={3} className="g-3">
        <Selector label={t('ui.providers.type')} value={f.providerType} onChange={(v: string) => setF({ ...f, providerType: v })} options={TYPES.map((x) => ({ value: x, label: t(`ui.provider_type.${x}`) }))} />
        <TextInput label={t('ui.providers.slug')} value={f.slug} onChange={(v) => setF({ ...f, slug: v })} placeholder="lowrouter-grok" description={t('ui.providers.slug_hint')} isOptional />
        <TextInput label={t('ui.providers.name')} value={f.name} onChange={(v) => setF({ ...f, name: v })} />
        <Selector label={t('ui.providers.auth_mode')} value={f.apiKey.trim() ? 'api_key' : f.authMode} onChange={(v: string) => setF({ ...f, authMode: v })} options={AUTH.map((x) => ({ value: x, label: t(`ui.auth_mode.${x}`) }))} />
        <TextInput label={t('ui.providers.base_url')} value={f.baseUrl} onChange={(v) => setF({ ...f, baseUrl: v })} placeholder={f.providerType === 'openai_compatible' ? 'https://api.openai.com/v1' : 'https://llm.example.com/v1'} description={f.providerType === 'openai_compatible' ? t('ui.providers.base_url_hint') : undefined} />
        <TextInput label={t('ui.providers.model')} value={f.modelName} onChange={(v) => setF({ ...f, modelName: v })} />
        <TextInput label={t('ui.providers.api_key')} value={f.apiKey} onChange={(v: string) => setF({ ...f, apiKey: v })} type="password" placeholder="sk-..." description={t('ui.providers.api_key_hint')} isOptional />
        <TextInput label={t('ui.providers.priority')} value={f.priority} onChange={(v) => setF({ ...f, priority: v })} />
        <Selector label={t('ui.providers.scope')} value={f.companyId} onChange={(v: string) => setF({ ...f, companyId: v })} options={scopeOptions} />
      </Grid>
      <TextInput label={t('ui.providers.extra_params')} value={f.extraParams} onChange={(v) => setF({ ...f, extraParams: v })} placeholder='{"temperature": 0.2}' description={t('ui.providers.extra_hint')} />
      <HStack hAlign="end"><Button label={t('ui.common.add')} variant="primary" onClick={() => void submit()} /></HStack>
    </VStack></Card>}
  </VStack>;
}
