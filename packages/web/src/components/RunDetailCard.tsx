import { useEffect, useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, StatusBadge, canManage, useAction, useApp, useFmtDate, useLoad } from '../ui';
import { AgentLink, Breadcrumbs, CompanyLink, TaskLink } from './EntityNav';

export function fmtDuration(ms: number | null | undefined, t: (k: string, v?: Record<string, unknown>) => string): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return t('ui.unit.seconds', { n: s });
  const m = Math.floor(s / 60);
  if (m < 60) return `${t('ui.unit.minutes', { n: m })} ${t('ui.unit.seconds', { n: s % 60 })}`;
  const h = Math.floor(m / 60);
  return `${t('ui.unit.hours', { n: h })} ${t('ui.unit.minutes', { n: m % 60 })}`;
}

function Kpi({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return <Card padding={3} className="run-kpi"><VStack gap={0} data-testid={testId}><Text type="supporting">{label}</Text><Text type="label">{value}</Text></VStack></Card>;
}

const STEP_VARIANT: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'error'> = { tool_call: 'info', cost: 'neutral', error: 'error', recovery: 'warning', status: 'success', llm_step: 'neutral' };

/** Run card: summary, KPI (duration, model, tokens, cost), step trace and event log. */
export function RunDetailCard({ runId, onBack, embedded }: { runId: string; onBack?: () => void; embedded?: boolean }) {
  const i18n = useI18n();
  const { t, money, num } = i18n;
  const fmtDate = useFmtDate();
  const { me, nav } = useApp();
  const manage = canManage(me);
  const detail = useLoad<any>(`runs/${runId}`, [runId]);
  const [tab, setTab] = useState('overview');
  const act = useAction();
  const status = detail.data?.status;
  useEffect(() => {
    if (status !== 'queued' && status !== 'running') return;
    const id = setInterval(() => detail.reload(), 5000);
    return () => clearInterval(id);
  }, [status, detail.reload]);

  const back = onBack ?? (() => nav('audit'));
  if (detail.loading) return <Loading />;
  if (detail.error || !detail.data) return <VStack gap={3}><Button label={t('ui.run_detail.back')} size="sm" variant="ghost" onClick={back} /><ErrorBanner error={detail.error} /></VStack>;
  const run = detail.data;
  const steps: any[] = run.steps ?? [];
  const logs: any[] = run.logs ?? [];
  const u = run.usage ?? {};
  const events: any[] = run.events ?? [];
  const output: string | null = run.outputText ?? (events.filter((e) => e.type === 'Transcript').map((e) => e.chunk).join('') || null);
  const cancel = () => act.run(async () => { await api('POST', `runs/${runId}/cancel`, {}); detail.reload(); });

  return (
    <VStack gap={4} data-testid="run-detail-card">
      {!embedded && <Breadcrumbs items={[{ label: t('ui.runs.title'), onClick: back }, { label: String(run.runId ?? runId).slice(0, 12) }]} />}
      <Card padding={5}>
        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
            <VStack gap={1}>
              <Text type="supporting" data-i18n-key="ui.run_detail.title">{t('ui.run_detail.title')}</Text>
              <Heading level={embedded ? 3 : 1}><Text type="code">{run.runId ?? runId}</Text></Heading>
            </VStack>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <StatusBadge status={run.status} />
              {manage && (run.status === 'queued' || run.status === 'running') && <Button label={t('ui.run_detail.cancel')} size="sm" variant="destructive" isLoading={act.busy} onClick={() => void cancel()} data-testid="run-cancel" />}
              <Button label={t('ui.run_detail.back')} size="sm" variant="secondary" onClick={back} data-testid="run-back" />
            </HStack>
          </HStack>
          <ErrorBanner error={act.error} />
          <Grid columns={3} gap={3} className="g-2">
            <VStack gap={0}><Text type="supporting">{t('ui.run_detail.company')}</Text>{run.companyId ? <CompanyLink id={run.companyId} name={run.companyName ?? undefined} /> : <Text type="label">—</Text>}</VStack>
            <VStack gap={0}><Text type="supporting">{t('ui.run_detail.agent')}</Text>
              {run.agentId && run.companyId ? <HStack gap={1} vAlign="center"><AgentLink companyId={run.companyId} agentId={run.agentId} name={run.agentName ?? undefined} />{run.agentRole && <Badge label={run.agentRole} />}</HStack> : <Text type="label">{run.agentName ?? '—'}</Text>}</VStack>
            <VStack gap={0}><Text type="supporting">{t('ui.run_detail.task')}</Text>
              {run.taskId && run.companyId ? <HStack gap={1} vAlign="center" wrap="wrap"><TaskLink companyId={run.companyId} taskId={run.taskId} title={run.taskTitle ?? undefined} />{run.taskStage && <StatusBadge status={run.taskStage} />}</HStack> : <Text type="label">—</Text>}</VStack>
            <VStack gap={0}><Text type="supporting">{t('ui.run_detail.started')}</Text><Text type="label">{fmtDate(run.startedAt)}</Text></VStack>
            <VStack gap={0}><Text type="supporting">{t('ui.run_detail.finished')}</Text><Text type="label">{fmtDate(run.finishedAt)}</Text></VStack>
            <VStack gap={0}>
              <Text type="label">{!run.documentVersionId || run.documentVersionId === 'unassigned' ? t('ui.runs.skill_unassigned') : t('ui.runs.skill_label', { title: run.skillTitle ?? run.documentVersionId, version: run.skillVersion ?? '—', id: String(run.documentVersionId).slice(0, 8) })}</Text></VStack>
          </Grid>
          <Grid columns={4} gap={3} className="g-2">
            <Kpi label={t('ui.run_detail.duration')} value={fmtDuration(run.durationMs, t)} testId="run-kpi-duration" />
            <Kpi label={t('ui.run_detail.model')} value={run.model ?? '—'} testId="run-kpi-model" />
            <Kpi label={t('ui.run_detail.tokens')} value={`${num(Number(u.inputTokens ?? 0))} / ${num(Number(u.outputTokens ?? 0))}`} testId="run-kpi-tokens" />
            <Kpi label={t('ui.run_detail.cost')} value={run.costMinor != null ? money(Number(run.costMinor)) : run.costUsdMicros ? `$${(Number(run.costUsdMicros) / 1_000_000).toFixed(4)}` : '—'} testId="run-kpi-cost" />
          </Grid>
        </VStack>
      </Card>

      <TabList value={tab} onChange={(v: string) => setTab(v)}>
        <Tab value="overview" label={t('ui.run_detail.tab_overview')} />
        <Tab value="trace" label={t('ui.run_detail.tab_trace')} />
        <Tab value="logs" label={t('ui.run_detail.tab_logs')} />
      </TabList>

      {tab === 'overview' && (
        <Card padding={5} data-testid="run-overview">
          <VStack gap={3}>
            <VStack gap={1}><Text type="label">{t('ui.runs.prompt_label')}</Text><pre className="run-output" data-testid="run-prompt">{run.prompt ?? '—'}</pre></VStack>
            <VStack gap={1}><Text type="label">{t('ui.runs.output_label')}</Text>
              {output ? <pre className="run-output" data-testid="run-output">{output}</pre> : <Text type="supporting">{t('ui.runs.output_empty')}</Text>}</VStack>
          </VStack>
        </Card>
      )}

      {tab === 'trace' && (
        <Card padding={5} data-testid="run-trace">
          <VStack gap={2}>
            <Heading level={3}>{t('ui.run_detail.tab_trace')}</Heading>
            {steps.length === 0 ? <Text type="supporting">{t('ui.run_detail.trace_empty')}</Text> : (
              <ol className="task-timeline">
                {steps.map((s) => (
                  <li key={s.index} className={`task-timeline-item step-${s.kind}`} data-testid={`run-step-${s.index}`}>
                    <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                      <HStack gap={2} vAlign="center" wrap="wrap"><Badge label={String(s.index)} variant={STEP_VARIANT[s.kind] ?? 'neutral'} /><Text type="label">{s.title}</Text></HStack>
                      {s.at && <Text type="supporting">{fmtDate(s.at)}</Text>}
                    </HStack>
                    {s.kind === 'cost' && <Text type="supporting">{t('ui.runs.tokens_label', { input: num(Number(s.tokensIn ?? 0)), output: num(Number(s.tokensOut ?? 0)) })}</Text>}
                    {s.argsPreview && <VStack gap={0}><Text type="supporting">{t('ui.run_detail.args')}</Text><pre className="run-step-pre">{s.argsPreview}</pre></VStack>}
                    {s.resultPreview && <VStack gap={0}><Text type="supporting">{t('ui.run_detail.result')}</Text><pre className="run-step-pre">{s.resultPreview}</pre></VStack>}
                    {s.error && <VStack gap={0}><Text type="supporting">{t('ui.run_detail.error')}</Text><pre className="run-step-pre is-error">{s.error}</pre></VStack>}
                  </li>
                ))}
              </ol>
            )}
          </VStack>
        </Card>
      )}

      {tab === 'logs' && (
        <Card padding={5} data-testid="run-logs">
          <VStack gap={2}>
            <Heading level={3}>{t('ui.run_detail.tab_logs')}</Heading>
            {logs.length === 0 ? <Text type="supporting">{t('ui.run_detail.trace_empty')}</Text> : logs.map((l) => (
              <details key={l.index} className="task-event-item run-log-item">
                <summary><Text type="code">#{l.index} {l.type}</Text>{l.at ? <Text type="supporting"> · {fmtDate(l.at)}</Text> : null}{l.message ? <Text type="supporting"> · {l.message}</Text> : null}</summary>
                {l.detail && <pre className="run-step-pre">{l.detail}</pre>}
              </details>
            ))}
          </VStack>
        </Card>
      )}
    </VStack>
  );
}
