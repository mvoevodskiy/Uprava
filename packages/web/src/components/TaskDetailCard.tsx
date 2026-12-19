import { useMemo, useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { TextArea } from '@astryxdesign/core/TextArea';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, StatusBadge, canManage, useAction, useApp, useFmtDate, useLoad } from '../ui';
import { AgentLink, ArtifactLink, Breadcrumbs, CompanyLink, RunLink } from './EntityNav';

type T = (k: string, v?: Record<string, unknown>) => string;

function eventLabel(type: string, t: T): string {
  const k = 'ui.task_detail.event.' + type;
  const v = t(k);
  return v === k ? type : v;
}

function actorLabel(kind: string | null | undefined, t: T): string {
  if (!kind) return t('ui.common.system');
  const k = 'ui.audit.actor_kind.' + (kind === 'person' || kind === 'human' ? 'owner' : kind);
  const v = t(k);
  return v === k ? kind : v;
}

interface TimelineItem {
  key: string;
  at: string;
  kind: 'event' | 'audit';
  title: string;
  actor: string;
  fromStage?: string | null;
  toStage?: string | null;
  fromAgent?: string | null;
  toAgent?: string | null;
  note?: string | null;
  runId?: string | null;
  decision?: string | null;
}

/** Task card: metadata, artifacts, linked runs and a chronological action history with comments. */
export function TaskDetailCard({ companyId, taskId }: { companyId: string; taskId: string }) {
  const { t } = useI18n();
  const fmtDate = useFmtDate();
  const { me, nav, navPath } = useApp();
  const manage = canManage(me);
  const company = useLoad<any>(`companies/${companyId}`, [companyId]);
  const detail = useLoad<{ task: any; events: any[]; runs: any[]; auditEvents: any[] }>(`companies/${companyId}/tasks/${taskId}`, [companyId, taskId]);
  const agents = useLoad<{ items: any[] }>(`agents?companyId=${companyId}`, [companyId]);
  const [comment, setComment] = useState('');
  const act = useAction();

  const agentName = (id: string | null | undefined) => (id ? agents.data?.items.find((a) => a.id === id)?.display_name ?? id.slice(0, 8) : null);

  const timeline = useMemo<TimelineItem[]>(() => {
    const items: TimelineItem[] = [];
    for (const ev of detail.data?.events ?? []) {
      items.push({
        key: 'ev-' + ev.id, at: ev.createdAt, kind: 'event', title: eventLabel(ev.eventType, t), actor: actorLabel(ev.actorKind, t),
        fromStage: ev.fromStage, toStage: ev.toStage, fromAgent: ev.fromAgentName ?? null, toAgent: ev.toAgentName ?? null, note: ev.note, runId: ev.runId ?? null,
      });
    }
    const runIdsInEvents = new Set((detail.data?.events ?? []).map((e: any) => e.runId).filter(Boolean));
    for (const r of detail.data?.auditEvents ?? []) {
      // The comment audit record duplicates the comment event; skip it.
      if (r.action === 'company_task.comment') continue;
      const rid = typeof r.payload?.runId === 'string' ? r.payload.runId : null;
      items.push({ key: 'au-' + r.id, at: r.occurredAt, kind: 'audit', title: r.action, actor: actorLabel(r.actorKind, t), runId: rid, decision: r.decision ?? null,
        note: typeof r.payload?.note === 'string' ? r.payload.note : null });
    }
    for (const r of detail.data?.runs ?? []) {
      if (runIdsInEvents.has(r.runId)) continue;
      items.push({ key: 'run-' + r.runId, at: r.startedAt, kind: 'event', title: eventLabel('run', t), actor: r.agentName ?? actorLabel('agent', t), runId: r.runId });
    }
    return items.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  }, [detail.data, t]);

  const sendComment = () => act.run(async () => {
    await api('POST', `companies/${companyId}/tasks/${taskId}/comments`, { note: comment.trim() });
    setComment('');
    detail.reload();
  });

  if (detail.loading) return <Loading />;
  if (detail.error || !detail.data?.task) return <ErrorBanner error={detail.error} />;
  const task = detail.data.task;
  const runs: any[] = detail.data.runs ?? [];

  return (
    <VStack gap={4} data-testid="task-detail-card">
      <Breadcrumbs items={[
        { label: t('ui.nav.companies'), onClick: () => nav('companies') },
        { label: company.data?.name ?? companyId.slice(0, 8), onClick: () => navPath('companies', companyId, 'pipeline') },
        { label: task.title },
      ]} />

      <Card padding={5}>
        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
            <VStack gap={1}>
              <Text type="supporting" data-i18n-key="ui.task_detail.title">{t('ui.task_detail.title')}</Text>
              <Heading level={1}>{task.title}</Heading>
              <Text type="code" color="secondary">{task.id}</Text>
            </VStack>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <StatusBadge status={task.stage} />
              <StatusBadge status={task.status} />
              <Badge label={t('ui.pipeline.handoffs_count', { n: task.handoffCount, max: task.maxHandoffs })} />
              <Button label={t('ui.task_detail.back')} size="sm" variant="secondary" onClick={() => navPath('companies', companyId, 'pipeline')} />
            </HStack>
          </HStack>
          <Grid columns={4} gap={3} className="g-2">
            <VStack gap={0}><Text type="supporting">{t('ui.task_detail.company')}</Text><CompanyLink id={companyId} name={company.data?.name} /></VStack>
            <VStack gap={0}><Text type="supporting">{t('ui.task_detail.assignee')}</Text>
              {task.assignedAgentId ? <AgentLink companyId={companyId} agentId={task.assignedAgentId} name={task.assignedAgentName ?? agentName(task.assignedAgentId) ?? undefined} /> : <Text type="label">{t('ui.task_detail.unassigned')}</Text>}</VStack>
            <VStack gap={0}><Text type="supporting">{t('ui.task_detail.created')}</Text><Text type="label">{fmtDate(task.createdAt)}</Text></VStack>
            <VStack gap={0}><Text type="supporting">{t('ui.task_detail.updated')}</Text><Text type="label">{fmtDate(task.updatedAt)}</Text></VStack>
          </Grid>
          {task.description && <VStack gap={1}><Text type="label">{t('ui.task_detail.description')}</Text><Text type="body" className="pre-wrap">{task.description}</Text></VStack>}
          {task.acceptanceCriteria && <VStack gap={1}><Text type="label">{t('ui.task_detail.acceptance')}</Text><Text type="body" className="pre-wrap">{task.acceptanceCriteria}</Text></VStack>}
          {task.reviewNotes && <VStack gap={1}><Text type="label">{t('ui.task_detail.review_notes')}</Text><Text type="body" className="pre-wrap">{task.reviewNotes}</Text></VStack>}
          <VStack gap={1}>
            <Text type="label">{t('ui.task_detail.artifacts')}</Text>
            {(task.artifactPaths ?? []).length === 0 ? <Text type="supporting">{t('ui.task_detail.artifacts_empty')}</Text>
              : <HStack gap={2} wrap="wrap">{task.artifactPaths.map((p: string) => <ArtifactLink key={p} companyId={companyId} path={p} />)}</HStack>}
          </VStack>
        </VStack>
      </Card>

      <Grid columns={2} gap={4} className="g-2">
        <Card padding={5} data-testid="task-history">
          <VStack gap={2}>
            <Heading level={3}>{t('ui.task_detail.history_title')}</Heading>
            {timeline.length === 0 ? <Text type="supporting">{t('ui.task_detail.history_empty')}</Text> : (
              <ol className="task-timeline">
                {timeline.map((it) => (
                  <li key={it.key} className={`task-timeline-item kind-${it.kind}`} data-testid={`task-history-${it.key}`}>
                    <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                      <HStack gap={2} vAlign="center" wrap="wrap">
                        {it.kind === 'audit' ? <Text type="code">{it.title}</Text> : <Text type="label">{it.title}</Text>}
                        {it.fromStage && it.toStage && it.fromStage !== it.toStage && (
                          <HStack gap={1} vAlign="center"><StatusBadge status={it.fromStage} /><Text type="supporting">→</Text><StatusBadge status={it.toStage} /></HStack>
                        )}
                        {it.decision && <Badge label={t('ui.audit.decision.' + it.decision) === 'ui.audit.decision.' + it.decision ? it.decision : t('ui.audit.decision.' + it.decision)} />}
                      </HStack>
                      <Text type="supporting">{fmtDate(it.at)}</Text>
                    </HStack>
                    <HStack gap={2} vAlign="center" wrap="wrap">
                      <Text type="supporting">{it.actor}</Text>
                      {(it.fromAgent || it.toAgent) && it.fromAgent !== it.toAgent && <Text type="supporting">{it.fromAgent ?? '—'} → {it.toAgent ?? '—'}</Text>}
                      {it.runId && <RunLink runId={it.runId} />}
                    </HStack>
                    {it.note && <Text type="body" className="pre-wrap">{it.note}</Text>}
                  </li>
                ))}
              </ol>
            )}
            {manage && (
              <VStack gap={2} className="task-comment-form">
                <TextArea label={t('ui.task_detail.add_comment')} value={comment} onChange={setComment} rows={3} placeholder={t('ui.task_detail.comment_placeholder')} data-testid="task-comment-input" />
                <ErrorBanner error={act.error} />
                <HStack hAlign="end"><Button label={t('ui.task_detail.comment_send')} variant="primary" isLoading={act.busy} isDisabled={!comment.trim()} onClick={() => void sendComment()} data-testid="task-comment-send" /></HStack>
              </VStack>
            )}
          </VStack>
        </Card>

        <Card padding={5} data-testid="task-linked-runs">
          <VStack gap={2}>
            <HStack hAlign="between" vAlign="center" wrap="wrap">
              <Heading level={3}>{t('ui.task_detail.linked_runs')}</Heading>
              <a className="entity-link" href={`#/audit?taskId=${encodeURIComponent(taskId)}`} onClick={(e) => { e.preventDefault(); location.hash = `/audit?taskId=${encodeURIComponent(taskId)}`; }}>{t('ui.runs.title')}</a>
            </HStack>
            {runs.length === 0 ? <Text type="supporting">{t('ui.task_detail.linked_runs_empty')}</Text> : runs.map((r) => (
              <HStack key={r.runId} hAlign="between" vAlign="center" wrap="wrap" className="task-event-item">
                <VStack gap={0}>
                  <RunLink runId={r.runId} />
                  <Text type="supporting">{r.agentName ?? '—'} · {fmtDate(r.startedAt)}{r.trigger ? ` · ${r.trigger}` : ''}</Text>
                  {r.usage && <Text type="supporting">{t('ui.runs.tokens_label', { input: Number(r.usage.inputTokens ?? 0).toLocaleString('ru-RU'), output: Number(r.usage.outputTokens ?? 0).toLocaleString('ru-RU') })}</Text>}
                </VStack>
                <StatusBadge status={r.status} />
              </HStack>
            ))}
          </VStack>
        </Card>
      </Grid>
    </VStack>
  );
}
