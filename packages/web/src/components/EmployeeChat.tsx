import { useEffect, useRef, useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Spinner } from '@astryxdesign/core/Spinner';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, StatusBadge, useAction, useFmtDate, useLoad } from '../ui';

export function EmployeeChat({ companyId, agentId }: { companyId: string; agentId: string }) {
  const { t } = useI18n();
  const fmtDate = useFmtDate();
  const thread = useLoad<any>(`companies/${companyId}/agents/${agentId}/chat`, [companyId, agentId]);
  const act = useAction();
  const [draft, setDraft] = useState('');
  const [polling, setPolling] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const messages: any[] = thread.data?.messages ?? [];
  const pending: Array<{ runId: string }> = thread.data?.pending ?? [];
  const canWrite = !!thread.data?.canWrite;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  useEffect(() => {
    if (!pending.length && !polling) return;
    const id = setInterval(() => {
      void api<any>('POST', `companies/${companyId}/agents/${agentId}/chat/refresh`, {})
        .then((r) => {
          thread.reload();
          if (!r?.pending?.length) setPolling(false);
        })
        .catch(() => undefined);
    }, 4000);
    return () => clearInterval(id);
  }, [pending.length, polling, companyId, agentId, thread]);

  const send = () => act.run(async () => {
    const body = draft.trim();
    if (!body) return;
    setDraft('');
    const r = await api<any>('POST', `companies/${companyId}/agents/${agentId}/chat/messages`, { body });
    if (r?.status === 'running') setPolling(true);
    thread.reload();
  });

  const refresh = () => act.run(async () => {
    await api('POST', `companies/${companyId}/agents/${agentId}/chat/refresh`, {});
    thread.reload();
  });

  if (thread.loading) return <Loading />;

  const ag = thread.data?.agent;

  return (
    <Card padding={5} data-testid="employee-chat">
      <VStack gap={3}>
        <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
          <VStack gap={0}>
            <HStack gap={2} vAlign="center">
              <Heading level={3}>{ag?.displayName ?? t('ui.chat.title')}</Heading>
              {ag?.roleKey && <Badge label={ag.roleKey} />}
              {ag?.status && <StatusBadge status={ag.status} />}
            </HStack>
            {ag?.activeSkill && (
              <Text type="supporting">
                {t('ui.chat.active_skill', { title: ag.activeSkill.title, version: ag.activeSkill.version })}
              </Text>
            )}
          </VStack>
          <Button label={t('ui.common.refresh')} size="sm" variant="secondary" isLoading={act.busy} onClick={() => void refresh()} />
        </HStack>

        <div className="chat-messages" data-testid="chat-messages">
          {messages.length === 0 && (
            <Text type="supporting">{t('ui.chat.empty')}</Text>
          )}
          {messages.map((m) => {
            const cls = m.senderKind === 'person' ? 'chat-bubble chat-bubble-person'
              : m.senderKind === 'agent' ? 'chat-bubble chat-bubble-agent'
              : 'chat-bubble chat-bubble-system';
            const usage = m.metadata?.usage;
            return (
              <div key={m.id} className={cls} data-testid={`chat-msg-${m.senderKind}`}>
                <VStack gap={1}>
                  <Text type="body">{m.body}</Text>
                  <HStack gap={2} wrap="wrap">
                    <Text type="supporting" color={m.senderKind === 'person' ? undefined : 'secondary'}>
                      {fmtDate(m.createdAt)}
                    </Text>
                    {usage && (usage.inputTokens > 0 || usage.outputTokens > 0) && (
                      <Text type="code" color="secondary">
                        {t('ui.chat.tokens', { in: usage.inputTokens ?? 0, out: usage.outputTokens ?? 0 })}
                      </Text>
                    )}
                  </HStack>
                </VStack>
              </div>
            );
          })}
          {(act.busy || pending.length > 0 || polling) && (
            <HStack gap={2} vAlign="center">
              <Spinner size="sm" aria-hidden />
              <Text type="supporting">{t('ui.chat.thinking')}</Text>
            </HStack>
          )}
          <div ref={bottomRef} />
        </div>

        <ErrorBanner error={act.error ?? thread.error} />

        {canWrite ? (
          <VStack gap={2}>
            <TextArea
              label={t('ui.chat.input_label')}
              value={draft}
              onChange={setDraft}
              rows={3}
              placeholder={t('ui.chat.input_placeholder')}
              data-testid="chat-input"
            />
            <HStack hAlign="end">
              <Button
                label={t('ui.chat.send')}
                variant="primary"
                isLoading={act.busy}
                isDisabled={!draft.trim()}
                onClick={() => void send()}
                data-testid="chat-send"
              />
            </HStack>
          </VStack>
        ) : (
          <Text type="supporting">{t('ui.chat.read_only')}</Text>
        )}
      </VStack>
    </Card>
  );
}
