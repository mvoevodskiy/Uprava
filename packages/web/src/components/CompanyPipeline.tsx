import { useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, StatusBadge, canManage, useAction, useApp, useFmtDate, useLoad } from '../ui';
import { AgentLink, ArtifactLink, TaskLink } from './EntityNav';

const STAGES = ['design', 'development', 'internal_qa', 'director_review', 'ready_for_acceptance', 'done'] as const;
const STATUSES = ['open', 'in_progress', 'in_review', 'changes_requested', 'approved', 'blocked'] as const;

export function CompanyPipeline({ companyId, agents }: { companyId: string; agents: any[] }) {
  const { t } = useI18n();
  const fmtDate = useFmtDate();
  const { me } = useApp();
  const manage = canManage(me);
  const tasks = useLoad<{ items: any[] }>(`companies/${companyId}/tasks`, [companyId]);
  const [stageFilter, setStageFilter] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const detail = useLoad<any>(selectedId ? `companies/${companyId}/tasks/${selectedId}` : null, [companyId, selectedId]);

  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', stage: 'design', assignedAgentId: '', acceptanceCriteria: '', wake: true });
  const [handoff, setHandoff] = useState({ toAgentId: '', stage: 'development', note: '' });
  const act = useAction();

  const items: any[] = tasks.data?.items ?? [];
  const filtered = stageFilter === 'all' ? items : items.filter((x) => x.stage === stageFilter);
  const activeAgents = agents.filter((a) => a.status === 'active');

  const createTask = () => act.run(async () => {
    await api('POST', `companies/${companyId}/tasks`, {
      title: form.title.trim(),
      description: form.description.trim(),
      stage: form.stage,
      ...(form.assignedAgentId ? { assignedAgentId: form.assignedAgentId } : {}),
      acceptanceCriteria: form.acceptanceCriteria.trim(),
      wake: form.wake,
    });
    setShowCreate(false);
    setForm({ title: '', description: '', stage: 'design', assignedAgentId: '', acceptanceCriteria: '', wake: true });
    tasks.reload();
  });

  const patchTask = (taskId: string, patch: Record<string, unknown>) => act.run(async () => {
    await api('PATCH', `companies/${companyId}/tasks/${taskId}`, patch);
    tasks.reload();
    detail.reload();
  });

  const doHandoff = (taskId: string) => act.run(async () => {
    if (!handoff.toAgentId) return;
    await api('POST', `companies/${companyId}/tasks/${taskId}/handoff`, {
      toAgentId: handoff.toAgentId,
      stage: handoff.stage,
      note: handoff.note.trim(),
    });
    setHandoff({ toAgentId: '', stage: 'development', note: '' });
    tasks.reload();
    detail.reload();
  });

  if (tasks.loading) return <Loading />;

  return (
    <VStack gap={4} data-testid="company-pipeline">
      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
        <div className="stage-bar">
          <Button
            label={`${t('ui.common.all')} (${items.length})`}
            size="sm"
            variant={stageFilter === 'all' ? 'primary' : 'secondary'}
            onClick={() => setStageFilter('all')}
          />
          {STAGES.map((st) => {
            const cnt = items.filter((x) => x.stage === st).length;
            return (
              <Button
                key={st}
                label={`${t(`ui.pipeline.stage_${st}`)} (${cnt})`}
                size="sm"
                variant={stageFilter === st ? 'primary' : 'secondary'}
                onClick={() => setStageFilter(st)}
              />
            );
          })}
        </div>
        <HStack gap={2}>
          <Button label={t('ui.common.refresh')} size="sm" variant="ghost" onClick={tasks.reload} />
          {manage && (
            <Button label={t('ui.pipeline.new_task')} size="sm" variant="primary" onClick={() => setShowCreate(!showCreate)} data-testid="new-task-btn" />
          )}
        </HStack>
      </HStack>

      {showCreate && manage && (
        <Card padding={5}>
          <VStack gap={3}>
            <Heading level={3}>{t('ui.pipeline.new_task')}</Heading>
            <Grid columns={2} gap={3} className="g-2">
              <TextInput label={t('ui.pipeline.task_title')} value={form.title} onChange={(v) => setForm({ ...form, title: v })} isRequired />
              <Selector
                label={t('ui.pipeline.stage')}
                value={form.stage}
                onChange={(v: string) => setForm({ ...form, stage: v })}
                options={STAGES.map((st) => ({ value: st, label: t(`ui.pipeline.stage_${st}`) }))}
              />
            </Grid>
            <TextArea label={t('ui.pipeline.description')} value={form.description} onChange={(v) => setForm({ ...form, description: v })} rows={3} />
            <Grid columns={2} gap={3} className="g-2">
              <Selector
                label={t('ui.pipeline.assignee')}
                value={form.assignedAgentId}
                onChange={(v: string) => setForm({ ...form, assignedAgentId: v })}
                options={[{ value: '', label: t('ui.pipeline.unassigned') }, ...activeAgents.map((a) => ({ value: a.id, label: `${a.display_name} (${a.role_key})` }))]}
              />
              <TextInput label={t('ui.pipeline.acceptance')} value={form.acceptanceCriteria} onChange={(v) => setForm({ ...form, acceptanceCriteria: v })} />
            </Grid>
            <Switch label={t('ui.artifacts.wake_agent')} value={form.wake} onChange={(v: boolean) => setForm({ ...form, wake: v })} />
            <ErrorBanner error={act.error} />
            <HStack gap={2} hAlign="end">
              <Button label={t('ui.common.cancel')} variant="secondary" onClick={() => setShowCreate(false)} />
              <Button label={t('ui.common.create')} variant="primary" isLoading={act.busy} isDisabled={!form.title.trim()} onClick={() => void createTask()} />
            </HStack>
          </VStack>
        </Card>
      )}

      <ErrorBanner error={tasks.error} />

      <Grid columns={selectedId ? 2 : 1} gap={4} className="g-2">
        <VStack gap={3}>
          {filtered.length === 0 ? (
            <Card padding={5}><Text type="supporting">{t('ui.pipeline.empty')}</Text></Card>
          ) : (
            filtered.map((task) => (
              <Card key={task.id} padding={4}>
                <VStack gap={2}>
                  <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                    <button className="row-btn" onClick={() => setSelectedId(task.id)} style={{ flex: 1, textAlign: 'left' }}>
                      <Text type="label">{task.title}</Text>
                    </button>
                    <HStack gap={1} vAlign="center">
                      <TaskLink companyId={companyId} taskId={task.id}>{t('ui.task_detail.open_card')}</TaskLink>
                      <StatusBadge status={task.stage} />
                      <StatusBadge status={task.status} />
                      <Badge label={`${task.handoffCount}/${task.maxHandoffs}`} />
                    </HStack>
                  </HStack>
                  <HStack gap={3} wrap="wrap" vAlign="center">
                    <Text type="supporting">
                      {t('ui.pipeline.assignee')}:{' '}
                      {task.assignedAgentId ? (
                        <AgentLink companyId={companyId} agentId={task.assignedAgentId} name={task.assignedAgentName ?? task.assignedAgentRole} />
                      ) : t('ui.pipeline.unassigned')}
                    </Text>
                    <Text type="supporting">{fmtDate(task.updatedAt)}</Text>
                  </HStack>
                  {task.artifactPaths?.length > 0 && (
                    <HStack gap={2} wrap="wrap">
                      {task.artifactPaths.map((p: string) => <ArtifactLink key={p} companyId={companyId} path={p} />)}
                    </HStack>
                  )}
                </VStack>
              </Card>
            ))
          )}
        </VStack>

        {selectedId && (
          <Card padding={5} data-testid="task-detail-panel">
            {detail.loading ? <Loading /> : detail.data?.task ? (
              <VStack gap={3}>
                <HStack hAlign="between" vAlign="center">
                  <Heading level={3}>{detail.data.task.title}</Heading>
                  <HStack gap={2} vAlign="center">
                    <TaskLink companyId={companyId} taskId={detail.data.task.id}>{t('ui.task_detail.open_card')}</TaskLink>
                  <Button label={t('ui.common.close')} size="sm" variant="ghost" onClick={() => setSelectedId(null)} />
                  </HStack>
                </HStack>
                <HStack gap={2} wrap="wrap">
                  <StatusBadge status={detail.data.task.stage} />
                  <StatusBadge status={detail.data.task.status} />
                  <Badge label={t('ui.pipeline.handoffs_count', { n: detail.data.task.handoffCount, max: detail.data.task.maxHandoffs })} />
                </HStack>
                {detail.data.task.description && <Text type="body">{detail.data.task.description}</Text>}
                {detail.data.task.acceptanceCriteria && (
                  <VStack gap={0}>
                    <Text type="label">{t('ui.pipeline.acceptance')}</Text>
                    <Text type="supporting">{detail.data.task.acceptanceCriteria}</Text>
                  </VStack>
                )}
                {detail.data.task.reviewNotes && (
                  <VStack gap={0}>
                    <Text type="label">{t('ui.pipeline.review_notes')}</Text>
                    <Text type="supporting">{detail.data.task.reviewNotes}</Text>
                  </VStack>
                )}
                {detail.data.task.artifactPaths?.length > 0 && (
                  <VStack gap={1}>
                    <Text type="label">{t('ui.company_detail.tab_artifacts')}</Text>
                    <HStack gap={2} wrap="wrap">
                      {detail.data.task.artifactPaths.map((p: string) => <ArtifactLink key={p} companyId={companyId} path={p} />)}
                    </HStack>
                  </VStack>
                )}

                {manage && (
                  <VStack gap={3}>
                    <Grid columns={2} gap={2} className="g-2">
                      <Selector
                        label={t('ui.pipeline.stage')}
                        value={detail.data.task.stage}
                        onChange={(v: string) => void patchTask(detail.data.task.id, { stage: v })}
                        options={STAGES.map((st) => ({ value: st, label: t(`ui.pipeline.stage_${st}`) }))}
                      />
                      <Selector
                        label={t('ui.pipeline.status')}
                        value={detail.data.task.status}
                        onChange={(v: string) => void patchTask(detail.data.task.id, { status: v })}
                        options={STATUSES.map((st) => ({ value: st, label: t(`ui.status.${st}`) }))}
                      />
                    </Grid>
                    <VStack gap={2}>
                      <Heading level={4}>{t('ui.pipeline.handoff_title')}</Heading>
                      <Grid columns={2} gap={2} className="g-2">
                        <Selector
                          label={t('ui.pipeline.handoff_to')}
                          value={handoff.toAgentId}
                          onChange={(v: string) => setHandoff({ ...handoff, toAgentId: v })}
                          options={[{ value: '', label: t('ui.pipeline.select_agent') }, ...activeAgents.map((a) => ({ value: a.id, label: `${a.display_name} (${a.role_key})` }))]}
                        />
                        <Selector
                          label={t('ui.pipeline.stage')}
                          value={handoff.stage}
                          onChange={(v: string) => setHandoff({ ...handoff, stage: v })}
                          options={STAGES.map((st) => ({ value: st, label: t(`ui.pipeline.stage_${st}`) }))}
                        />
                      </Grid>
                      <TextInput label={t('ui.pipeline.handoff_note')} value={handoff.note} onChange={(v) => setHandoff({ ...handoff, note: v })} />
                      <HStack hAlign="end">
                        <Button
                          label={t('ui.pipeline.handoff_btn')}
                          size="sm"
                          variant="primary"
                          isLoading={act.busy}
                          isDisabled={!handoff.toAgentId}
                          onClick={() => void doHandoff(detail.data.task.id)}
                        />
                      </HStack>
                    </VStack>
                  </VStack>
                )}

                <ErrorBanner error={act.error ?? detail.error} />

                <VStack gap={1}>
                  <Heading level={4}>{t('ui.pipeline.events')}</Heading>
                  {(detail.data.events ?? []).map((ev: any) => (
                    <div key={ev.id} className="task-event-item">
                      <HStack hAlign="between" vAlign="center" wrap="wrap">
                        <Text type="label">{ev.eventType} {ev.fromStage && ev.toStage ? `(${ev.fromStage} → ${ev.toStage})` : ''}</Text>
                        <Text type="supporting">{fmtDate(ev.createdAt)}</Text>
                      </HStack>
                      {(ev.fromAgentName || ev.toAgentName) && (
                        <Text type="supporting">{ev.fromAgentName ?? '—'} → {ev.toAgentName ?? '—'}</Text>
                      )}
                      {ev.note && <Text type="body">{ev.note}</Text>}
                    </div>
                  ))}
                </VStack>
              </VStack>
            ) : <ErrorBanner error={detail.error} />}
          </Card>
        )}
      </Grid>
    </VStack>
  );
}
