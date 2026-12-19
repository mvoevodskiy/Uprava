import { useEffect, useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, StatusBadge, canManage, useAction, useApp, useFmtDate, useLoad } from '../ui';

export function ArtifactViewer({ companyId, agents, initialPath }: { companyId: string; agents: any[]; initialPath?: string }) {
  const { t } = useI18n();
  const fmtDate = useFmtDate();
  const { me } = useApp();
  const manage = canManage(me);
  const tree = useLoad<any>(`companies/${companyId}/artifacts`, [companyId]);
  const [selected, setSelected] = useState<string>(initialPath ?? '');
  const content = useLoad<any>(selected ? `companies/${companyId}/artifacts/content?path=${encodeURIComponent(selected)}` : null, [companyId, selected]);

  const act = useAction();
  const [verdict, setVerdict] = useState<'comment' | 'approved' | 'revision_requested'>('comment');
  const [comment, setComment] = useState('');
  const [assignedAgentId, setAssignedAgentId] = useState('');
  const [wake, setWake] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const items: any[] = tree.data?.items ?? [];

  useEffect(() => {
    if (initialPath) { setSelected(initialPath); return; }
    if (!selected && items.length > 0) setSelected(items[0].path);
  }, [initialPath, items.length]);

  useEffect(() => {
    setAssignedAgentId('');
    setComment('');
    setNotice(null);
  }, [selected]);

  const submitReview = () => act.run(async () => {
    if (!selected) return;
    setNotice(null);
    const res = await api<any>('POST', `companies/${companyId}/artifacts/review`, {
      path: selected,
      verdict,
      comment: comment.trim(),
      ...(verdict === 'revision_requested' && assignedAgentId ? { assignedAgentId } : {}),
      ...(verdict === 'revision_requested' ? { wake } : {}),
    });
    setComment('');
    if (res?.task) setNotice(t('ui.artifacts.revision_created', { title: res.task.title }));
    else setNotice(t('ui.artifacts.review_saved'));
    tree.reload();
    content.reload();
  });

  if (tree.loading) return <Loading />;

  const activeAgents = agents.filter((a) => a.status === 'active');

  return (
    <VStack gap={3} data-testid="artifact-viewer">
      <ErrorBanner error={tree.error} />
      {tree.data && !tree.data.available && (
        <Banner status="warning" title={t('ui.artifacts.unavailable')} description={tree.data.reason ?? undefined} />
      )}
      <div className="artifact-grid">
        <Card padding={4}>
          <VStack gap={2}>
            <HStack hAlign="between" vAlign="center">
              <Heading level={3}>{t('ui.artifacts.files')}</Heading>
              <Button label={t('ui.common.refresh')} size="sm" variant="ghost" onClick={tree.reload} />
            </HStack>
            {items.length === 0 ? (
              <Text type="supporting">{t('ui.artifacts.empty')}</Text>
            ) : (
              <div className="artifact-list" data-testid="artifact-list">
                {items.map((it) => (
                  <button
                    key={it.path}
                    className={`artifact-item ${selected === it.path ? 'is-sel' : ''}`}
                    onClick={() => { setSelected(it.path); setNotice(null); }}
                    data-testid={`artifact-item-${it.path}`}
                  >
                    <Text type="code">{it.path}</Text>
                    <HStack gap={1} vAlign="center" wrap="wrap">
                      <Text type="supporting">{Math.max(1, Math.round(Number(it.size ?? 0) / 1024))} KB</Text>
                      {it.latestReview && <StatusBadge status={it.latestReview.verdict} />}
                      {it.reviewCount > 0 && <Badge label={String(it.reviewCount)} />}
                    </HStack>
                  </button>
                ))}
              </div>
            )}
          </VStack>
        </Card>

        <Card padding={5}>
          {!selected ? (
            <Text type="supporting">{t('ui.artifacts.select_hint')}</Text>
          ) : content.loading ? (
            <Loading />
          ) : (
            <VStack gap={4}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <VStack gap={0}>
                  <Heading level={3}>{selected}</Heading>
                  {content.data?.mtime && <Text type="supporting">{fmtDate(content.data.mtime)}</Text>}
                </VStack>
                {content.data?.latestReview && <StatusBadge status={content.data.latestReview.verdict} />}
              </HStack>
              <ErrorBanner error={content.error} />
              {content.data?.content != null && (
                <pre className="artifact-preview" data-testid="artifact-content">{content.data.content}</pre>
              )}

              {manage && (
                <VStack gap={3}>
                  <Heading level={4}>{t('ui.artifacts.review_form')}</Heading>
                  <Selector
                    label={t('ui.artifacts.verdict')}
                    value={verdict}
                    onChange={(v: string) => setVerdict(v as any)}
                    options={[
                      { value: 'comment', label: t('ui.artifacts.verdict_comment') },
                      { value: 'approved', label: t('ui.artifacts.verdict_approved') },
                      { value: 'revision_requested', label: t('ui.artifacts.verdict_revision_requested') },
                    ]}
                    data-testid="artifact-verdict"
                  />
                  {verdict === 'revision_requested' && (
                    <VStack gap={2}>
                      <Selector
                        label={t('ui.artifacts.assignee')}
                        value={assignedAgentId}
                        onChange={(v: string) => setAssignedAgentId(v)}
                        options={[
                          { value: '', label: t('ui.artifacts.assignee_auto') },
                          ...activeAgents.map((a) => ({ value: a.id, label: `${a.display_name} (${a.role_key})` })),
                        ]}
                      />
                      <Switch label={t('ui.artifacts.wake_agent')} value={wake} onChange={setWake} />
                    </VStack>
                  )}
                  <TextArea
                    label={t('ui.artifacts.comment')}
                    value={comment}
                    onChange={setComment}
                    rows={3}
                    placeholder={t('ui.artifacts.comment_hint')}
                    data-testid="artifact-comment"
                  />
                  {notice && <Banner status="success" title={notice} />}
                  <ErrorBanner error={act.error} />
                  <HStack hAlign="end">
                    <Button
                      label={t('ui.artifacts.submit_review')}
                      variant="primary"
                      isLoading={act.busy}
                      isDisabled={verdict !== 'approved' && !comment.trim()}
                      onClick={() => void submitReview()}
                      data-testid="artifact-submit-review"
                    />
                  </HStack>
                </VStack>
              )}

              <VStack gap={2}>
                <Heading level={4}>{t('ui.artifacts.history')}</Heading>
                {(content.data?.reviews ?? []).length === 0 ? (
                  <Text type="supporting">{t('ui.artifacts.no_reviews')}</Text>
                ) : (
                  (content.data?.reviews ?? []).map((r: any) => (
                    <div key={r.id} className="task-event-item">
                      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                        <HStack gap={2} vAlign="center">
                          <StatusBadge status={r.verdict} />
                          <Text type="label">{r.reviewerName ?? t('ui.common.system')}</Text>
                        </HStack>
                        <Text type="supporting">{fmtDate(r.createdAt)}</Text>
                      </HStack>
                      <Text type="body">{r.comment}</Text>
                    </div>
                  ))
                )}
              </VStack>
            </VStack>
          )}
        </Card>
      </div>
    </VStack>
  );
}
