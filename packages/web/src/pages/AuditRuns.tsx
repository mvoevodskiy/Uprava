import { useEffect, useMemo, useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Table, proportional, pixel } from '@astryxdesign/core/Table';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, PageHead, StatusBadge, canAudit, canManage, useAction, useApp, useLoad , useFmtDate } from '../ui';

export function AuditRuns() {
  const fmtDate = useFmtDate();
  const { t, locale } = useI18n(); const { me } = useApp();
  const auditView = canAudit(me); const manage = canManage(me);
  const audit = useLoad<{ items: any[] }>(auditView ? 'audit?limit=1000' : null);
  const runs = useLoad<{ items: any[] }>(auditView ? 'runs' : null);
  const agents = useLoad<{ items: any[] }>('agents');
  const inis = useLoad<{ items: any[] }>('initiatives');
  const [verify, setVerify] = useState<any>(null);
  const [f, setF] = useState({ agentId: '', prompt: '' });
  const [run, setRun] = useState<any>(null);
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
  const act = useAction();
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
      <Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.runs.title')}</Heading>
        {runs.data?.items.map((r) => <HStack key={r.runId} hAlign="between" vAlign="center"><VStack gap={0}><Text type="code">{r.runId}</Text><Text type="supporting">{agents.data?.items.find((a) => a.id === r.agentId)?.display_name ?? ''} · {fmtDate(r.startedAt)}</Text></VStack><HStack gap={2} vAlign="center"><StatusBadge status={r.status} />{manage && (r.status === 'queued' || r.status === 'running') && <Button label={t('ui.runs.stop')} variant="destructive" onClick={() => void act.run(async () => { await api('POST', `runs/${r.runId}/cancel`, {}); runs.reload(); })} />}</HStack></HStack>)}
      </VStack></Card>
      {manage && <Card padding={5}><VStack gap={3}><Heading level={3}>{t('ui.runs.submit')}</Heading><Text type="supporting">{t('ui.runs.mock_hint')}</Text>
        <Selector label={t('ui.runs.agent')} value={f.agentId} onChange={(v: string) => setF({ ...f, agentId: v })} options={(agents.data?.items ?? []).map((a) => ({ value: a.id, label: a.display_name }))} />
        <TextInput label={t('ui.runs.prompt')} value={f.prompt} onChange={(v) => setF({ ...f, prompt: v })} />
        <Button label={t('ui.runs.start')} variant="primary" onClick={() => void act.run(async () => {
          const ini = inis.data?.items.find((i) => i.company_id === agent?.company_id);
          const r = await api('POST', 'runs', { agentId: f.agentId, initiativeId: ini?.id, prompt: f.prompt });
          setRun(await api('GET', `runs/${r.runId}`)); runs.reload();
        })} />
        {run && <Banner status="success" title={`${run.runId} · ${run.status}`} description={<Text type="code">{run.events.map((e: any) => e.type).join(' → ')}</Text>} />}
      </VStack></Card>}
    </Grid>
  </VStack>;
}
