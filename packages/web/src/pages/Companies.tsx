import { useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Switch } from '@astryxdesign/core/Switch';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import { api, ApiError } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, PageHead, SettingLink, StatusBadge, canManage, roleOf, isOwnerRole, useAction, useApp, useFmtDate, useLoad } from '../ui';
import { runTools } from './AuditRuns';
import { AgentLink, CompanyLink } from '../components/EntityNav';

export function Companies() {
  const { t } = useI18n();
  const [tab, setTab] = useState('companies');
  const companies = useLoad<{ items: any[] }>('companies');
  return <VStack gap={4}>
    <PageHead title={t('ui.companies.title')} subtitle={t('ui.companies.subtitle')} />
    <TabList value={tab} onChange={(v: string) => setTab(v)}>
      <Tab value="companies" label={t('ui.companies.tab_companies')} /><Tab value="initiatives" label={t('ui.initiatives.tab')} /><Tab value="repos" label={t('ui.companies.tab_repos')} /><Tab value="agents" label={t('ui.companies.tab_agents')} /><Tab value="autonomy" label={t('ui.companies.tab_autonomy')} />
    </TabList>
    {tab === 'companies' && <CompanyList companies={companies} />}
    {tab === 'initiatives' && <Initiatives companies={companies.data?.items ?? []} />}
    {tab === 'repos' && <Repos companies={companies.data?.items ?? []} />}
    {tab === 'agents' && <Agents companies={companies.data?.items ?? []} />}
    {tab === 'autonomy' && <Autonomy companies={companies.data?.items ?? []} />}
  </VStack>;
}

function CompanyList({ companies }: { companies: ReturnType<typeof useLoad<{ items: any[] }>> }) {
  const { t, money } = useI18n(); const { me } = useApp();
  const manage = canManage(me);
  const [open, setOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [f, setF] = useState({ name: '', slug: '', budget: '' });
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null);
  const [archiveAsk, setArchiveAsk] = useState<string | null>(null);
  const act = useAction();
  const bal = useLoad<{ items: any[] }>('treasury/balances');
  // Card metrics: agents, initiative progress and AI spend per company (AI spend only for roles that may read it).
  const agentsAll = useLoad<{ items: any[] }>('agents');
  const inisAll = useLoad<{ items: any[] }>('initiatives');
  const seesLlmCosts = ['owner', 'accountant', 'director', 'auditor'].includes(roleOf(me));
  const llmCosts = useLoad<{ items: any[] }>(seesLlmCosts ? 'treasury/llm-costs' : null);
  const archivedList = useLoad<{ items: any[] }>(showArchived ? 'companies?includeArchived=true' : null, [showArchived]);
  const reload = () => { companies.reload(); if (showArchived) archivedList.reload(); };
  const items: any[] = showArchived ? (archivedList.data?.items ?? []) : (companies.data?.items ?? []);
  const create = () => act.run(async () => {
    const rub = f.budget.trim() === '' ? undefined : Number(f.budget.replace(/[\s,]/g, ''));
    await api('POST', 'companies', { name: f.name, slug: f.slug, role: 'operating', monthlyBudgetMinor: rub === undefined || Number.isNaN(rub) ? undefined : Math.round(rub * 100) });
    setOpen(false); setF({ name: '', slug: '', budget: '' }); reload();
  });
  const saveName = () => act.run(async () => {
    if (!edit) return;
    await api('PATCH', `companies/${edit.id}`, { name: edit.name.trim() });
    setEdit(null); reload();
  });
  const setArchived = (id: string, archived: boolean) => act.run(async () => {
    await api('PATCH', `companies/${id}`, { archived });
    setArchiveAsk(null); reload();
  });
  return <VStack gap={4}>
    <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
      {manage ? <Switch label={t('ui.companies.show_archived')} value={showArchived} onChange={(v: boolean) => { setShowArchived(v); setArchiveAsk(null); }} /> : <span />}
      {manage && <Button label={t('ui.companies.new')} variant="primary" onClick={() => setOpen(!open)} data-testid="new-company" />}
    </HStack>
    {open && manage && <Card padding={5}><VStack gap={3}>
      <Heading level={3}>{t('ui.companies.wizard')}</Heading>
      <Grid columns={3} gap={3} className="g-3">
        <TextInput label={t('ui.companies.name')} value={f.name} onChange={(v) => setF({ ...f, name: v })} />
        <TextInput label={t('ui.companies.slug')} value={f.slug} onChange={(v) => setF({ ...f, slug: v })} description={t('ui.companies.slug_hint')} />
        <TextInput label={t('ui.companies.budget')} value={f.budget} onChange={(v) => setF({ ...f, budget: v })} isRequired description={t('ui.companies.budget_hint')} />
      </Grid>
      <ErrorBanner error={act.error} />
      <HStack gap={2} hAlign="end"><Button label={t('ui.common.cancel')} variant="secondary" onClick={() => setOpen(false)} /><Button label={t('ui.common.create')} variant="primary" onClick={() => void create()} isLoading={act.busy} /></HStack>
    </VStack></Card>}
    {!open && <ErrorBanner error={act.error} />}
    <Grid columns={3} gap={4} className="g-3">{items.map((c) => <Card key={c.id} padding={5}><VStack gap={2}>
      <HStack hAlign="between" vAlign="center"><Heading level={3}><CompanyLink id={c.id} name={c.name} /></Heading><HStack gap={1}><Badge label={t(`ui.company_role.${c.role}`)} />{c.status && c.status !== 'active' ? <StatusBadge status={c.status} /> : (c.archived_at && <Badge label={t('ui.companies.archived')} variant="warning" />)}</HStack></HStack>
      <Text type="code" color="secondary">{c.slug}</Text>
      <Text type="supporting">{t('ui.companies.subaccount')}: {money(bal.data?.items.find((b) => b.company_id === c.id)?.balance_minor ?? 0)}</Text>
      <CompanyMetrics c={c} agents={agentsAll.data?.items} initiatives={inisAll.data?.items} llm={seesLlmCosts ? llmCosts.data?.items : undefined} showLlm={seesLlmCosts} />
      {manage && edit?.id === c.id && <VStack gap={2}>
        <TextInput label={t('ui.companies.name')} value={edit!.name} onChange={(v) => setEdit({ id: c.id, name: v })} htmlName={`company-name-${c.id}`} onEnter={() => { if (edit!.name.trim()) void saveName(); }} />
        <HStack gap={2} hAlign="end"><Button label={t('ui.common.cancel')} size="sm" variant="ghost" onClick={() => setEdit(null)} /><Button label={t('ui.common.save')} size="sm" variant="primary" isDisabled={!edit!.name.trim()} isLoading={act.busy} onClick={() => void saveName()} data-testid={`save-company-${c.id}`} /></HStack>
      </VStack>}
      {manage && archiveAsk === c.id && <Banner status="warning" title={t('ui.companies.archive_confirm', { name: c.name })} description={t('ui.companies.archive_hint')}
        endContent={<HStack gap={1}><Button label={t('ui.companies.archive')} size="sm" variant="destructive" isLoading={act.busy} onClick={() => void setArchived(c.id, true)} data-testid={`archive-confirm-${c.id}`} /><Button label={t('ui.common.cancel')} size="sm" variant="ghost" onClick={() => setArchiveAsk(null)} /></HStack>} />}
      {manage && edit?.id !== c.id && archiveAsk !== c.id && <HStack gap={2} wrap="wrap">
        <Button label={t('ui.companies.rename')} size="sm" variant="secondary" onClick={() => { setEdit({ id: c.id, name: c.name }); setArchiveAsk(null); }} data-testid={`rename-company-${c.id}`} />
        {c.archived_at
          ? <Button label={t('ui.companies.unarchive')} size="sm" variant="ghost" isLoading={act.busy} onClick={() => void setArchived(c.id, false)} />
          : <Button label={t('ui.companies.archive')} size="sm" variant="ghost" onClick={() => { setArchiveAsk(c.id); setEdit(null); }} data-testid={`archive-company-${c.id}`} />}
      </HStack>}
    </VStack></Card>)}</Grid>
    {companies.loading && <Loading />}
    {showArchived && <ErrorBanner error={archivedList.error} />}
  </VStack>;
}

/** Ruble tariff of grok-4.7 used for the AI spend estimate: ₽ per 1M input / output tokens. */
export const GROK47_RUB_PER_1M = { input: 8.34, output: 25.01 };
export function llmRubEstimate(x: { inputTokens?: unknown; outputTokens?: unknown } | undefined): number {
  return (Number(x?.inputTokens ?? 0) * GROK47_RUB_PER_1M.input + Number(x?.outputTokens ?? 0) * GROK47_RUB_PER_1M.output) / 1_000_000;
}
export function fmtRub(v: number): string {
  return v.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: v > 0 && v < 0.01 ? 4 : 2 });
}

/** Agents count, initiative progress and budget / AI spend on a company card. */
function CompanyMetrics({ c, agents, initiatives, llm, showLlm }: { c: any; agents?: any[]; initiatives?: any[]; llm?: any[]; showLlm: boolean }) {
  const { t, money } = useI18n();
  const mine = (agents ?? []).filter((a) => a.company_id === c.id);
  const active = mine.filter((a) => (a.status ?? 'active') === 'active').length;
  const inis = (initiatives ?? []).filter((i) => i.company_id === c.id && i.status !== 'cancelled');
  const done = inis.filter((i) => i.status === 'done').length;
  const pct = inis.length ? Math.round((done / inis.length) * 100) : 0;
  const spend = (llm ?? []).find((x) => x.companyId === c.id);
  const budget = Number(c.monthly_budget_minor ?? 0);
  return <VStack gap={1} data-testid={`company-metrics-${c.id}`} className="company-metrics">
    <Text type="supporting" data-testid={`company-agents-${c.id}`}>{t('ui.companies.card_agents', { count: mine.length, active })}</Text>
    <Text type="supporting" data-testid={`company-progress-${c.id}`}>{inis.length ? t('ui.companies.card_progress', { done, total: inis.length, pct }) : t('ui.companies.card_progress_none')}</Text>
    {inis.length > 0 && <div className="company-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><div style={{ width: `${pct}%` }} /></div>}
    <Text type="supporting">{t('ui.companies.card_budget', { budget: money(budget) })}</Text>
    {showLlm && <Text type="supporting" data-testid={`company-llm-${c.id}`}>{t('ui.companies.card_llm_spend', { rub: fmtRub(llmRubEstimate(spend)), runs: Number(spend?.runs ?? 0) })}</Text>}
  </VStack>;
}

const INITIATIVE_TYPES = ['OWNER_DIRECTED', 'OWNER_SPONSORED_COMMERCIAL', 'AUTONOMOUS_COMMERCIAL', 'CLIENT_DELIVERY', 'INTERNAL_CAPABILITY', 'PARTNER_FUNDED'];
const INITIATIVE_STATUSES = ['planned', 'active', 'paused', 'done', 'cancelled'];

function Initiatives({ companies }: { companies: any[] }) {
  const { t, money } = useI18n(); const { me } = useApp();
  const manage = canManage(me);
  const inis = useLoad<{ items: any[] }>('initiatives');
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [f, setF] = useState({ companyId: '', type: 'CLIENT_DELIVERY', title: '', budget: '' });
  const coName = (id: string) => companies.find((c) => c.id === id)?.name ?? '—';
  const rows = (inis.data?.items ?? []).filter((i) => !filter || i.company_id === filter);
  const create = () => act.run(async () => {
    const rub = f.budget.trim() === '' ? undefined : Number(f.budget.replace(/[\s,]/g, '').replace(',', '.'));
    await api('POST', 'initiatives', { companyId: f.companyId, type: f.type, title: f.title.trim(), budgetMinor: rub === undefined || Number.isNaN(rub) ? undefined : Math.round(rub * 100) });
    setOpen(false); setF({ ...f, title: '', budget: '' }); inis.reload();
  });
  const setStatus = (id: string, status: string) => act.run(async () => { await api('PATCH', `initiatives/${id}`, { status }); inis.reload(); });
  return <VStack gap={4}>
    <HStack hAlign="between" vAlign="end" gap={3} wrap="wrap">
      <Selector label={t('ui.common.company')} value={filter} onChange={(v: string) => setFilter(v)} options={[{ value: '', label: t('ui.common.all') }, ...companies.map((c) => ({ value: c.id, label: c.name }))]} />
      {manage && <Button label={t('ui.initiatives.new')} variant="primary" onClick={() => setOpen(!open)} data-testid="new-initiative" />}
    </HStack>
    {open && manage && <Card padding={5}><VStack gap={3}>
      <Heading level={3}>{t('ui.initiatives.new')}</Heading>
      <Grid columns={2} gap={3} className="g-2">
        <Selector label={t('ui.common.company')} value={f.companyId} onChange={(v: string) => setF({ ...f, companyId: v })} options={companies.map((c) => ({ value: c.id, label: c.name }))} />
        <Selector label={t('ui.initiatives.type')} value={f.type} onChange={(v: string) => setF({ ...f, type: v })} options={INITIATIVE_TYPES.map((x) => ({ value: x, label: t('ui.initiative_type.' + x.toLowerCase()) }))} />
        <TextInput label={t('ui.initiatives.title')} value={f.title} onChange={(v) => setF({ ...f, title: v })} />
        <TextInput label={t('ui.initiatives.budget')} value={f.budget} onChange={(v) => setF({ ...f, budget: v })} isOptional />
      </Grid>
      <ErrorBanner error={act.error} />
      <HStack gap={2} hAlign="end"><Button label={t('ui.common.cancel')} variant="secondary" onClick={() => setOpen(false)} /><Button label={t('ui.common.create')} variant="primary" isDisabled={!f.companyId || !f.title.trim()} isLoading={act.busy} onClick={() => void create()} data-testid="create-initiative" /></HStack>
    </VStack></Card>}
    {!open && <ErrorBanner error={act.error} />}
    <ErrorBanner error={inis.error} />
    {inis.loading ? <Loading /> : rows.length === 0 ? <Text type="supporting">{t('ui.initiatives.empty')}</Text>
    : <Card padding={0}><Table idKey="id" data={rows} columns={[
      { key: 't', header: t('ui.initiatives.title'), width: proportional(1.6), renderCell: (i: any) => <VStack gap={0}><Text type="label">{i.title}</Text><Text type="supporting">{t('ui.initiative_type.' + String(i.type).toLowerCase())}</Text></VStack> },
      { key: 'c', header: t('ui.common.company'), width: proportional(1), renderCell: (i: any) => <Text type="body">{coName(i.company_id)}</Text> },
      { key: 'b', header: t('ui.initiatives.budget'), width: pixel(160), align: 'end', renderCell: (i: any) => <Text type="supporting">{i.budget_minor != null ? money(Number(i.budget_minor)) : '—'}</Text> },
      { key: 's', header: t('ui.initiatives.status'), width: pixel(210), renderCell: (i: any) => manage
        ? <Selector label={t('ui.initiatives.status')} isLabelHidden value={i.status ?? 'active'} isDisabled={act.busy} onChange={(v: string) => { if (v !== i.status) void setStatus(i.id, v); }} options={INITIATIVE_STATUSES.map((x) => ({ value: x, label: t('ui.initiative_status.' + x) }))} data-testid={`initiative-status-${i.id}`} />
        : <Badge label={t('ui.initiative_status.' + (i.status ?? 'active'))} /> },
    ]} /></Card>}
  </VStack>;
}

function Repos({ companies }: { companies: any[] }) {
  const { t } = useI18n(); const { me } = useApp(); const isOwner = canManage(me);
  const repos = useLoad<{ items: any[] }>('repos');
  const [f, setF] = useState({ companyId: '', name: '', hosting: 'gitflic_cloud', sshUrl: '', baseUrl: '', projectPath: '', tokenRef: '' });
  const act = useAction();
  const [sel, setSel] = useState<string | null>(null);
  const selfHosted = f.hosting.endsWith('_self_hosted');
  const coName = (id: string) => companies.find((c) => c.id === id)?.name ?? '—';
  return <VStack gap={4}>
    {repos.loading ? <Loading /> : <Card padding={0}><Table idKey="id" data={repos.data?.items ?? []} columns={[
      { key: 'name', header: t('ui.repos.name'), width: proportional(1), renderCell: (r: any) => <VStack gap={0}><Text type="label">{r.name}</Text><Text type="supporting">{coName(r.company_id)}</Text></VStack> },
      { key: 'hosting', header: t('ui.repos.hosting'), width: pixel(200), renderCell: (r: any) => <VStack gap={0}><Badge label={t(`ui.hosting.${r.hosting}`)} />{r.forge_base_url && <Text type="supporting">{r.forge_base_url}</Text>}</VStack> },
      { key: 'ssh', header: 'SSH', width: proportional(2), renderCell: (r: any) => <Text type="code">{r.ssh_url}</Text> },
      { key: 'forge', header: t('ui.repos.forge'), width: pixel(160), renderCell: (r: any) => r.hosting !== 'github' ? <Button label={r.forge_project_path ?? t('ui.common.open')} size="sm" variant="ghost" onClick={() => setSel(r.id)} /> : <Text type="supporting">—</Text> },
    ]} /></Card>}
    {sel && <ForgePanel repoId={sel} />}
    {isOwner && <Card padding={5}><VStack gap={3}>
      <HStack hAlign="between"><Heading level={3}>{t('ui.repos.add')}</Heading><SettingLink k="repo.hosting.default" /></HStack>
      <Grid columns={4} gap={3} className="g-4">
        <Selector label={t('ui.common.company')} value={f.companyId} onChange={(v: string) => setF({ ...f, companyId: v })} options={companies.map((c) => ({ value: c.id, label: c.name }))} />
        <TextInput label={t('ui.repos.name')} value={f.name} onChange={(v) => setF({ ...f, name: v })} />
        <Selector label={t('ui.repos.hosting')} value={f.hosting} onChange={(v: string) => setF({ ...f, hosting: v })} options={['gitflic_cloud', 'gitflic_self_hosted', 'gitlab_self_hosted', 'github'].map((h) => ({ value: h, label: t(`ui.hosting.${h}`) }))} />
        <TextInput label={t('ui.repos.ssh_url')} value={f.sshUrl} onChange={(v) => setF({ ...f, sshUrl: v })} placeholder="git@gitflic.ru:owner/repo.git" description={t('ui.repos.ssh_only')} />
        {selfHosted && <TextInput label={t('ui.repos.base_url')} value={f.baseUrl} onChange={(v) => setF({ ...f, baseUrl: v })} placeholder="https://git.example.local" description={t('ui.repos.base_url_hint')} />}
        {f.hosting !== 'github' && <TextInput label={t('ui.repos.project_path')} value={f.projectPath} onChange={(v) => setF({ ...f, projectPath: v })} placeholder="owner/project" description={t('ui.repos.project_path_hint')} />}
        {f.hosting !== 'github' && <TextInput label={t('ui.repos.token_ref')} value={f.tokenRef} onChange={(v) => setF({ ...f, tokenRef: v })} placeholder="vault://forge/token" description={t('ui.repos.secrets_hint')} />}
      </Grid>
      <ErrorBanner error={act.error} />
      <HStack hAlign="end"><Button label={t('ui.common.add')} variant="primary" onClick={() => void act.run(async () => { await api('POST', 'repos', { companyId: f.companyId, name: f.name, hosting: f.hosting, sshUrl: f.sshUrl, baseUrl: selfHosted ? f.baseUrl : undefined, projectPath: f.hosting !== 'github' && f.projectPath ? f.projectPath : undefined, tokenRef: f.hosting !== 'github' && f.tokenRef ? f.tokenRef : undefined }); setF({ ...f, name: '', sshUrl: '', baseUrl: '', projectPath: '', tokenRef: '' }); repos.reload(); })} /></HStack>
    </VStack></Card>}
  </VStack>;
}

const HEARTBEAT_RESULTS = ['started', 'skipped_overlap', 'rejected_budget', 'failed', 'finished'];
/** Heartbeat outcome codes are stored in English; show them in the viewer's language. */
function heartbeatResultLabel(code: string, t: (k: string, p?: Record<string, unknown>) => string): string {
  return HEARTBEAT_RESULTS.includes(code) ? t(`ui.agents.hb_result.${code}`) : t('ui.agents.hb_result.unknown');
}

function HeartbeatCell({ a, onChanged }: { a: any; onChanged: () => void }) {
  const { t } = useI18n(); const { me } = useApp(); const isOwner = canManage(me); const fmtDate = useFmtDate();
  const act = useAction();
  const [interval, setIntervalS] = useState(String(a.heartbeatIntervalSeconds ?? 3600));
  const [hbPrompt, setHbPrompt] = useState(String(a.heartbeatPrompt ?? ''));
  const enabled = a.heartbeatEnabled === true;
  const save = (body: Record<string, unknown>) => act.run(async () => { await api('PATCH', `agents/${a.id}/heartbeat`, body); onChanged(); });
  return <VStack gap={1}>
    <HStack gap={2} vAlign="center">
      {isOwner && <Switch label={t('ui.agents.heartbeat')} isLabelHidden value={enabled} isDisabled={act.busy || a.status === 'terminated'}
        onChange={(on: boolean) => void save({ heartbeatEnabled: on, ...(on ? { heartbeatIntervalSeconds: Number(interval) || 3600 } : {}) })} data-testid={`heartbeat-${a.id}`} />}
      <Badge label={enabled ? t('ui.agents.heartbeat_on', { seconds: a.heartbeatIntervalSeconds }) : t('ui.agents.heartbeat_off')} />
    </HStack>
    {enabled && a.nextHeartbeatAt && <Text type="supporting">{t('ui.agents.heartbeat_next', { at: fmtDate(a.nextHeartbeatAt) })}</Text>}
    {a.lastHeartbeatAt && <Text type="supporting">{t('ui.agents.heartbeat_last', { at: fmtDate(a.lastHeartbeatAt) })}{a.heartbeatLastResult ? ` · ${heartbeatResultLabel(a.heartbeatLastResult, t)}` : ''}</Text>}
    {isOwner && a.status === 'active' && <HStack gap={2} vAlign="end" wrap="wrap" className="agent-heartbeat-controls">
      <span className="agent-heartbeat-interval"><TextInput label={t('ui.agents.heartbeat_interval')} value={interval} onChange={(v: string) => setIntervalS(v)} width={120} /></span>
      {enabled && Number(interval) !== a.heartbeatIntervalSeconds && <Button label={t('ui.agents.heartbeat_save')} size="sm" onClick={() => void save({ heartbeatIntervalSeconds: Number(interval) })} />}
      <Button label={t('ui.agents.heartbeat_run')} size="sm" isDisabled={act.busy} onClick={() => void act.run(async () => { await api('POST', `agents/${a.id}/heartbeat`, {}); onChanged(); })} />
    </HStack>}
    {isOwner && a.status !== 'terminated' && <VStack gap={1}>
      <TextArea label={t('ui.agents.heartbeat_prompt')} value={hbPrompt} onChange={(v: string) => setHbPrompt(v)} rows={2} placeholder={t('ui.agents.heartbeat_prompt_hint')} />
      {hbPrompt.trim() !== String(a.heartbeatPrompt ?? '').trim() && <HStack hAlign="end"><Button label={t('ui.agents.heartbeat_prompt_save')} size="sm" isDisabled={act.busy} onClick={() => void save({ heartbeatPrompt: hbPrompt.trim() || null })} data-testid={`heartbeat-prompt-save-${a.id}`} /></HStack>}
    </VStack>}
    {!isOwner && a.heartbeatPrompt && <Text type="supporting">{t('ui.agents.heartbeat_prompt')}: {a.heartbeatPrompt}</Text>}
    <ErrorBanner error={act.error} />
  </VStack>;
}

const SUBSCRIPTION_TYPES = ['codex', 'grok_build'];

/** Connection badge for subscription providers (Codex / Grok) and, for the owner, a link to the AI subscriptions page. */
function SubscriptionState({ p, owner }: { p: any; owner: boolean }) {
  const { t } = useI18n();
  if (!SUBSCRIPTION_TYPES.includes(p.providerType)) return null;
  const connected = p.authStatus === 'connected';
  return <>
    <Badge label={connected ? t('ui.agents.sub_connected') : t('ui.subs.status_' + (p.authStatus ?? 'disconnected'))}
      variant={connected ? 'success' : p.authStatus === 'error' ? 'error' : p.authStatus === 'expired' ? 'warning' : 'neutral'} data-testid={'sub-state-' + p.id} />
    {owner && <a href="#/subscriptions" data-testid={'sub-configure-' + p.id}>{t('ui.agents.sub_configure')}</a>}
  </>;
}

function AgentProviders({ a }: { a: any }) {
  const { t } = useI18n(); const { me } = useApp(); const owner = isOwnerRole(me);
  const bound = useLoad<{ items: any[] }>(`agents/${a.id}/providers`, [a.id]);
  const providers = useLoad<{ items: any[] }>('providers');
  const act = useAction();
  const [sel, setSel] = useState('');
  const [prio, setPrio] = useState('100');
  const items = bound.data?.items ?? [];
  const boundIds = new Set(items.map((p) => p.id));
  const options = (providers.data?.items ?? []).filter((p) => !boundIds.has(p.id)).map((p) => ({ value: p.id, label: `${p.name} · ${p.slug}` }));
  return <VStack gap={2}>
    {items.length === 0 ? <Text type="supporting">{t('ui.agents.providers_empty')}</Text>
      : items.map((p) => <HStack key={p.id} gap={2} vAlign="center" wrap="wrap">
        <Text type="body">{p.name}</Text><Text type="code" color="secondary">{p.slug}</Text>
        <Badge label={t('ui.agents.provider_priority', { n: p.bindingPriority ?? p.priority })} />
        {!p.enabled && <Badge label={t('ui.agents.provider_disabled')} variant="warning" />}
        <SubscriptionState p={p} owner={owner} />
        <Button label={t('ui.agents.unbind')} size="sm" variant="ghost" isDisabled={act.busy} onClick={() => void act.run(async () => { await api('DELETE', `agents/${a.id}/providers/${p.id}`); bound.reload(); })} />
      </HStack>)}
    <HStack gap={2} vAlign="end" wrap="wrap">
      <Selector label={t('ui.agents.provider')} value={sel} onChange={(v: string) => setSel(v)} options={options} placeholder={t('ui.agents.provider_pick')} />
      <TextInput label={t('ui.providers.priority')} value={prio} onChange={setPrio} width={120} />
      <Button label={t('ui.agents.bind')} size="sm" variant="primary" isDisabled={!sel || act.busy} isLoading={act.busy} data-testid={`bind-provider-${a.id}`}
        onClick={() => void act.run(async () => { await api('POST', `agents/${a.id}/providers`, { providerId: sel, priority: Number(prio) || 100 }); setSel(''); bound.reload(); })} />
    </HStack>
    {owner && (providers.data?.items ?? []).some((p) => SUBSCRIPTION_TYPES.includes(p.providerType) && !boundIds.has(p.id)) &&
      <HStack gap={2} wrap="wrap">{(providers.data?.items ?? []).filter((p) => SUBSCRIPTION_TYPES.includes(p.providerType) && !boundIds.has(p.id)).map((p) =>
        <HStack key={p.id} gap={2} vAlign="center" wrap="wrap"><Text type="supporting">{p.name}</Text><SubscriptionState p={p} owner={owner} /></HStack>)}</HStack>}
    <ErrorBanner error={act.error ?? bound.error ?? providers.error} />
  </VStack>;
}

function Agents({ companies }: { companies: any[] }) {
  const { t } = useI18n(); const { me, nav } = useApp();
  const manage = canManage(me);
  const agents = useLoad<{ items: any[] }>('agents');
  const [f, setF] = useState({ companyId: '', roleKey: '', displayName: '' });
  const [companyFilter, setCompanyFilter] = useState('');
  const [panel, setPanel] = useState<{ id: string; kind: 'providers' | 'kill' } | null>(null);
  const [runsFor, setRunsFor] = useState<string | null>(null);
  const runs = useLoad<{ items: any[] }>(runsFor ? 'runs' : null, [runsFor]);
  const fmtDate = useFmtDate();
  const [killMode, setKillMode] = useState('pause');
  const [killReason, setKillReason] = useState('');
  const [killed, setKilled] = useState<any>(null);
  const act = useAction();
  const coName = (id: string) => companies.find((c) => c.id === id)?.name ?? '—';
  const sel = (agents.data?.items ?? []).find((a) => a.id === panel?.id);
  const agentRows: any[] = (agents.data?.items ?? []).filter((a) => !companyFilter || a.company_id === companyFilter);
  const kill = () => act.run(async () => {
    if (!sel) return;
    const r = await api('POST', `agents/${sel.id}/kill`, { mode: killMode, ...(killReason.trim() ? { reason: killReason.trim() } : {}) });
    setKilled({ name: sel.display_name, ...r }); setPanel(null); setKillReason(''); agents.reload();
  });
  return <VStack gap={4}>
    {killed && <Banner status="warning" title={t('ui.agents.kill_done', { name: killed.name, status: t('ui.agent_status.' + killed.status), count: killed.revokedTokens })} />}
    <ErrorBanner error={act.error} />
    <HStack gap={3} vAlign="end" wrap="wrap">
      <Selector label={t('ui.common.company')} value={companyFilter} onChange={(v: string) => setCompanyFilter(v)} options={[{ value: '', label: t('ui.agents.all_companies') }, ...companies.map((c) => ({ value: c.id, label: c.name }))]} data-testid="agents-company-filter" />
      {agents.data && <Text type="supporting" data-testid="agents-filter-count">{t('ui.agents.filter_count', { count: agentRows.length })}</Text>}
    </HStack>
    {agents.loading ? <Loading /> : agentRows.length === 0 ? <Text type="supporting">{t('ui.agents.filter_empty')}</Text> : <Card padding={0}><Table idKey="id" data={agentRows} columns={[
      { key: 'n', header: t('ui.agents.name'), width: proportional(1.4), renderCell: (a: any) => <AgentLink companyId={a.company_id} agentId={a.id} name={a.display_name} /> },
      { key: 'r', header: t('ui.agents.role'), width: proportional(1), renderCell: (a: any) => <Text type="code">{a.role_key}</Text> },
      { key: 'c', header: t('ui.common.company'), width: proportional(1), renderCell: (a: any) => <Text type="body">{coName(a.company_id)}</Text> },
      { key: 'sk', header: t('ui.skills.column'), width: proportional(1.2), renderCell: (a: any) => a.activeSkill
        ? <Text type="supporting" data-testid={`agent-skill-${a.id}`}>{t('ui.skills.agent_skill', { title: a.activeSkill.title, version: a.activeSkill.version })}</Text>
        : <Text type="supporting" color="secondary" data-testid={`agent-skill-${a.id}`}>{t('ui.skills.agent_none')}</Text> },
      { key: 's', header: t('ui.agents.status'), width: pixel(130), renderCell: (a: any) => <Badge label={t('ui.agent_status.' + (a.status ?? 'active'))} variant={a.status === 'terminated' ? 'error' : a.status === 'paused' ? 'warning' : 'success'} /> },
      { key: 'hb', header: t('ui.agents.heartbeat'), width: proportional(2.2), renderCell: (a: any) => <HeartbeatCell a={a} onChanged={() => agents.reload()} /> },
      { key: 'x', header: '', width: pixel(manage ? 250 : 150), renderCell: (a: any) => <HStack gap={1} wrap="wrap" className="agent-row-actions">
        {manage && <Button label={t('ui.agents.providers')} size="sm" variant="secondary" onClick={() => setPanel(panel?.id === a.id && panel?.kind === 'providers' ? null : { id: a.id, kind: 'providers' })} data-testid={`providers-${a.id}`} />}
        {manage && a.status === 'active' && <Button label={t('ui.agents.pause')} size="sm" variant="secondary" isDisabled={act.busy} onClick={() => void act.run(async () => { await api('POST', `agents/${a.id}/pause`, {}); agents.reload(); })} data-testid={`pause-${a.id}`} />}
        {manage && a.status === 'paused' && <Button label={t('ui.agents.resume')} size="sm" variant="primary" isDisabled={act.busy} onClick={() => void act.run(async () => { await api('POST', `agents/${a.id}/resume`, {}); agents.reload(); })} data-testid={`resume-${a.id}`} />}
        <Button label={runsFor === a.id ? t('ui.agents.runs_hide') : t('ui.agents.runs_show')} size="sm" variant="ghost" onClick={() => setRunsFor(runsFor === a.id ? null : a.id)} data-testid={`agent-runs-${a.id}`} />
        {manage && a.status !== 'terminated' && <Button label={t('ui.agents.kill')} size="sm" variant="destructive" onClick={() => { setKillMode('pause'); setPanel({ id: a.id, kind: 'kill' }); }} data-testid={`kill-${a.id}`} />}
      </HStack> },
    ]} /></Card>}
    {runsFor && (() => { const ag = (agents.data?.items ?? []).find((a) => a.id === runsFor); const list = (runs.data?.items ?? []).filter((r) => r.agentId === runsFor).slice(0, 5); return <Card padding={5} data-testid="agent-runs-panel"><VStack gap={3}>
      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
        <Heading level={3}>{t('ui.agents.runs_title', { name: ag?.display_name ?? '' })}</Heading>
        <HStack gap={2}><Button label={t('ui.agents.runs_open_audit')} size="sm" variant="secondary" onClick={() => nav('audit', runsFor)} data-testid="agent-runs-audit-link" /><Button label={t('ui.common.close')} size="sm" variant="ghost" onClick={() => setRunsFor(null)} /></HStack>
      </HStack>
      <ErrorBanner error={runs.error} />
      {runs.loading && <Loading />}
      {runs.data && list.length === 0 && <Text type="supporting">{t('ui.agents.runs_empty')}</Text>}
      {list.map((r) => { const tools = runTools(r); const preview = String(r.outputText ?? '').trim().replace(/\s+/g, ' '); return <VStack key={r.runId} gap={0} className="agent-run-item">
        <HStack gap={2} vAlign="center" wrap="wrap"><StatusBadge status={r.status} /><Text type="code">{r.runId}</Text><Text type="supporting">{fmtDate(r.startedAt)}</Text></HStack>
        <Text type="supporting">{t('ui.runs.tools_label')}: {tools.length ? tools.map((x) => x.calls > 1 ? `${x.tool} ×${x.calls}` : x.tool).join(', ') : t('ui.runs.tools_none')} · {t('ui.agents.runs_tokens', { input: Number(r.usage?.inputTokens ?? 0).toLocaleString('ru-RU'), output: Number(r.usage?.outputTokens ?? 0).toLocaleString('ru-RU') })}</Text>
        {preview && <Text type="supporting">{t('ui.agents.run_preview', { text: preview.length > 220 ? preview.slice(0, 220) + '…' : preview })}</Text>}
      </VStack>; })}
    </VStack></Card>; })()}
    {manage && sel && panel?.kind === 'providers' && <Card padding={5}><VStack gap={3}>
      <HStack hAlign="between" vAlign="center"><Heading level={3}>{t('ui.agents.providers_title', { name: sel.display_name })}</Heading><Button label={t('ui.common.close')} size="sm" variant="ghost" onClick={() => setPanel(null)} /></HStack>
      <Text type="supporting">{t('ui.agents.providers_hint')}</Text>
      <AgentProviders a={sel} key={sel.id} />
    </VStack></Card>}
    {manage && sel && panel?.kind === 'kill' && <Card padding={5}><VStack gap={3}>
      <Heading level={3}>{t('ui.agents.kill_title', { name: sel.display_name })}</Heading>
      <Banner status="warning" title={t('ui.agents.kill_confirm', { name: sel.display_name })} description={t('ui.agents.kill_hint')} />
      <Grid columns={2} gap={3} className="g-2">
        <Selector label={t('ui.agents.kill_mode')} value={killMode} onChange={(v: string) => setKillMode(v)} options={[{ value: 'pause', label: t('ui.agents.kill_mode_pause') }, { value: 'terminate', label: t('ui.agents.kill_mode_terminate') }]} />
        <TextInput label={t('ui.agents.kill_reason')} value={killReason} onChange={setKillReason} isOptional />
      </Grid>
      <HStack gap={2} hAlign="end"><Button label={t('ui.common.cancel')} variant="secondary" onClick={() => setPanel(null)} /><Button label={t('ui.agents.kill_submit')} variant="destructive" isLoading={act.busy} onClick={() => void kill()} data-testid="kill-confirm" /></HStack>
    </VStack></Card>}
    <SkillsPanel companies={companies} agents={agents.data?.items ?? []} onDeployed={() => agents.reload()} />
    {manage && <Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.agents.add')}</Heading>
      <Grid columns={3} gap={3} className="g-3">
        <Selector label={t('ui.common.company')} value={f.companyId} onChange={(v: string) => setF({ ...f, companyId: v })} options={companies.map((c) => ({ value: c.id, label: c.name }))} />
        <TextInput label={t('ui.agents.role')} value={f.roleKey} onChange={(v) => setF({ ...f, roleKey: v })} placeholder="cto" />
        <TextInput label={t('ui.agents.name')} value={f.displayName} onChange={(v) => setF({ ...f, displayName: v })} />
      </Grid>
      <ErrorBanner error={act.error} />
      <HStack hAlign="end"><Button label={t('ui.common.add')} variant="primary" onClick={() => void act.run(async () => { await api('POST', 'agents', f); agents.reload(); })} /></HStack>
    </VStack></Card>}
  </VStack>;
}

function Autonomy({ companies }: { companies: any[] }) {
  const { t } = useI18n(); const { me, nav, refreshCounts } = useApp(); const isOwner = isOwnerRole(me);
  const auto = useLoad<{ items: any[]; l3Display: string }>('autonomy');
  const act = useAction();
  const [card, setCard] = useState<any>(null);
  const coName = (id: string) => companies.find((c) => c.id === id)?.name ?? '—';
  const levels = ['L1', 'L2', ...(auto.data?.l3Display === 'available_by_rule' ? ['L3'] : [])];
  const setLevel = (a: any, level: string) => act.run(async () => {
    const r = await api('POST', 'autonomy/level', { companyId: a.company_id, actionClass: a.action_class, level });
    setCard(r.card ?? null); auto.reload(); refreshCounts();
  });
  return <VStack gap={4}>
    <Banner status="info" title={t('ui.autonomy.rule')} description={<HStack gap={2}><Text type="supporting">{t('ui.autonomy.streaks')}</Text><SettingLink k="autonomy.promote.approvals" /></HStack>} />
    {card && <Banner status="warning" title={t('ui.switches.card_created', { code: card.code })} endContent={<Button label={t('ui.common.open')} size="sm" variant="secondary" onClick={() => nav('decisions', card.id)} />} />}
    <Card padding={0}><Table idKey="id" data={auto.data?.items ?? []} columns={[
      { key: 'c', header: t('ui.common.company'), width: proportional(1), renderCell: (a: any) => <Text type="label">{coName(a.company_id)}</Text> },
      { key: 'a', header: t('ui.autonomy.class'), width: proportional(1), renderCell: (a: any) => <Text type="code">{a.action_class}</Text> },
      { key: 'l', header: t('ui.autonomy.level'), width: pixel(240), renderCell: (a: any) => isOwner
        ? <Selector label={t('ui.autonomy.level')} isLabelHidden value={a.level} onChange={(v: string) => void setLevel(a, v)} options={levels.map((l) => ({ value: l, label: l === 'L3' ? `L3 · ${t('ui.autonomy.l3_by_rule')}` : t(`ui.autonomy.${l.toLowerCase()}`) }))} />
        : <Badge label={a.level} /> },
      { key: 's', header: t('ui.autonomy.streak'), width: pixel(170), renderCell: (a: any) => <HStack gap={2}><Badge label={`✓ ${a.consecutive_approvals}`} variant="success" /><Badge label={`✕ ${a.consecutive_rejections}`} variant={a.consecutive_rejections ? 'error' : 'neutral'} /></HStack> },
    ]} /></Card>
    <ErrorBanner error={act.error ?? auto.error} />
  </VStack>;
}

/** Forge config + merge requests through Uprava's gate (GitFlic and GitLab alike). */
function ForgePanel({ repoId }: { repoId: string }) {
  const { t } = useI18n(); const { nav, me } = useApp(); const isOwner = canManage(me);
  const cfg = useLoad<any>('repos/' + repoId + '/forge', [repoId]);
  const configured = !!cfg.data?.projectPath && (cfg.data?.secretsResolve ? !!cfg.data.secretsResolve.token : true);
  const mrs = useLoad<{ items: any[] }>(configured && !!cfg.data?.supported ? 'repos/' + repoId + '/merge-requests' : null, [repoId, configured, cfg.data?.tokenRef]);
  const merges = useLoad<{ items: any[] }>('repos/' + repoId + '/merges', [repoId]);
  const deliveries = useLoad<{ items: any[] }>(isOwner ? 'repos/' + repoId + '/forge/deliveries' : null, [repoId, isOwner]);
  const act = useAction();
  const [f, setF] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: 'info' | 'success' | 'warning'; title: string } | null>(null);
  const [checks, setChecks] = useState<Record<number, any>>({});
  const c = cfg.data;
  const val = (k: string, d: unknown) => f[k] ?? (Array.isArray(d) ? d.join(', ') : (d as string | null) ?? '');
  const save = () => act.run(async () => { await api('PATCH', 'repos/' + repoId + '/forge', f); setF({}); setMsg({ tone: 'success', title: t('ui.repos.forge_saved') }); cfg.reload(); mrs.reload(); });
  const check = () => act.run(async () => { const r = await api('POST', 'repos/' + repoId + '/forge/check'); setMsg({ tone: 'success', title: t('ui.repos.forge_connected', { user: r.identity.username + (r.project ? ' · ' + r.project.path : '') }) }); });
  const checkMr = (iid: number) => act.run(async () => { const r = await api('GET', 'repos/' + repoId + '/merge-requests/' + iid); setChecks((x) => ({ ...x, [iid]: r })); });
  const merge = (iid: number) => act.run(async () => {
    try {
      const r = await api('POST', 'repos/' + repoId + '/merge-requests/' + iid + '/merge');
      if (r.decision === 'card' || (r.decision === 'existing' && r.card)) setMsg({ tone: 'warning', title: t('ui.repos.mr_card', { code: r.card?.code ?? '' }) });
      else setMsg({ tone: r.merged ? 'success' : 'warning', title: t('ui.repos.mr_merged', { sha: r.merge?.merge_commit_sha ?? r.merge?.status ?? '' }) });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'forge.gate_failed') {
        const reasons = ((e.details.reasons as string[]) ?? []).map((x) => t('ui.forge_gate.' + x)).join(', ');
        setMsg({ tone: 'warning', title: t('ui.repos.mr_gate_fail', { reasons }) });
      } else throw e;
    }
    mrs.reload(); merges.reload();
  });
  if (cfg.error) return <ErrorBanner error={cfg.error} />;
  if (!c) return <Loading />;
  const fields: Array<[string, string, unknown]> = [['projectPath', 'ui.repos.project_path', c.projectPath], ['apiUrl', 'ui.repos.api_url', c.apiUrlOverride], ['tokenRef', 'ui.repos.token_ref', c.tokenRef],
    ['webhookSecretRef', 'ui.repos.webhook_secret_ref', c.webhookSecretRef], ...(c.kind === 'gitlab' ? [['webhookSigningRef', 'ui.repos.webhook_signing_ref', c.webhookSigningRef] as [string, string, unknown]] : []),
    ['caRef', 'ui.repos.ca_ref', c.caRef], ['webhookAllowlist', 'ui.repos.allowlist', c.webhookAllowlist], ['mergeTargets', 'ui.repos.merge_targets', c.mergeTargets]];
  const secret = (state: boolean | undefined, yes: string, no: string) => <Badge label={t(state ? yes : no)} variant={state ? 'success' : 'warning'} />;
  return <Card padding={5}><VStack gap={3}>
    <HStack hAlign="between"><Heading level={3}>{t('ui.repos.forge_title', { name: c.projectPath ?? '' })} <Badge label={t('ui.hosting.' + c.hosting)} /></Heading><SettingLink k="forge.merge.require_pipeline" /></HStack>
    <Text type="supporting">{t('ui.repos.forge_hint')}</Text>
    <HStack gap={2} wrap="wrap">
      <Text type="code">{t('ui.repos.api_url')}: {c.apiUrl ?? '—'}</Text>
      {isOwner && c.secretsResolve && secret(c.secretsResolve.token, 'ui.repos.secret_ok', 'ui.repos.secret_missing')}
      {isOwner && c.secretsResolve && secret(c.secretsResolve.webhookSecret, 'ui.repos.webhook_secret_ok', 'ui.repos.webhook_secret_missing')}
    </HStack>
    <Text type="supporting">{t('ui.repos.webhook_url')}: <Text type="code">{c.webhookPath}</Text></Text>
    {isOwner && <Text type="supporting">{t('ui.repos.secrets_hint')}</Text>}
    {isOwner && <Grid columns={3} gap={3} className="g-3">{fields.map(([k, label, d]) => <TextInput key={k} label={t(label)} value={val(k, d)} onChange={(v) => setF({ ...f, [k]: v })}
      description={k === 'projectPath' ? t('ui.repos.project_path_hint') : k === 'apiUrl' ? t('ui.repos.api_url_hint') : undefined} />)}</Grid>}
    <ErrorBanner error={act.error} />
    {msg && <Banner status={msg.tone} title={msg.title} />}
    {isOwner && <HStack hAlign="end" gap={2}><Button label={t('ui.repos.forge_check')} variant="secondary" isDisabled={!configured} onClick={() => void check()} /><Button label={t('ui.common.save')} variant="primary" isDisabled={Object.keys(f).length === 0} onClick={() => void save()} /></HStack>}

    <Heading level={4}>{t('ui.repos.open_mrs')}</Heading>
    {c.supported && !configured && <Text type="supporting">{t('ui.repos.not_configured')}</Text>}
    {!c.supported && <Text type="supporting">{t('errors.forge.unsupported')}</Text>}
    <ErrorBanner error={mrs.error} />
    {configured && !mrs.error && mrs.data && mrs.data.items.length === 0 && <Text type="supporting">{t('ui.repos.mr_empty')}</Text>}
    {(mrs.data?.items ?? []).map((m: any) => {
      const chk = checks[m.iid];
      return <VStack key={m.iid} gap={1}>
        <HStack hAlign="between" gap={2} wrap="wrap">
          <Text type="body">!{m.iid} {m.title} ({m.sourceBranch} → {m.targetBranch}){m.headSha ? <Text type="code"> {String(m.headSha).slice(0, 8)}</Text> : null}</Text>
          <HStack gap={1}>
            <Button label={t('ui.repos.mr_check')} size="sm" variant="ghost" onClick={() => void checkMr(m.iid)} />
            {isOwner && <Button label={t('ui.repos.mr_merge')} size="sm" variant="secondary" onClick={() => void merge(m.iid)} />}
          </HStack>
        </HStack>
        {chk && <HStack gap={2} wrap="wrap">
          <Badge label={chk.gate.pass ? t('ui.repos.mr_gate_ok') : t('ui.repos.mr_gate_fail', { reasons: (chk.gate.reasons as string[]).map((x) => t('ui.forge_gate.' + x)).join(', ') })} variant={chk.gate.pass ? 'success' : 'warning'} />
          <Text type="supporting">{t('ui.repos.mr_pipeline', { status: t('ui.forge_pipeline.' + chk.pipeline.status) })}</Text>
          {chk.protectedTouched?.length > 0 && <Text type="supporting">{t('ui.repos.mr_protected', { paths: chk.protectedTouched.join(', ') })}</Text>}
        </HStack>}
      </VStack>;
    })}

    <Heading level={4}>{t('ui.repos.merges')}</Heading>
    {(merges.data?.items ?? []).length === 0 && <Text type="supporting">—</Text>}
    {(merges.data?.items ?? []).map((x: any) => <HStack key={x.id} gap={2} wrap="wrap">
      <Text type="body">!{x.mr_iid}</Text><Text type="code">{String(x.head_sha).slice(0, 8)} → {x.target_branch}</Text>
      <Badge label={t('ui.forge_merge.' + x.status)} variant={x.status === 'merged' ? 'success' : x.status === 'failed' || x.status === 'rejected' ? 'error' : 'neutral'} />
      {x.card_id && <Button label={t('ui.common.open')} size="sm" variant="ghost" onClick={() => nav('decisions', x.card_id)} />}
    </HStack>)}

    {isOwner && <>
      <Heading level={4}>{t('ui.repos.deliveries')}</Heading>
      {(deliveries.data?.items ?? []).length === 0 && <Text type="supporting">{t('ui.repos.deliveries_empty')}</Text>}
      {(deliveries.data?.items ?? []).slice(0, 10).map((d: any) => <HStack key={d.id} gap={2}><Text type="code">{new Date(d.received_at).toLocaleString()}</Text><Badge label={d.event_kind} /><Text type="supporting">{d.auth_method}</Text></HStack>)}
    </>}
  </VStack></Card>;
}

/** Compiled skills of agent employees: documents and versions, create, new version, approve, deploy to an agent. */
function SkillsPanel({ companies, agents, onDeployed }: { companies: any[]; agents: any[]; onDeployed: () => void }) {
  const { t } = useI18n(); const { me } = useApp(); const manage = canManage(me); const fmtDate = useFmtDate();
  const [companyId, setCompanyId] = useState('');
  const skills = useLoad<{ items: any[]; canManage: boolean }>(companyId ? `skills?companyId=${companyId}` : 'skills', [companyId]);
  const act = useAction();
  const [create, setCreate] = useState({ companyId: '', role: '', title: '', content: '' });
  const [editing, setEditing] = useState<{ documentId: string; content: string; changelog: string } | null>(null);
  const [deploy, setDeploy] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const coName = (id: string | null) => (id ? companies.find((c) => c.id === id)?.name ?? '—' : t('ui.skills.holding_wide'));
  const statusLabel = (s: string) => t('ui.skills.status_' + s);
  const statusVariant = (s: string) => (s === 'accepted' ? 'success' : s === 'rejected' ? 'error' : 'warning') as 'success' | 'error' | 'warning';
  const reload = () => { skills.reload(); onDeployed(); };
  const createSkill = () => act.run(async () => {
    await api('POST', 'skills', { companyId: create.companyId || null, role: create.role.trim(), title: create.title.trim(), content: create.content });
    setCreate({ companyId: '', role: '', title: '', content: '' }); setNotice(t('ui.skills.created')); reload();
  });
  const saveVersion = () => act.run(async () => {
    if (!editing) return;
    const r = await api('POST', `skills/${editing.documentId}/versions`, { content: editing.content, ...(editing.changelog.trim() ? { changelog: editing.changelog.trim() } : {}) });
    setNotice(t('ui.skills.version_created', { version: r.version.version })); setEditing(null); reload();
  });
  const approve = (v: any) => act.run(async () => {
    await api('POST', `skills/versions/${v.id}/approve`, {});
    setNotice(t('ui.skills.approved_done', { version: v.version })); reload();
  });
  const deployTo = (v: any) => act.run(async () => {
    const agentId = deploy[v.id];
    if (!agentId) return;
    const r = await api('POST', `agents/${agentId}/skill`, { versionId: v.id });
    const ag = agents.find((a) => a.id === agentId);
    setNotice(t('ui.skills.deployed_done', { title: r.skill?.title ?? '', version: r.skill?.version ?? v.version, agent: ag?.display_name ?? '' })); reload();
  });
  const items: any[] = skills.data?.items ?? [];
  return <Card padding={5} data-testid="skills-panel"><VStack gap={4}>
    <HStack hAlign="between" vAlign="end" gap={3} wrap="wrap">
      <VStack gap={1}><Heading level={3}>{t('ui.skills.title')}</Heading><Text type="supporting">{t('ui.skills.hint')}</Text></VStack>
      <Selector label={t('ui.common.company')} value={companyId} onChange={(v: string) => setCompanyId(v)} options={[{ value: '', label: t('ui.common.all') }, ...companies.map((c) => ({ value: c.id, label: c.name }))]} />
    </HStack>
    {notice && <Banner status="success" title={notice} />}
    <ErrorBanner error={act.error ?? skills.error} />
    {skills.loading && !skills.data ? <Loading /> : items.length === 0 ? <Text type="supporting">{t('ui.skills.empty')}</Text> : items.map((d) => {
      const cur = d.currentVersion;
      const targets: string[] = cur?.targetCompanies ?? [];
      const candidates = agents.filter((a) => a.status !== 'terminated' && (targets.length === 0 || targets.includes(a.company_id)));
      return <Card key={d.id} padding={4} variant="muted" data-testid={`skill-${d.id}`}><VStack gap={3}>
        <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
          <VStack gap={0}><Text type="label">{d.title}</Text><Text type="supporting">{t('ui.skills.role')}: {d.role} · {coName(d.companyId)}</Text></VStack>
          {cur && <HStack gap={2} vAlign="center"><Badge label={`v${cur.version}`} /><Badge label={statusLabel(cur.status)} variant={statusVariant(cur.status)} /></HStack>}
        </HStack>
        <pre className="skill-text" data-testid={`skill-preview-${d.id}`}>{d.content}</pre>
        {d.agents?.length > 0 && <Text type="supporting">{t('ui.skills.bound_agents')}: {d.agents.map((a: any) => a.displayName).join(', ')}</Text>}
        {manage && <HStack gap={2} wrap="wrap">
          <Button label={t('ui.skills.new_version')} size="sm" variant="secondary" onClick={() => setEditing(editing?.documentId === d.id ? null : { documentId: d.id, content: d.content, changelog: '' })} data-testid={`skill-edit-${d.id}`} />
          <Button label={open[d.id] ? t('ui.skills.hide_versions') : t('ui.skills.show_versions', { count: d.versions.length })} size="sm" variant="ghost" onClick={() => setOpen({ ...open, [d.id]: !open[d.id] })} />
        </HStack>}
        {manage && editing?.documentId === d.id && <VStack gap={2}>
          <TextArea label={t('ui.skills.content')} value={editing?.content ?? ""} onChange={(v: string) => setEditing((e) => (e ? { ...e, content: v } : e))} rows={8} />
          <TextInput label={t('ui.skills.changelog')} value={editing?.changelog ?? ""} onChange={(v: string) => setEditing((e) => (e ? { ...e, changelog: v } : e))} isOptional />
          <HStack gap={2} hAlign="end"><Button label={t('ui.common.cancel')} size="sm" variant="secondary" onClick={() => setEditing(null)} /><Button label={t('ui.skills.save_version')} size="sm" variant="primary" isLoading={act.busy} isDisabled={!editing?.content.trim()} onClick={() => void saveVersion()} /></HStack>
        </VStack>}
        {(open[d.id] || !manage) && <VStack gap={2}>
          {d.versions.map((v: any) => <VStack key={v.id} gap={1} data-testid={`skill-version-${v.id}`}>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Badge label={`v${v.version}`} />
              <Badge label={statusLabel(v.status)} variant={statusVariant(v.status)} />
              <Text type="supporting">{fmtDate(v.createdAt)}{v.changelog ? ` · ${v.changelog}` : ''}</Text>
              {v.agents?.length > 0 && <Text type="supporting">· {t('ui.skills.bound_agents')}: {v.agents.map((a: any) => a.displayName).join(', ')}</Text>}
            </HStack>
            {open[d.id] && v.id !== cur?.id && <pre className="skill-text">{v.content}</pre>}
            {manage && <HStack gap={2} vAlign="end" wrap="wrap">
              {v.status === 'proposed' && (() => {
                const isSelfDraft = roleOf(me) !== 'owner' && v.authorId === me.id;
                return <>
                  <Button label={t('ui.skills.approve')} size="sm" variant="primary" isDisabled={act.busy || isSelfDraft} onClick={() => void approve(v)} data-testid={`skill-approve-${v.id}`} />
                  {isSelfDraft && <Text type="supporting" data-testid={`skill-self-approve-hint-${v.id}`}>{t('ui.skills.self_approve_hint')}</Text>}
                </>;
              })()}
              {v.status === 'accepted' && <>
                <Selector label={t('ui.skills.deploy_agent')} value={deploy[v.id] ?? ''} onChange={(x: string) => setDeploy({ ...deploy, [v.id]: x })}
                  options={candidates.map((a) => ({ value: a.id, label: `${a.display_name} · ${coName(a.company_id)}` }))} placeholder={t('ui.skills.deploy_pick')} />
                <Button label={t('ui.skills.deploy')} size="sm" variant="primary" isDisabled={!deploy[v.id] || act.busy} onClick={() => void deployTo(v)} data-testid={`skill-deploy-${v.id}`} />
              </>}
            </HStack>}
          </VStack>)}
        </VStack>}
      </VStack></Card>;
    })}
    {manage && <VStack gap={3}>
      <Heading level={4}>{t('ui.skills.create_title')}</Heading>
      <Grid columns={3} gap={3} className="g-3">
        <Selector label={t('ui.skills.scope')} value={create.companyId} onChange={(v: string) => setCreate({ ...create, companyId: v })} options={[{ value: '', label: t('ui.skills.holding_wide') }, ...companies.map((c) => ({ value: c.id, label: c.name }))]} />
        <TextInput label={t('ui.skills.role')} value={create.role} onChange={(v: string) => setCreate({ ...create, role: v })} placeholder="cto" description={t('ui.skills.role_hint')} />
        <TextInput label={t('ui.skills.skill_title')} value={create.title} onChange={(v: string) => setCreate({ ...create, title: v })} />
      </Grid>
      <TextArea label={t('ui.skills.content')} value={create.content} onChange={(v: string) => setCreate({ ...create, content: v })} rows={8} description={t('ui.skills.content_hint')} />
      <HStack hAlign="end"><Button label={t('ui.skills.create')} variant="primary" isLoading={act.busy} isDisabled={!create.role.trim() || !create.title.trim() || !create.content.trim()} onClick={() => void createSkill()} data-testid="skill-create" /></HStack>
    </VStack>}
  </VStack></Card>;
}
