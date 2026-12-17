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
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, PageHead, SettingLink, useAction, useApp, useLoad } from '../ui';

export function Companies() {
  const { t } = useI18n();
  const [tab, setTab] = useState('companies');
  const companies = useLoad<{ items: any[] }>('companies');
  return <VStack gap={4}>
    <PageHead title={t('ui.companies.title')} subtitle={t('ui.companies.subtitle')} />
    <TabList value={tab} onChange={(v: string) => setTab(v)}>
      <Tab value="companies" label={t('ui.companies.tab_companies')} /><Tab value="repos" label={t('ui.companies.tab_repos')} /><Tab value="agents" label={t('ui.companies.tab_agents')} /><Tab value="autonomy" label={t('ui.companies.tab_autonomy')} />
    </TabList>
    {tab === 'companies' && <CompanyList companies={companies} />}
    {tab === 'repos' && <Repos companies={companies.data?.items ?? []} />}
    {tab === 'agents' && <Agents companies={companies.data?.items ?? []} />}
    {tab === 'autonomy' && <Autonomy companies={companies.data?.items ?? []} />}
  </VStack>;
}

function CompanyList({ companies }: { companies: ReturnType<typeof useLoad<{ items: any[] }>> }) {
  const { t, money } = useI18n(); const { isOwner } = useApp();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', slug: '', budget: '' });
  const act = useAction();
  const bal = useLoad<{ items: any[] }>('treasury/balances');
  const create = () => act.run(async () => {
    const rub = f.budget.trim() === '' ? undefined : Number(f.budget.replace(/[\s,]/g, ''));
    await api('POST', 'companies', { name: f.name, slug: f.slug, role: 'operating', monthlyBudgetMinor: rub === undefined || Number.isNaN(rub) ? undefined : Math.round(rub * 100) });
    setOpen(false); setF({ name: '', slug: '', budget: '' }); companies.reload();
  });
  return <VStack gap={4}>
    {isOwner && <HStack hAlign="end"><Button label={t('ui.companies.new')} variant="primary" onClick={() => setOpen(!open)} data-testid="new-company" /></HStack>}
    {open && <Card padding={5}><VStack gap={3}>
      <Heading level={3}>{t('ui.companies.wizard')}</Heading>
      <Grid columns={3} gap={3} className="g-3">
        <TextInput label={t('ui.companies.name')} value={f.name} onChange={(v) => setF({ ...f, name: v })} />
        <TextInput label={t('ui.companies.slug')} value={f.slug} onChange={(v) => setF({ ...f, slug: v })} description={t('ui.companies.slug_hint')} />
        <TextInput label={t('ui.companies.budget')} value={f.budget} onChange={(v) => setF({ ...f, budget: v })} isRequired description={t('ui.companies.budget_hint')} />
      </Grid>
      <ErrorBanner error={act.error} />
      <HStack gap={2} hAlign="end"><Button label={t('ui.common.cancel')} variant="secondary" onClick={() => setOpen(false)} /><Button label={t('ui.common.create')} variant="primary" onClick={() => void create()} isLoading={act.busy} /></HStack>
    </VStack></Card>}
    <Grid columns={3} gap={4} className="g-3">{companies.data?.items.map((c) => <Card key={c.id} padding={5}><VStack gap={2}>
      <HStack hAlign="between" vAlign="center"><Heading level={3}>{c.name}</Heading><Badge label={t(`ui.company_role.${c.role}`)} /></HStack>
      <Text type="code" color="secondary">{c.slug}</Text>
      <Text type="supporting">{t('ui.companies.subaccount')}: {money(bal.data?.items.find((b) => b.company_id === c.id)?.balance_minor ?? 0)}</Text>
    </VStack></Card>)}</Grid>
    {companies.loading && <Loading />}
  </VStack>;
}

function Repos({ companies }: { companies: any[] }) {
  const { t } = useI18n(); const { isOwner } = useApp();
  const repos = useLoad<{ items: any[] }>('repos');
  const [f, setF] = useState({ companyId: '', name: '', hosting: 'gitflic_cloud', sshUrl: '', baseUrl: '' });
  const act = useAction();
  const [sel, setSel] = useState<string | null>(null);
  const selfHosted = f.hosting.endsWith('_self_hosted');
  const coName = (id: string) => companies.find((c) => c.id === id)?.name ?? '—';
  return <VStack gap={4}>
    <Card padding={0}><Table idKey="id" data={repos.data?.items ?? []} columns={[
      { key: 'name', header: t('ui.repos.name'), width: proportional(1), renderCell: (r: any) => <VStack gap={0}><Text type="label">{r.name}</Text><Text type="supporting">{coName(r.company_id)}</Text></VStack> },
      { key: 'hosting', header: t('ui.repos.hosting'), width: pixel(200), renderCell: (r: any) => <VStack gap={0}><Badge label={t(`ui.hosting.${r.hosting}`)} />{r.forge_base_url && <Text type="supporting">{r.forge_base_url}</Text>}</VStack> },
      { key: 'ssh', header: 'SSH', width: proportional(2), renderCell: (r: any) => <Text type="code">{r.ssh_url}</Text> },
      { key: 'forge', header: t('ui.repos.forge'), width: pixel(160), renderCell: (r: any) => r.hosting !== 'github' ? <Button label={r.forge_project_path ?? t('ui.common.open')} size="sm" variant="ghost" onClick={() => setSel(r.id)} /> : <Text type="supporting">—</Text> },
    ]} /></Card>
    {sel && <ForgePanel repoId={sel} isOwner={isOwner} />}
    {isOwner && <Card padding={5}><VStack gap={3}>
      <HStack hAlign="between"><Heading level={3}>{t('ui.repos.add')}</Heading><SettingLink k="repo.hosting.default" /></HStack>
      <Grid columns={4} gap={3} className="g-4">
        <Selector label={t('ui.common.company')} value={f.companyId} onChange={(v: string) => setF({ ...f, companyId: v })} options={companies.map((c) => ({ value: c.id, label: c.name }))} />
        <TextInput label={t('ui.repos.name')} value={f.name} onChange={(v) => setF({ ...f, name: v })} />
        <Selector label={t('ui.repos.hosting')} value={f.hosting} onChange={(v: string) => setF({ ...f, hosting: v })} options={['gitflic_cloud', 'gitflic_self_hosted', 'gitlab_self_hosted', 'github'].map((h) => ({ value: h, label: t(`ui.hosting.${h}`) }))} />
        <TextInput label={t('ui.repos.ssh_url')} value={f.sshUrl} onChange={(v) => setF({ ...f, sshUrl: v })} placeholder="git@gitflic.ru:owner/repo.git" description={t('ui.repos.ssh_only')} />
        {selfHosted && <TextInput label={t('ui.repos.base_url')} value={f.baseUrl} onChange={(v) => setF({ ...f, baseUrl: v })} placeholder="https://git.example.local" description={t('ui.repos.base_url_hint')} />}
      </Grid>
      <ErrorBanner error={act.error} />
      <HStack hAlign="end"><Button label={t('ui.common.add')} variant="primary" onClick={() => void act.run(async () => { await api('POST', 'repos', { ...f, baseUrl: selfHosted ? f.baseUrl : undefined }); setF({ ...f, name: '', sshUrl: '', baseUrl: '' }); repos.reload(); })} /></HStack>
    </VStack></Card>}
  </VStack>;
}

function Agents({ companies }: { companies: any[] }) {
  const { t } = useI18n(); const { isOwner } = useApp();
  const agents = useLoad<{ items: any[] }>('agents');
  const [f, setF] = useState({ companyId: '', roleKey: '', displayName: '' });
  const act = useAction();
  const coName = (id: string) => companies.find((c) => c.id === id)?.name ?? '—';
  return <VStack gap={4}>
    <Card padding={0}><Table idKey="id" data={agents.data?.items ?? []} columns={[
      { key: 'n', header: t('ui.agents.name'), width: proportional(1.4), renderCell: (a: any) => <Text type="label">{a.display_name}</Text> },
      { key: 'r', header: t('ui.agents.role'), width: proportional(1), renderCell: (a: any) => <Text type="code">{a.role_key}</Text> },
      { key: 'c', header: t('ui.common.company'), width: proportional(1), renderCell: (a: any) => <Text type="body">{coName(a.company_id)}</Text> },
      { key: 's', header: t('ui.agents.status'), width: pixel(120), renderCell: (a: any) => <Badge label={a.status ?? 'active'} /> },
    ]} /></Card>
    {isOwner && <Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.agents.add')}</Heading>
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
  const { t } = useI18n(); const { isOwner, nav, refreshCounts } = useApp();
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
function ForgePanel({ repoId, isOwner }: { repoId: string; isOwner: boolean }) {
  const { t } = useI18n(); const { nav } = useApp();
  const cfg = useLoad<any>('repos/' + repoId + '/forge', [repoId]);
  const mrs = useLoad<{ items: any[] }>(cfg.data?.projectPath ? 'repos/' + repoId + '/merge-requests' : null, [repoId, cfg.data?.projectPath]);
  const act = useAction();
  const [f, setF] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const c = cfg.data;
  const val = (k: string, d: unknown) => f[k] ?? (Array.isArray(d) ? d.join(', ') : (d as string | null) ?? '');
  const save = () => act.run(async () => { await api('PATCH', 'repos/' + repoId + '/forge', f); setF({}); cfg.reload(); });
  const check = () => act.run(async () => { const r = await api('POST', 'repos/' + repoId + '/forge/check'); setMsg(t('ui.repos.forge_connected', { user: r.identity.username })); });
  const merge = (iid: number) => act.run(async () => {
    const r = await api('POST', 'repos/' + repoId + '/merge-requests/' + iid + '/merge');
    setMsg(r.decision === 'card' || r.decision === 'existing' ? t('ui.repos.mr_card', { code: r.card?.code ?? '' }) : t('ui.repos.mr_merged', { sha: r.merge?.merge_commit_sha ?? '' }));
    if (r.card) nav('decisions', r.card.id);
    mrs.reload();
  });
  if (!c) return <Loading />;
  const fields: Array<[string, string, unknown]> = [['projectPath', 'ui.repos.project_path', c.projectPath], ['apiUrl', 'ui.repos.api_url', c.apiUrlOverride], ['tokenRef', 'ui.repos.token_ref', c.tokenRef],
    ['webhookSecretRef', 'ui.repos.webhook_secret_ref', c.webhookSecretRef], ...(c.kind === 'gitlab' ? [['webhookSigningRef', 'ui.repos.webhook_signing_ref', c.webhookSigningRef] as [string, string, unknown]] : []),
    ['caRef', 'ui.repos.ca_ref', c.caRef], ['webhookAllowlist', 'ui.repos.allowlist', c.webhookAllowlist], ['mergeTargets', 'ui.repos.merge_targets', c.mergeTargets]];
  return <Card padding={5}><VStack gap={3}>
    <HStack hAlign="between"><Heading level={3}>{t('ui.repos.forge')}: {c.kind ?? '—'}</Heading><SettingLink k="forge.merge.require_pipeline" /></HStack>
    <Text type="supporting">{t('ui.repos.forge_hint')}</Text>
    <Text type="code">{c.apiUrl ?? '—'}</Text>
    <Text type="supporting">{t('ui.repos.webhook_url')}: {c.webhookPath}</Text>
    {isOwner && <Grid columns={3} gap={3} className="g-3">{fields.map(([k, label, d]) => <TextInput key={k} label={t(label)} value={val(k, d)} onChange={(v) => setF({ ...f, [k]: v })} />)}</Grid>}
    <ErrorBanner error={act.error} />
    {msg && <Banner status="info" title={msg} />}
    {isOwner && <HStack hAlign="end" gap={2}><Button label={t('ui.repos.forge_check')} variant="secondary" onClick={() => void check()} /><Button label={t('ui.common.save')} variant="primary" onClick={() => void save()} /></HStack>}
    <Heading level={4}>{t('ui.repos.open_mrs')}</Heading>
    {(mrs.data?.items ?? []).length === 0 && <Text type="supporting">{t('ui.repos.mr_empty')}</Text>}
    {(mrs.data?.items ?? []).map((m: any) => <HStack key={m.iid} hAlign="between"><Text type="body">!{m.iid} {m.title} ({m.sourceBranch} → {m.targetBranch})</Text><Button label={t('ui.repos.mr_merge')} size="sm" variant="secondary" onClick={() => void merge(m.iid)} /></HStack>)}
  </VStack></Card>;
}
