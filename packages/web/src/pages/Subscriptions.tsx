import { useEffect, useRef, useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Switch } from '@astryxdesign/core/Switch';
import { Spinner } from '@astryxdesign/core/Spinner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, PageHead, isOwnerRole, useAction, useApp, useFmtDate, useLoad } from '../ui';

export type SubscriptionKind = 'codex' | 'grok_build';
export interface Subscription {
  id: string; slug: string; name: string; providerType: string; modelName: string | null; enabled: boolean;
  authMode: string; authStatus: 'disconnected' | 'pending' | 'connected' | 'expired' | 'error';
  accountLabel: string | null; expiresAt: string | null; lastTestedAt: string | null; lastError: string | null;
  hasCredentials: boolean; isUpravaDefault: boolean; boundAgents: number;
}
interface Slot { providerType: SubscriptionKind; slug: string; name: string; model: string; exists: boolean; providerId: string | null }
interface SubscriptionsData { items: Subscription[]; slots: Slot[]; upravaDefaultProviderId: string | null }

const KINDS: SubscriptionKind[] = ['codex', 'grok_build'];

export function statusVariant(s: string): 'neutral' | 'info' | 'success' | 'warning' | 'error' {
  return s === 'connected' ? 'success' : s === 'pending' ? 'info' : s === 'expired' ? 'warning' : s === 'error' ? 'error' : 'neutral';
}

export function SubscriptionStatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  return <Badge label={t('ui.subs.status_' + status)} variant={statusVariant(status)} data-testid={'sub-status-' + status} />;
}

export function Subscriptions() {
  const { t } = useI18n(); const { me } = useApp();
  const owner = isOwnerRole(me);
  const data = useLoad<SubscriptionsData>(owner ? 'llm/subscriptions' : null);
  if (!owner) return <VStack gap={4}><PageHead title={t('ui.subs.title')} /><Banner status="warning" title={t('ui.subs.owner_only')} /></VStack>;
  return <VStack gap={4}>
    <PageHead title={t('ui.subs.title')} subtitle={t('ui.subs.subtitle')} actions={<Button label={t('ui.subs.reload')} size="sm" variant="secondary" onClick={() => data.reload()} />} />
    <ErrorBanner error={data.error} />
    {data.loading ? <Loading /> : data.data && <>
      <Grid columns={2} gap={4} className="g-2">
        {KINDS.map((kind) => {
          const slot = data.data!.slots.find((s) => s.providerType === kind);
          const item = slot?.providerId ? data.data!.items.find((p) => p.id === slot.providerId) : undefined;
          return <SubscriptionCard key={kind} kind={kind} slot={slot} item={item} onChanged={() => data.reload()} />;
        })}
      </Grid>
      <TrialRequest hasDefault={!!data.data.upravaDefaultProviderId} />
    </>}
  </VStack>;
}

function SubscriptionCard({ kind, slot, item, onChanged }: { kind: SubscriptionKind; slot?: Slot; item?: Subscription; onChanged: () => void }) {
  const { t } = useI18n(); const fmt = useFmtDate();
  const act = useAction();
  const [auth, setAuth] = useState(false);
  const [test, setTest] = useState<{ success: boolean; status: number; models: string[] } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [askDisconnect, setAskDisconnect] = useState(false);
  const connected = !!item && item.hasCredentials && item.authStatus !== 'disconnected';

  const ensure = async (): Promise<string> => {
    if (item) return item.id;
    const r = await api<Subscription>('POST', 'llm/subscriptions/ensure', { providerType: kind });
    return r.id;
  };
  const startAuth = () => act.run(async () => { await ensure(); setAuth(true); onChanged(); });
  const runTest = () => act.run(async () => {
    if (!item) return;
    setNotice(null);
    const r = await api('POST', `llm/subscriptions/${item.id}/test`, {});
    setTest({ success: r.success, status: r.status, models: r.models ?? [] });
    onChanged();
  });
  const refresh = () => act.run(async () => {
    if (!item) return;
    setTest(null);
    await api('POST', `llm/subscriptions/${item.id}/auth/refresh`, {});
    setNotice(t('ui.subs.refreshed')); onChanged();
  });
  const disconnect = () => act.run(async () => {
    if (!item) return;
    const r = await api('POST', `llm/subscriptions/${item.id}/disconnect`, {});
    setAskDisconnect(false); setTest(null); setAuth(false);
    setNotice(kind === 'grok_build' && r.revoked ? t('ui.subs.disconnected_revoked') : t('ui.subs.disconnected'));
    onChanged();
  });
  const setDefault = (enabled: boolean) => act.run(async () => {
    if (!item) return;
    await api('POST', `llm/subscriptions/${item.id}/set-uprava-default`, { enabled });
    onChanged();
  });

  return <Card padding={5} data-testid={'sub-card-' + kind}><VStack gap={3}>
    <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
      <VStack gap={0}>
        <Heading level={3}>{t('ui.subs.kind_' + kind)}</Heading>
        <Text type="supporting">{t('ui.subs.kind_' + kind + '_hint')}</Text>
      </VStack>
      <SubscriptionStatusBadge status={item?.authStatus ?? 'disconnected'} />
    </HStack>
    {item ? <VStack gap={1}>
      <HStack gap={2} wrap="wrap" vAlign="center"><Text type="supporting">{t('ui.subs.account')}</Text><Text type="body">{item.accountLabel ?? '—'}</Text></HStack>
      <HStack gap={2} wrap="wrap" vAlign="center"><Text type="supporting">{t('ui.subs.method')}</Text><Text type="body">{t('ui.subs.method_' + item.authMode)}</Text></HStack>
      <HStack gap={2} wrap="wrap" vAlign="center"><Text type="supporting">{t('ui.subs.model')}</Text><Text type="code">{item.modelName ?? slot?.model ?? '—'}</Text></HStack>
      <HStack gap={2} wrap="wrap" vAlign="center"><Text type="supporting">{t('ui.subs.expires')}</Text><Text type="body">{fmt(item.expiresAt)}</Text></HStack>
      <HStack gap={2} wrap="wrap" vAlign="center"><Text type="supporting">{t('ui.subs.last_tested')}</Text><Text type="body">{fmt(item.lastTestedAt)}</Text></HStack>
      <HStack gap={2} wrap="wrap" vAlign="center"><Text type="supporting">{t('ui.subs.bound_agents')}</Text><Badge label={String(item.boundAgents)} /></HStack>
      {item.lastError && <Banner status="warning" title={t('ui.subs.last_error', { error: item.lastError })} />}
      {!item.enabled && <Banner status="warning" title={t('ui.agents.provider_disabled')} />}
    </VStack> : <Text type="supporting">{t('ui.subs.not_added', { model: slot?.model ?? '' })}</Text>}

    <HStack gap={2} wrap="wrap">
      {!item && <Button label={t('ui.subs.add')} variant="secondary" size="sm" isLoading={act.busy} onClick={() => void act.run(async () => { await ensure(); onChanged(); })} data-testid={'sub-add-' + kind} />}
      <Button label={connected ? t('ui.subs.reauthorize') : t('ui.subs.authorize')} variant={connected ? 'secondary' : 'primary'} size="sm" isDisabled={act.busy}
        onClick={() => void (auth ? setAuth(false) : startAuth())} data-testid={'sub-auth-' + kind} />
      {connected && <>
        <Button label={t('ui.subs.test')} size="sm" variant="secondary" isLoading={act.busy} onClick={() => void runTest()} data-testid={'sub-test-' + kind} />
        {item!.authMode !== 'api_key' && <Button label={t('ui.subs.refresh_token')} size="sm" variant="secondary" isDisabled={act.busy} onClick={() => void refresh()} data-testid={'sub-refresh-' + kind} />}
        <Button label={t('ui.subs.disconnect')} size="sm" variant="destructive" isDisabled={act.busy} onClick={() => setAskDisconnect(true)} data-testid={'sub-disconnect-' + kind} />
      </>}
    </HStack>
    {askDisconnect && <Banner status="warning" title={t('ui.subs.disconnect_confirm')} endContent={<HStack gap={2}>
      <Button label={t('ui.common.cancel')} size="sm" variant="secondary" onClick={() => setAskDisconnect(false)} />
      <Button label={t('ui.subs.disconnect')} size="sm" variant="destructive" isLoading={act.busy} onClick={() => void disconnect()} data-testid={'sub-disconnect-confirm-' + kind} />
    </HStack>} />}
    {item && <Switch label={t('ui.subs.uprava_default')} description={t('ui.subs.uprava_default_hint')} value={item.isUpravaDefault}
      isDisabled={!connected || act.busy || !item.enabled} onChange={(v: boolean) => void setDefault(v)} data-testid={'sub-default-' + kind} />}
    {notice && <Banner status="success" title={notice} />}
    {test && <Banner status={test.success ? 'success' : 'error'} title={test.success ? t('ui.subs.test_success', { count: test.models.length }) : t('ui.subs.test_failed', { status: test.status || '—' })}
      description={test.models.length ? <HStack gap={1} wrap="wrap">{test.models.map((m) => <Badge key={m} label={m} />)}</HStack> : undefined} />}
    <ErrorBanner error={act.error} />
    {auth && item && <AuthPanel kind={kind} providerId={item.id} onClose={() => setAuth(false)} onConnected={() => { setAuth(false); setNotice(t('ui.subs.connected_done')); onChanged(); }} />}
  </VStack></Card>;
}

type AuthTab = 'device' | 'pkce' | 'import';

function AuthPanel({ kind, providerId, onClose, onConnected }: { kind: SubscriptionKind; providerId: string; onClose: () => void; onConnected: () => void }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<AuthTab>('device');
  return <Card padding={4} data-testid={'sub-auth-panel-' + kind}><VStack gap={3}>
    <HStack hAlign="between" vAlign="center"><Heading level={4}>{t('ui.subs.auth_title', { name: t('ui.subs.kind_' + kind) })}</Heading><Button label={t('ui.common.close')} size="sm" variant="ghost" onClick={onClose} /></HStack>
    <TabList value={tab} onChange={(v: string) => setTab(v as AuthTab)}>
      <Tab value="device" label={t('ui.subs.tab_device')} /><Tab value="pkce" label={t('ui.subs.tab_pkce')} /><Tab value="import" label={t('ui.subs.tab_import')} />
    </TabList>
    {tab === 'device' && <DeviceTab providerId={providerId} onConnected={onConnected} />}
    {tab === 'pkce' && <PkceTab kind={kind} providerId={providerId} onConnected={onConnected} />}
    {tab === 'import' && <ImportTab kind={kind} providerId={providerId} onConnected={onConnected} />}
  </VStack></Card>;
}

function DeviceTab({ providerId, onConnected }: { providerId: string; onConnected: () => void }) {
  const { t } = useI18n(); const fmt = useFmtDate();
  const act = useAction();
  const [flow, setFlow] = useState<{ flowId: string; userCode: string; verificationUri: string; verificationUriComplete: string | null; interval: number; expiresAt: string } | null>(null);
  const [state, setState] = useState<'idle' | 'waiting' | 'expired' | 'denied'>('idle');
  const [copied, setCopied] = useState(false);
  const done = useRef(onConnected); done.current = onConnected;

  const start = () => act.run(async () => {
    const r = await api('POST', `llm/subscriptions/${providerId}/auth/device/start`, {});
    setFlow(r); setState('waiting'); setCopied(false);
  });

  useEffect(() => {
    if (!flow || state !== 'waiting') return;
    let stopped = false; let timer: ReturnType<typeof setTimeout> | undefined;
    let interval = Math.max(2, flow.interval || 5);
    const tick = async () => {
      if (stopped) return;
      try {
        const r = await api('POST', `llm/subscriptions/${providerId}/auth/device/poll`, { flowId: flow.flowId });
        if (stopped) return;
        if (r.status === 'connected') { done.current(); return; }
        if (r.status === 'expired' || r.status === 'denied') { setState(r.status); return; }
        if (typeof r.interval === 'number' && r.interval > 0) interval = Math.max(2, r.interval);
      } catch { /* transient network error: keep polling until the flow expires */ }
      timer = setTimeout(() => void tick(), interval * 1000);
    };
    timer = setTimeout(() => void tick(), interval * 1000);
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [flow, state, providerId]);

  const copy = async () => { if (!flow) return; try { await navigator.clipboard.writeText(flow.userCode); setCopied(true); } catch { setCopied(false); } };

  return <VStack gap={3}>
    <Text type="supporting">{t('ui.subs.device_hint')}</Text>
    {!flow || state !== 'waiting' ? <HStack gap={2} wrap="wrap" vAlign="center">
      <Button label={flow ? t('ui.subs.device_new_code') : t('ui.subs.device_get_code')} variant="primary" size="sm" isLoading={act.busy} onClick={() => void start()} data-testid="sub-device-start" />
      {state === 'expired' && <Badge label={t('ui.subs.device_expired')} variant="warning" />}
      {state === 'denied' && <Badge label={t('ui.subs.device_denied')} variant="error" />}
    </HStack> : <VStack gap={2}>
      <Text type="supporting">{t('ui.subs.device_code_label')}</Text>
      <HStack gap={3} vAlign="center" wrap="wrap">
        <span className="sub-code" data-testid="sub-device-code" style={{ fontFamily: 'ui-monospace, monospace', fontSize: 32, fontWeight: 700, letterSpacing: 4 }}>{flow.userCode}</span>
        <Button label={copied ? t('ui.subs.copied') : t('ui.subs.copy')} size="sm" variant="secondary" onClick={() => void copy()} />
      </HStack>
      <HStack gap={2} vAlign="center" wrap="wrap">
        <Text type="supporting">{t('ui.subs.device_open')}</Text>
        <a href={flow.verificationUriComplete ?? flow.verificationUri} target="_blank" rel="noopener noreferrer" data-testid="sub-device-link">{flow.verificationUri}</a>
      </HStack>
      <HStack gap={2} vAlign="center"><Spinner size="sm" aria-hidden /><Text type="supporting">{t('ui.subs.device_waiting', { date: fmt(flow.expiresAt) })}</Text></HStack>
    </VStack>}
    <ErrorBanner error={act.error} />
  </VStack>;
}

function PkceTab({ kind, providerId, onConnected }: { kind: SubscriptionKind; providerId: string; onConnected: () => void }) {
  const { t } = useI18n();
  const act = useAction();
  const [flow, setFlow] = useState<{ flowId: string; authorizeUrl: string; redirectUri: string } | null>(null);
  const [redirect, setRedirect] = useState('');
  const start = () => act.run(async () => { setFlow(await api('POST', `llm/subscriptions/${providerId}/auth/pkce/start`, {})); setRedirect(''); });
  const complete = () => act.run(async () => {
    await api('POST', `llm/subscriptions/${providerId}/auth/pkce/complete`, { redirectUrl: redirect.trim(), flowId: flow?.flowId });
    onConnected();
  });
  return <VStack gap={3}>
    <Text type="supporting">{t('ui.subs.pkce_hint', { redirect: flow?.redirectUri ?? (kind === 'codex' ? 'http://localhost:1455/auth/callback' : 'http://127.0.0.1:56121/callback') })}</Text>
    {!flow ? <HStack><Button label={t('ui.subs.pkce_make_link')} variant="primary" size="sm" isLoading={act.busy} onClick={() => void start()} data-testid="sub-pkce-start" /></HStack>
      : <VStack gap={2}>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <a href={flow.authorizeUrl} target="_blank" rel="noopener noreferrer" data-testid="sub-pkce-link">{t('ui.subs.pkce_open')}</a>
          <Button label={t('ui.subs.pkce_make_link_again')} size="sm" variant="ghost" onClick={() => void start()} />
        </HStack>
        <TextInput label={t('ui.subs.pkce_redirect')} value={redirect} onChange={(v: string) => setRedirect(v)} placeholder={flow.redirectUri + '?code=…&state=…'} />
        <HStack><Button label={t('ui.subs.pkce_complete')} variant="primary" size="sm" isDisabled={!redirect.trim()} isLoading={act.busy} onClick={() => void complete()} data-testid="sub-pkce-complete" /></HStack>
      </VStack>}
    <ErrorBanner error={act.error} />
  </VStack>;
}

function ImportTab({ kind, providerId, onConnected }: { kind: SubscriptionKind; providerId: string; onConnected: () => void }) {
  const { t } = useI18n();
  const act = useAction();
  const [authJson, setAuthJson] = useState('');
  const [apiKey, setApiKey] = useState('');
  const file = kind === 'codex' ? '~/.codex/auth.json' : '~/.grok/auth.json';
  const submit = (useKey: boolean) => act.run(async () => {
    await api('POST', `llm/subscriptions/${providerId}/auth/import`, useKey ? { apiKey: apiKey.trim() } : { authJson: authJson.trim() });
    setAuthJson(''); setApiKey('');
    onConnected();
  });
  return <VStack gap={3}>
    <TextArea label={t('ui.subs.import_json', { file })} value={authJson} onChange={(v: string) => setAuthJson(v)} rows={6} description={t('ui.subs.import_hint')} />
    <HStack><Button label={t('ui.subs.import_submit')} variant="primary" size="sm" isDisabled={!authJson.trim()} isLoading={act.busy} onClick={() => void submit(false)} data-testid="sub-import-submit" /></HStack>
    <>
      <TextInput label={t(kind === 'codex' ? 'ui.subs.import_api_key_openai' : 'ui.subs.import_api_key')} value={apiKey} onChange={(v: string) => setApiKey(v)} type="password" isOptional description={t('ui.subs.import_api_key_hint')} />
      <HStack><Button label={t('ui.subs.import_api_key_submit')} variant="secondary" size="sm" isDisabled={apiKey.trim().length < 8} isLoading={act.busy} onClick={() => void submit(true)} data-testid={'sub-import-api-key-' + kind} /></HStack>
    </>
    <ErrorBanner error={act.error} />
  </VStack>;
}

function TrialRequest({ hasDefault }: { hasDefault: boolean }) {
  const { t } = useI18n();
  const act = useAction();
  const [prompt, setPrompt] = useState('');
  const [res, setRes] = useState<{ text: string; model: string; providerType: string; usage: { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null } } | null>(null);
  const send = () => act.run(async () => { setRes(null); setRes(await api('POST', 'llm/uprava/complete', { prompt: prompt.trim() })); });
  return <Card padding={5} data-testid="sub-trial"><VStack gap={3}>
    <Heading level={3}>{t('ui.subs.trial_title')}</Heading>
    <Text type="supporting">{t('ui.subs.trial_hint')}</Text>
    {!hasDefault && <Banner status="info" title={t('ui.subs.trial_no_default')} />}
    <TextArea label={t('ui.subs.trial_prompt')} value={prompt} onChange={(v: string) => setPrompt(v)} rows={3} />
    <HStack><Button label={t('ui.subs.trial_send')} variant="primary" size="sm" isDisabled={!prompt.trim() || !hasDefault} isLoading={act.busy} onClick={() => void send()} data-testid="sub-trial-send" /></HStack>
    <ErrorBanner error={act.error} />
    {res && <VStack gap={2}>
      <HStack gap={2} wrap="wrap"><Badge label={res.providerType} /><Badge label={res.model} />
        <Text type="supporting">{t('ui.subs.trial_usage', { input: res.usage?.inputTokens ?? '—', output: res.usage?.outputTokens ?? '—', total: res.usage?.totalTokens ?? '—' })}</Text></HStack>
      <pre style={{ whiteSpace: 'pre-wrap', margin: 0 }} data-testid="sub-trial-answer">{res.text}</pre>
    </VStack>}
  </VStack></Card>;
}
