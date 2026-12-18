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
  const { t, locale } = useI18n(); const { me, arg, nav } = useApp();
  const auditView = canAudit(me); const manage = canManage(me);
  const audit = useLoad<{ items: any[] }>(auditView ? 'audit?limit=1000' : null);
  const runs = useLoad<{ items: any[] }>(auditView ? 'runs' : null);
  const agents = useLoad<{ items: any[] }>('agents');
  // Deep link from the agents list: #/audit/<agentId> shows only that agent's runs.
  const agentFilter = arg;
  const inis = useLoad<{ items: any[] }>('initiatives');
  const [verify, setVerify] = useState<any>(null);
  const [f, setF] = useState({ agentId: '', prompt: '' });
  const [run, setRun] = useState<any>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [aq, setAq] = useState('');
  const [objType, setObjType] = useState('');
  const [pageNo, setPageNo] = useState(0);
  const PAGE = 25;
  const auditItems: any[] = audit.data?.items ?? [];
  const objTypes = useMemo(() => [...new Set(auditItems.map((r) => String(r.object_type ?? '')).filter(Boolean))].sort(), [audit.data]);
  const filtered = useMemo(() => {
    const needle = aq.trim().toLowerCase();
    return auditItems.filter((r) => (!objType || r.object_type === objType)
      && (!needle || [r.action, r.object_type, r.object_id, r.actor_kind, r.channel, String(r.id)].some((v) => String(v ?? '').toLowerCase().includes(needle))));
  }, [audit.data, aq, objType]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const cur = Math.min(pageNo, pages - 1);
  const pageRows = filtered.slice(cur * PAGE, cur * PAGE + PAGE);
  useEffect(() => { setPageNo(0); }, [aq, objType]);
  const visibleRuns: any[] = (runs.data?.items ?? []).filter((r) => !agentFilter || r.agentId === agentFilter);
  const act = useAction();
  const openRun = async (id: string) => { if (selected === id) { setSelected(null); setDetail(null); return; } const d = await act.run(async () => api('GET', `runs/${id}`)); if (d) { setSelected(id); setDetail(d); } };
  if (!auditView) return <Banner status="info" title={t('ui.settings.read_only')} />;
  const agent = agents.data?.items.find((a) => a.id === f.agentId);
  return <VStack gap={4}>
    <PageHead title={t('ui.audit.title')} subtitle={t('ui.audit.subtitle')} actions={<Button label={t('ui.audit.verify')} variant="primary" onClick={() => void act.run(async () => setVerify(await api('GET', 'audit/verify')))} data-testid="verify" />} />
    {verify && <Banner status={verify.ok ? 'success' : 'error'} title={verify.ok ? t('ui.audit.verified', { count: verify.count }) : t('ui.audit.broken', { id: verify.brokenAt })} description={verify.lastHash ? <Text type="code">{verify.lastHash}</Text> : undefined} />}
    <ErrorBanner error={act.error ?? audit.error} />
    <HStack gap={3} vAlign="end" wrap="wrap">
      <TextInput label={t('ui.audit.search')} value={aq} onChange={setAq} hasClear placeholder={t('ui.audit.search_hint')} htmlName="audit-search" width={360} />
      <Selector label={t('ui.audit.object_type')} value={objType} onChange={(v: string) => setObjType(v)} options={[{ value: '', label: t('ui.common.all') }, ...objTypes.map((x) => ({ value: x, label: x }))]} />
      <Text type="supporting">{t('ui.audit.count', { count: filtered.length })}</Text>
    </HStack>
    <Card padding={0}><Table idKey="id" data={pageRows} columns={[
      { key: 'id', header: '#', width: pixel(60), renderCell: (r: any) => <Text type="code">{r.id}</Text> },
      { key: 'a', header: t('ui.audit.action'), width: proportional(1.2), renderCell: (r: any) => <VStack gap={0}><Text type="label">{r.action}</Text><Text type="supporting">{r.object_type}{r.object_id ? ` · ${String(r.object_id).slice(0, 12)}` : ''}</Text></VStack> },
      { key: 'w', header: t('ui.audit.actor'), width: proportional(1), renderCell: (r: any) => <Text type="supporting">{r.actor_kind} · {r.channel ?? ''}</Text> },
      { key: 't', header: t('ui.audit.time'), width: pixel(190), renderCell: (r: any) => <Text type="supporting">{fmtDate(r.occurred_at)}</Text> },
      { key: 'h', header: 'SHA-256', width: pixel(150), renderCell: (r: any) => <Text type="code" color="secondary">{String(r.hash).slice(0, 12)}…</Text> },
    ]} /></Card>
    {audit.data && filtered.length === 0 && <Text type="supporting">{t('ui.audit.empty')}</Text>}
    <HStack gap={2} vAlign="center" hAlign="end">
      <Button label={t('ui.common.back')} size="sm" variant="secondary" isDisabled={cur === 0} onClick={() => setPageNo(cur - 1)} data-testid="audit-prev" />
      <Text type="supporting">{t('ui.audit.page', { page: cur + 1, pages })}</Text>
      <Button label={t('ui.common.next')} size="sm" variant="secondary" isDisabled={cur >= pages - 1} onClick={() => setPageNo(cur + 1)} data-testid="audit-next" />
    </HStack>
    <Grid columns={2} gap={4} className="g-2">
      <Card padding={5}><VStack gap={3}><HStack gap={2} vAlign="center" wrap="wrap"><Heading level={3}>{t('ui.runs.title')}</Heading>
          {agentFilter && <><Badge label={t('ui.runs.filter_agent', { name: agents.data?.items.find((a) => a.id === agentFilter)?.display_name ?? agentFilter.slice(0, 8) })} /><Button label={t('ui.runs.filter_clear')} size="sm" variant="ghost" onClick={() => nav('audit')} data-testid="runs-filter-clear" /></>}
        </HStack>
        <ErrorBanner error={runs.error} />
        {runs.data && visibleRuns.length === 0 && <Text type="supporting">{t('ui.runs.empty')}</Text>}
        {visibleRuns.map((r) => <HStack key={r.runId} hAlign="between" vAlign="center"><VStack gap={0}><Text type="code">{r.runId}</Text><Text type="supporting">{agents.data?.items.find((a) => a.id === r.agentId)?.display_name ?? ''} · {fmtDate(r.startedAt)}</Text>
            <Text type="supporting">{skillLabel(r, t)}</Text>
            <RunWorkSummary run={r} t={t} />
            {r.prompt && <Text type="supporting">{t('ui.runs.prompt_label')}: {r.prompt}</Text>}
            <Button label={selected === r.runId ? t('ui.runs.hide_details') : t('ui.runs.details')} size="sm" variant="ghost" onClick={() => void openRun(r.runId)} data-testid={`run-details-${r.runId}`} />
          </VStack><HStack gap={2} vAlign="center"><StatusBadge status={r.status} />{manage && (r.status === 'queued' || r.status === 'running') && <Button label={t('ui.runs.stop')} variant="destructive" onClick={() => void act.run(async () => { await api('POST', `runs/${r.runId}/cancel`, {}); runs.reload(); })} />}</HStack></HStack>)}
      </VStack></Card>
      {manage && <Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.runs.submit')}</Heading><Text type="supporting">{t('ui.runs.task_hint')}</Text>
        <Selector label={t('ui.runs.agent')} value={f.agentId} onChange={(v: string) => setF({ ...f, agentId: v })} options={(agents.data?.items ?? []).map((a) => ({ value: a.id, label: a.display_name }))} />
        <TextInput label={t('ui.runs.prompt')} value={f.prompt} onChange={(v) => setF({ ...f, prompt: v })} />
        <Button label={t('ui.runs.start')} variant="primary" onClick={() => void act.run(async () => {
          const ini = inis.data?.items.find((i) => i.company_id === agent?.company_id);
          const r = await api('POST', 'runs', { agentId: f.agentId, initiativeId: ini?.id, prompt: f.prompt });
          const d = await api('GET', `runs/${r.runId}`); setRun(d); setSelected(r.runId); setDetail(d); runs.reload();
        })} />
        {run && !selected && <RunDetails run={run} agents={agents.data?.items ?? []} />}
      </VStack></Card>}
    </Grid>
    {selected && detail && <RunDetails run={detail} agents={agents.data?.items ?? []} onClose={() => { setSelected(null); setDetail(null); }} />}
  </VStack>;
}

function skillLabel(r: any, t: (k: string, p?: Record<string, unknown>) => string): string {
  if (!r.documentVersionId || r.documentVersionId === 'unassigned') return t('ui.runs.skill_unassigned');
  return t('ui.runs.skill_label', { title: r.skillTitle ?? r.documentVersionId, version: r.skillVersion ?? '—', id: String(r.documentVersionId).slice(0, 8) });
}

/** Selected run: original task, compiled skill version and the full readable agent answer. */
function RunDetails({ run, agents, onClose }: { run: any; agents: any[]; onClose?: () => void }) {
  const { t } = useI18n();
  const agentName = agents.find((a) => a.id === run.agentId)?.display_name;
  const events: any[] = run.events ?? [];
  const output: string | null = run.outputText ?? (events.filter((e) => e.type === 'Transcript').map((e) => e.chunk).join('') || null);
  return <Card padding={5} data-testid="run-details"><VStack gap={3}>
    <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
      <Heading level={3}>{t('ui.runs.details_title')}</Heading>
      <HStack gap={2} vAlign="center"><StatusBadge status={run.status} />{onClose && <Button label={t('ui.common.close')} size="sm" variant="ghost" onClick={onClose} />}</HStack>
    </HStack>
    <Text type="code">{run.runId}</Text>
    {agentName && <Text type="supporting">{t('ui.runs.agent')}: {agentName}</Text>}
    <VStack gap={1}><Text type="label">{t('ui.runs.prompt_label')}</Text><pre className="run-output" data-testid="run-prompt">{run.prompt ?? '—'}</pre></VStack>
    <Text type="supporting" data-testid="run-skill">{skillLabel(run, t)}</Text>
    <VStack gap={1}><Text type="label">{t('ui.runs.output_label')}</Text>
      {output ? <pre className="run-output" data-testid="run-output">{output}</pre> : <Text type="supporting">{t('ui.runs.output_empty')}</Text>}
    </VStack>
    <RunWorkSummary run={run} t={t} />
    {events.length > 0 && <Text type="supporting">{t('ui.runs.events')}: {events.map((e: any) => e.type).join(' → ')}</Text>}
  </VStack></Card>;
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
