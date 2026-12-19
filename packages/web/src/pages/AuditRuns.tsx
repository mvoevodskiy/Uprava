import { AgentLink, CompanyLink, RunLink, TaskLink } from '../components/EntityNav';
import { RunDetailCard, fmtDuration } from '../components/RunDetailCard';
import { useEffect, useMemo, useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, PageHead, StatusBadge, canAudit, canManage, useAction, useApp, useLoad , useFmtDate } from '../ui';

export function AuditRuns() {
  const fmtDate = useFmtDate();
  const { t, locale, money } = useI18n(); const { me, arg, route } = useApp(); const sub = route.sub;
  const auditView = canAudit(me); const manage = canManage(me);
  const audit = useLoad<{ items: any[] }>(auditView ? 'audit?limit=1000' : null);
  // Runs list filters are mirrored in the hash query (#/audit?agentId=…&companyId=…&status=…&taskId=…&from=…&to=…&q=…).
  const legacyAgent = arg && arg !== 'run' ? arg : '';
  const rf = {
    agentId: route.query.agentId ?? legacyAgent,
    companyId: route.query.companyId ?? '',
    status: route.query.status ?? '',
    taskId: route.query.taskId ?? '',
    from: route.query.from ?? '',
    to: route.query.to ?? '',
    q: route.query.q ?? '',
  };
  const runsQuery = (() => {
    const p = new URLSearchParams();
    if (rf.agentId) p.set('agentId', rf.agentId);
    if (rf.companyId) p.set('companyId', rf.companyId);
    if (rf.status) p.set('status', rf.status);
    if (rf.taskId) p.set('taskId', rf.taskId);
    if (rf.from) p.set('from', new Date(rf.from + 'T00:00:00').toISOString());
    if (rf.to) p.set('to', new Date(rf.to + 'T23:59:59.999').toISOString());
    if (rf.q) p.set('q', rf.q);
    p.set('limit', '300');
    return p.toString();
  })();
  const runs = useLoad<{ items: any[] }>(auditView ? `runs?${runsQuery}` : null, [runsQuery]);
  const allRuns = useLoad<{ items: any[] }>(auditView ? 'runs?limit=300' : null);
  const filterQuery = (f: Record<string, string>) => {
    const p = new URLSearchParams();
    for (const k of ['agentId', 'companyId', 'status', 'taskId', 'from', 'to', 'q']) if (f[k]) p.set(k, f[k]!);
    return p.toString();
  };
  const setRunFilter = (patch: Partial<typeof rf>) => {
    const qs = filterQuery({ ...rf, ...patch } as Record<string, string>);
    location.hash = '/audit' + (qs ? '?' + qs : '');
  };
  const runFiltersActive = Object.values(rf).some(Boolean);
  const backToRuns = () => {
    const qs = filterQuery(rf);
    location.hash = '/audit' + (qs ? '?' + qs : '');
    scrollTo(0, 0);
  };
  const detailRunId = arg === 'run' ? sub : '';
  const agents = useLoad<{ items: any[] }>('agents');
  const companies = useLoad<{ items: any[] }>(auditView ? 'companies?includeArchived=true' : null);
  // Deep link from the agents list: #/audit/<agentId> shows only that agent's runs.
  const agentFilter = rf.agentId;
  const inis = useLoad<{ items: any[] }>('initiatives');
  const [verify, setVerify] = useState<any>(null);
  const [f, setF] = useState({ agentId: '', prompt: '' });
  const [aq, setAq] = useState('');
  const [objType, setObjType] = useState('');
  const [companyF, setCompanyF] = useState('');
  const [actorF, setActorF] = useState('');
  const [pageNo, setPageNo] = useState(0);
  const PAGE = 25;
  const auditItems: any[] = audit.data?.items ?? [];
  const objTypes = useMemo(() => [...new Set(auditItems.map((r) => String(r.object_type ?? '')).filter(Boolean))].sort(), [audit.data]);
  const companyItems: any[] = companies.data?.items ?? [];
  const agentItems: any[] = agents.data?.items ?? [];
  const runItems: any[] = runs.data?.items ?? [];
  const companyName = (id: unknown) => (id ? companyItems.find((c) => c.id === id)?.name : undefined) as string | undefined;
  const agentName = (id: unknown) => (id ? agentItems.find((a) => a.id === id)?.display_name : undefined) as string | undefined;
  const runOf = (id: unknown) => runItems.find((r) => r.runId === id);
  /** Human-readable object of an audit row: agent name, company name, or the agent and status of a run. */
  const objectLabel = (r: any): string => {
    const id = r.object_id;
    if (r.object_type === 'agent') return agentName(id) ?? (id ? String(id).slice(0, 8) : '');
    if (r.object_type === 'company') return companyName(id) ?? companyName(r.company_id) ?? (id ? String(id).slice(0, 8) : '');
    if (r.object_type === 'run') {
      const run = runOf(id);
      const ag = agentName(run?.agentId ?? r.payload?.agentId);
      return ag ? t('ui.audit.run_of_agent', { name: ag }) : t('ui.audit.run_object');
    }
    return id ? String(id).slice(0, 12) : '';
  };
  /** Who performed the action: role, and the agent name when an agent acted. */
  const actorLabel = (r: any): string => {
    const kind = t('ui.audit.actor_kind.' + String(r.actor_kind ?? 'system'));
    const ag = r.actor_kind === 'agent' ? agentName(r.actor_id) : undefined;
    return ag ? `${kind}: ${ag}` : kind;
  };
  /** Outcome: run status for runs, otherwise the recorded decision. */
  const resultOf = (r: any): { label: string; variant: 'success' | 'error' | 'warning' | 'neutral' } | null => {
    if (r.object_type === 'run') {
      const st = runOf(r.object_id)?.status;
      if (st) return { label: t('ui.status.' + st) === 'ui.status.' + st ? String(st) : t('ui.status.' + st), variant: st === 'finished' ? 'success' : st === 'failed' ? 'error' : st === 'cancelled' ? 'warning' : 'neutral' };
    }
    const d = r.decision;
    if (!d) return null;
    return { label: t('ui.audit.decision.' + d), variant: d === 'deny' || d === 'failed' ? 'error' : d === 'card' ? 'warning' : 'success' };
  };
  const filtered = useMemo(() => {
    const needle = aq.trim().toLowerCase();
    return auditItems.filter((r) => (!objType || r.object_type === objType)
      && (!companyF || r.company_id === companyF)
      && (!actorF || r.actor_kind === actorF)
      && (!needle || [r.action, r.object_type, r.object_id, r.actor_kind, r.channel, String(r.id), objectLabel(r), actorLabel(r), companyName(r.company_id), resultOf(r)?.label].some((v) => String(v ?? '').toLowerCase().includes(needle))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audit.data, aq, objType, companyF, actorF, agents.data, companies.data, runs.data, locale]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const cur = Math.min(pageNo, pages - 1);
  const pageRows = filtered.slice(cur * PAGE, cur * PAGE + PAGE);
  useEffect(() => { setPageNo(0); }, [aq, objType, companyF, actorF]);
  const filtersActive = !!(aq || objType || companyF || actorF);
  const actorKinds = useMemo(() => [...new Set(auditItems.map((r) => String(r.actor_kind ?? '')).filter(Boolean))].sort(), [audit.data]);
  const visibleRuns: any[] = runs.data?.items ?? [];
  const act = useAction();
  const openRun = (id: string) => {
    const qs = filterQuery(rf);
    location.hash = `/audit/run/${encodeURIComponent(id)}` + (qs ? '?' + qs : '');
    scrollTo(0, 0);
  };
  if (!auditView) return <Banner status="info" title={t('ui.settings.read_only')} />;
  const agent = agents.data?.items.find((a) => a.id === f.agentId);
  const runStatusOptions = ['queued', 'running', 'finished', 'failed', 'cancelled'];
  if (detailRunId) return <VStack gap={4}><RunDetailCard runId={detailRunId} onBack={backToRuns} /></VStack>;
  return <VStack gap={4}>
    <PageHead title={t('ui.audit.title')} subtitle={t('ui.audit.subtitle')} actions={<Button label={t('ui.audit.verify')} variant="primary" onClick={() => void act.run(async () => setVerify(await api('GET', 'audit/verify')))} data-testid="verify" />} />
    {verify && <Banner status={verify.ok ? 'success' : 'error'} title={verify.ok ? t('ui.audit.verified', { count: verify.count }) : t('ui.audit.broken', { id: verify.brokenAt })} description={verify.lastHash ? <Text type="code">{verify.lastHash}</Text> : undefined} />}
    <ErrorBanner error={act.error ?? audit.error} />
    <HStack gap={3} vAlign="end" wrap="wrap">
      <TextInput label={t('ui.audit.search')} value={aq} onChange={setAq} hasClear placeholder={t('ui.audit.search_hint')} htmlName="audit-search" width={360} />
      <Selector label={t('ui.audit.object_type')} value={objType} onChange={(v: string) => setObjType(v)} options={[{ value: '', label: t('ui.common.all') }, ...objTypes.map((x) => ({ value: x, label: x }))]} />
      <Selector label={t('ui.common.company')} value={companyF} onChange={(v: string) => setCompanyF(v)} options={[{ value: '', label: t('ui.agents.all_companies') }, ...companyItems.map((c) => ({ value: c.id, label: c.name }))]} data-testid="audit-company-filter" />
      <Selector label={t('ui.audit.actor')} value={actorF} onChange={(v: string) => setActorF(v)} options={[{ value: '', label: t('ui.common.all') }, ...actorKinds.map((x) => ({ value: x, label: t('ui.audit.actor_kind.' + x) }))]} data-testid="audit-actor-filter" />
      {filtersActive && <Button label={t('ui.audit.reset_filters')} size="sm" variant="ghost" onClick={() => { setAq(''); setObjType(''); setCompanyF(''); setActorF(''); }} data-testid="audit-reset" />}
      <Text type="supporting">{t('ui.audit.count', { count: filtered.length })}</Text>
    </HStack>
    <Card padding={0}><Table idKey="id" data={pageRows} columns={[
      { key: 'id', header: '#', width: pixel(60), renderCell: (r: any) => <Text type="code">{r.id}</Text> },
      { key: 'a', header: t('ui.audit.action'), width: proportional(1.4), renderCell: (r: any) => { const obj = objectLabel(r); return <VStack gap={0}><Text type="label">{r.action}</Text><Text type="supporting" data-testid={`audit-object-${r.id}`}>{r.object_type}{obj ? ` · ${obj}` : ''}</Text></VStack>; } },
      { key: 'w', header: t('ui.audit.actor'), width: proportional(1.2), renderCell: (r: any) => { const co = companyName(r.company_id); return <VStack gap={0}><Text type="supporting" data-testid={`audit-actor-${r.id}`}>{actorLabel(r)}{r.channel ? ` · ${r.channel}` : ''}</Text>{co && (r.company_id ? <CompanyLink id={r.company_id} name={co} /> : <Text type="supporting" data-testid={`audit-company-${r.id}`}>{co}</Text>)}</VStack>; } },
      { key: 'res', header: t('ui.audit.result'), width: pixel(140), renderCell: (r: any) => { const res = resultOf(r); return res ? <Badge label={res.label} variant={res.variant} data-testid={`audit-result-${r.id}`} /> : <Text type="supporting" color="secondary">—</Text>; } },
      { key: 't', header: t('ui.audit.time'), width: pixel(190), renderCell: (r: any) => <Text type="supporting">{fmtDate(r.occurred_at)}</Text> },
      { key: 'h', header: 'SHA-256', width: pixel(150), renderCell: (r: any) => <Text type="code" color="secondary">{String(r.hash).slice(0, 12)}…</Text> },
    ]} /></Card>
    {audit.data && filtered.length === 0 && <Text type="supporting">{t('ui.audit.empty')}</Text>}
    <HStack gap={2} vAlign="center" hAlign="end">
      <Button label={t('ui.audit.first_page')} size="sm" variant="ghost" isDisabled={cur === 0} onClick={() => setPageNo(0)} data-testid="audit-first" />
      <Button label={t('ui.common.back')} size="sm" variant="secondary" isDisabled={cur === 0} onClick={() => setPageNo(cur - 1)} data-testid="audit-prev" />
      <Text type="supporting">{t('ui.audit.page', { page: cur + 1, pages })}</Text>
      <Button label={t('ui.common.next')} size="sm" variant="secondary" isDisabled={cur >= pages - 1} onClick={() => setPageNo(cur + 1)} data-testid="audit-next" />
      <Button label={t('ui.audit.last_page')} size="sm" variant="ghost" isDisabled={cur >= pages - 1} onClick={() => setPageNo(pages - 1)} data-testid="audit-last" />
    </HStack>
    <Grid columns={2} gap={4} className="g-2">
      <Card padding={5}><VStack gap={3}><HStack gap={2} vAlign="center" wrap="wrap"><Heading level={3}>{t('ui.runs.title')}</Heading>
          {agentFilter && <Badge label={`${t('ui.runs.filter_agent')}: ${agents.data?.items.find((a) => a.id === agentFilter)?.display_name ?? agentFilter.slice(0, 8)}`} data-testid="runs-agent-badge" />}
        </HStack>
        <HStack gap={2} vAlign="end" wrap="wrap" className="runs-filter-bar" data-testid="runs-filter-bar">
          <TextInput label={t('ui.runs.filter_search')} value={rf.q} onChange={(v) => setRunFilter({ q: v })} hasClear placeholder={t('ui.runs.filter_search_ph')} htmlName="runs-search" width={240} data-testid="runs-filter-q" />
          <Selector label={t('ui.runs.filter_agent')} value={rf.agentId} onChange={(v: string) => setRunFilter({ agentId: v })} options={[{ value: '', label: t('ui.runs.all_agents') }, ...agentItems.filter((a) => !rf.companyId || a.company_id === rf.companyId).map((a) => ({ value: a.id, label: a.display_name }))]} data-testid="runs-filter-agent" />
          <Selector label={t('ui.runs.filter_company')} value={rf.companyId} onChange={(v: string) => setRunFilter({ companyId: v })} options={[{ value: '', label: t('ui.runs.all_companies') }, ...companyItems.map((c) => ({ value: c.id, label: c.name }))]} data-testid="runs-filter-company" />
          <Selector label={t('ui.runs.filter_status')} value={rf.status} onChange={(v: string) => setRunFilter({ status: v })} options={[{ value: '', label: t('ui.runs.all_statuses') }, ...runStatusOptions.map((x) => ({ value: x, label: t('ui.status.' + x) }))]} data-testid="runs-filter-status" />
          <TextInput label={t('ui.runs.filter_task')} value={rf.taskId} onChange={(v) => setRunFilter({ taskId: v.trim() })} hasClear htmlName="runs-task" width={200} data-testid="runs-filter-task" />
          <label className="runs-date-filter"><Text type="supporting">{t('ui.runs.filter_from')}</Text><input type="date" value={rf.from} onChange={(e) => setRunFilter({ from: e.target.value })} data-testid="runs-filter-from" /></label>
          <label className="runs-date-filter"><Text type="supporting">{t('ui.runs.filter_to')}</Text><input type="date" value={rf.to} onChange={(e) => setRunFilter({ to: e.target.value })} data-testid="runs-filter-to" /></label>
          {runFiltersActive && <Button label={t('ui.runs.filter_reset')} size="sm" variant="ghost" onClick={() => setRunFilter({ agentId: '', companyId: '', status: '', taskId: '', from: '', to: '', q: '' })} data-testid="runs-filter-reset" />}
          <Text type="supporting" data-testid="runs-filtered-count">{t('ui.runs.filtered_count', { shown: visibleRuns.length, total: allRuns.data?.items.length ?? visibleRuns.length })}</Text>
        </HStack>
        <ErrorBanner error={runs.error} />
        {runs.data && visibleRuns.length === 0 && <Text type="supporting">{t('ui.runs.empty')}</Text>}
        {visibleRuns.map((r) => <HStack key={r.runId} hAlign="between" vAlign="center"><VStack gap={0}><RunLink runId={r.runId} /><Text type="supporting">{(() => { const ag = agents.data?.items.find((a) => a.id === r.agentId); return ag ? <AgentLink companyId={ag.company_id} agentId={ag.id} name={ag.display_name} /> : (r.agentName ?? ''); })()}{r.companyId && r.companyName ? <> · <CompanyLink id={r.companyId} name={r.companyName} /></> : null} · {fmtDate(r.startedAt)}{r.durationMs != null ? ` · ${fmtDuration(r.durationMs, t)}` : ''}{r.costMinor != null ? ` · ${money(Number(r.costMinor))}` : ''}</Text>
            {r.taskId && r.companyId && <Text type="supporting">{t('ui.run_detail.task')}: <TaskLink companyId={r.companyId} taskId={r.taskId} /></Text>}
            <Text type="supporting">{skillLabel(r, t)}</Text>
            <RunWorkSummary run={r} t={t} />
            {r.prompt && <Text type="supporting">{t('ui.runs.prompt_label')}: {r.prompt}</Text>}
            <Button label={t('ui.runs.open_card')} size="sm" variant="ghost" onClick={() => openRun(r.runId)} data-testid={`run-details-${r.runId}`} />
          </VStack><HStack gap={2} vAlign="center"><StatusBadge status={r.status} />{manage && (r.status === 'queued' || r.status === 'running') && <Button label={t('ui.runs.stop')} variant="destructive" onClick={() => void act.run(async () => { await api('POST', `runs/${r.runId}/cancel`, {}); runs.reload(); })} />}</HStack></HStack>)}
      </VStack></Card>
      {manage && <Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.runs.submit')}</Heading><Text type="supporting">{t('ui.runs.task_hint')}</Text>
        <Selector label={t('ui.runs.agent')} value={f.agentId} onChange={(v: string) => setF({ ...f, agentId: v })} options={(agents.data?.items ?? []).map((a) => ({ value: a.id, label: a.display_name }))} />
        <TextInput label={t('ui.runs.prompt')} value={f.prompt} onChange={(v) => setF({ ...f, prompt: v })} />
        <Button label={t('ui.runs.start')} variant="primary" onClick={() => void act.run(async () => {
          const ini = inis.data?.items.find((i) => i.company_id === agent?.company_id);
          const r = await api('POST', 'runs', { agentId: f.agentId, initiativeId: ini?.id, prompt: f.prompt });
          runs.reload(); allRuns.reload(); openRun(r.runId);
        })} />
      </VStack></Card>}
    </Grid>
  </VStack>;
}

function skillLabel(r: any, t: (k: string, p?: Record<string, unknown>) => string): string {
  if (!r.documentVersionId || r.documentVersionId === 'unassigned') return t('ui.runs.skill_unassigned');
  return t('ui.runs.skill_label', { title: r.skillTitle ?? r.documentVersionId, version: r.skillVersion ?? '—', id: String(r.documentVersionId).slice(0, 8) });
}

/** Tools used by a run (distinct names with call counts) and its token usage; visible to every role that may read runs. */
export function runTools(run: any): Array<{ tool: string; calls: number }> {
  const counts = new Map<string, number>();
  for (const e of (run?.events ?? []) as any[]) {
    if (e?.type !== 'ToolCall' || (e.phase && e.phase !== 'call') || typeof e.tool !== 'string') continue;
    counts.set(e.tool, (counts.get(e.tool) ?? 0) + 1);
  }
  return [...counts.entries()].map(([tool, calls]) => ({ tool, calls }));
}

function RunWorkSummary({ run, t }: { run: any; t: (k: string, p?: Record<string, unknown>) => string }) {
  const tools = runTools(run);
  const u = run?.usage ?? {};
  const tin = Number(u.inputTokens ?? 0); const tout = Number(u.outputTokens ?? 0);
  return <VStack gap={0} data-testid={`run-work-${run.runId ?? ''}`}>
    <Text type="supporting">{t('ui.runs.tools_label')}: {tools.length ? tools.map((x) => x.calls > 1 ? `${x.tool} ×${x.calls}` : x.tool).join(', ') : t('ui.runs.tools_none')}</Text>
    <Text type="supporting">{t('ui.runs.tokens_label', { input: tin.toLocaleString('ru-RU'), output: tout.toLocaleString('ru-RU') })}</Text>
  </VStack>;
}
