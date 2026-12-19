import { useEffect, useMemo, useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, useAction, useApp, useFmtDate, useLoad, zoneLabel } from '../ui';
import { RunLink } from './EntityNav';

const PRESETS: Array<{ value: string; key: string }> = [
  { value: '300', key: 'ui.schedule.interval_5m' },
  { value: '900', key: 'ui.schedule.interval_15m' },
  { value: '3600', key: 'ui.schedule.interval_1h' },
  { value: '21600', key: 'ui.schedule.interval_6h' },
  { value: '86400', key: 'ui.schedule.interval_24h' },
];
const CUSTOM = 'custom';
const PORTAL = '__portal__';
const FALLBACK_ZONES = ['Europe/Moscow', 'Europe/Kaliningrad', 'Europe/Samara', 'Asia/Yekaterinburg', 'Asia/Novosibirsk', 'Asia/Krasnoyarsk', 'Asia/Irkutsk', 'Asia/Vladivostok', 'UTC'];
const HB_RESULTS = ['started', 'skipped_overlap', 'rejected_budget', 'failed', 'finished'];

interface Draft { enabled: boolean; interval: string; preset: string; timezone: string; prompt: string }

/** «Регулярный запуск» tab of the employee card: heartbeat schedule, time zone, prompt template, last/next run and manual trigger. */
export function AgentSchedule({ agentId, agentStatus, manage }: { agentId: string; agentStatus: string; manage: boolean }) {
  const { t, locale } = useI18n();
  const fmtDate = useFmtDate();
  const { me } = useApp();
  const hb = useLoad<any>(`agents/${agentId}/heartbeat`, [agentId]);
  const act = useAction();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastTrigger, setLastTrigger] = useState<any>(null);

  useEffect(() => {
    if (!hb.data) return;
    const interval = String(hb.data.heartbeatIntervalSeconds ?? 3600);
    setDraft({
      enabled: hb.data.heartbeatEnabled === true,
      interval,
      preset: PRESETS.some((p) => p.value === interval) ? interval : CUSTOM,
      timezone: hb.data.heartbeatTimezone ?? PORTAL,
      prompt: hb.data.heartbeatPrompt ?? '',
    });
  }, [hb.data]);

  const zones = useMemo(() => {
    let all = FALLBACK_ZONES;
    try { all = Intl.supportedValuesOf('timeZone'); } catch { /* older engines */ }
    const cur = hb.data?.heartbeatTimezone ? [hb.data.heartbeatTimezone] : [];
    return [...new Set([...cur, ...all])];
  }, [hb.data?.heartbeatTimezone]);

  if (hb.loading) return <Loading />;
  if (hb.error || !hb.data) return <ErrorBanner error={hb.error} />;
  if (!draft) return <Loading />;
  const d = hb.data;
  const editable = manage && agentStatus !== 'terminated';
  const intervalNum = Number(draft.interval);
  const intervalValid = Number.isSafeInteger(intervalNum) && intervalNum >= 15 && intervalNum <= 7 * 24 * 3600;
  const savedTz = d.heartbeatTimezone ?? PORTAL;
  const dirty = draft.enabled !== (d.heartbeatEnabled === true)
    || intervalNum !== Number(d.heartbeatIntervalSeconds ?? 3600)
    || draft.timezone !== savedTz
    || draft.prompt.trim() !== String(d.heartbeatPrompt ?? '').trim();

  const save = () => act.run(async () => {
    setNotice(null);
    await api('PATCH', `agents/${agentId}/heartbeat`, {
      heartbeatEnabled: draft.enabled,
      heartbeatIntervalSeconds: intervalNum,
      heartbeatTimezone: draft.timezone === PORTAL ? null : draft.timezone,
      heartbeatPrompt: draft.prompt.trim() || null,
    });
    setNotice(t('ui.schedule.saved'));
    hb.reload();
  });

  const runNow = () => act.run(async () => {
    setNotice(null);
    const r = await api('POST', `agents/${agentId}/heartbeat`, {});
    setLastTrigger(r);
    setNotice(t('ui.schedule.triggered'));
    hb.reload();
  });

  const resultLabel = (code: string | null | undefined) => (!code ? '—' : HB_RESULTS.includes(code) ? t('ui.agents.hb_result.' + code) : t('ui.agents.hb_result.unknown'));
  const tzShown = d.heartbeatTimezone ?? me.effectiveTimezone;

  return (
    <Grid columns={2} gap={4} className="g-2" data-testid="agent-schedule">
      <Card padding={5}>
        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
            <Heading level={3}>{t('ui.schedule.title')}</Heading>
            <HStack gap={1}>
              <Badge label={d.heartbeatEnabled ? t('ui.schedule.status_enabled') : t('ui.schedule.status_disabled')} variant={d.heartbeatEnabled ? 'success' : 'neutral'} />
              {typeof d.schedulerActive === 'boolean' && <Badge label={d.schedulerActive ? t('ui.schedule.scheduler_active') : t('ui.schedule.scheduler_paused')} variant={d.schedulerActive ? 'info' : 'warning'} />}
            </HStack>
          </HStack>
          <Text type="supporting">{t('ui.schedule.subtitle')}</Text>
          {notice && <Banner status="success" title={notice} />}
          <ErrorBanner error={act.error} />

          <Switch label={t('ui.schedule.enabled_label')} value={draft.enabled} isDisabled={!editable || act.busy} onChange={(v: boolean) => setDraft({ ...draft, enabled: v })} data-testid="schedule-enabled" />

          <Grid columns={2} gap={3} className="g-2">
            <Selector label={t('ui.schedule.interval_preset')} value={draft.preset} isDisabled={!editable}
              onChange={(v: string) => setDraft({ ...draft, preset: v, interval: v === CUSTOM ? draft.interval : v })}
              options={[...PRESETS.map((p) => ({ value: p.value, label: t(p.key) })), { value: CUSTOM, label: t('ui.schedule.interval_custom') }]} data-testid="schedule-preset" />
            <TextInput label={t('ui.schedule.interval_seconds')} value={draft.interval} isDisabled={!editable || draft.preset !== CUSTOM}
              onChange={(v: string) => setDraft({ ...draft, interval: v.replace(/[^\d]/g, '') })} htmlName="schedule-interval" data-testid="schedule-interval" />
          </Grid>

          <Selector label={t('ui.schedule.timezone')} value={draft.timezone} isDisabled={!editable} onChange={(v: string) => setDraft({ ...draft, timezone: v })}
            options={[{ value: PORTAL, label: t('ui.schedule.timezone_default') }, ...zones.map((z) => ({ value: z, label: `${z} · ${zoneLabel(z, locale)}` }))]} data-testid="schedule-timezone" />

          <TextArea label={t('ui.schedule.prompt')} value={draft.prompt} onChange={(v: string) => setDraft({ ...draft, prompt: v })} rows={5} placeholder={t('ui.schedule.prompt_ph')} isDisabled={!editable} data-testid="schedule-prompt" />

          {editable && (
            <HStack hAlign="end" gap={2} wrap="wrap">
              {agentStatus === 'active' && <Button label={t('ui.schedule.run_now')} variant="secondary" isLoading={act.busy} onClick={() => void runNow()} data-testid="schedule-run-now" />}
              <Button label={t('ui.schedule.save')} variant="primary" isLoading={act.busy} isDisabled={!dirty || !intervalValid} onClick={() => void save()} data-testid="schedule-save" />
            </HStack>
          )}
        </VStack>
      </Card>

      <Card padding={5}>
        <VStack gap={3}>
          <Heading level={3}>{t('ui.agent_detail.runs_title')}</Heading>
          <VStack gap={0}><Text type="supporting">{t('ui.schedule.last_run')}</Text><Text type="label" data-testid="schedule-last-run">{d.lastHeartbeatAt ? fmtDate(d.lastHeartbeatAt) : t('ui.schedule.never')}</Text></VStack>
          <VStack gap={0}><Text type="supporting">{t('ui.schedule.last_result')}</Text>
            <HStack gap={2} vAlign="center">{d.heartbeatLastResult ? <Badge label={resultLabel(d.heartbeatLastResult)} variant={d.heartbeatLastResult === 'failed' || d.heartbeatLastResult === 'rejected_budget' ? 'error' : d.heartbeatLastResult === 'skipped_overlap' ? 'warning' : 'success'} /> : <Text type="label">—</Text>}
              {d.heartbeatLastRunId && <RunLink runId={d.heartbeatLastRunId} />}</HStack></VStack>
          <VStack gap={0}><Text type="supporting">{t('ui.schedule.next_run')}</Text><Text type="label" data-testid="schedule-next-run">{d.heartbeatEnabled && d.nextHeartbeatAt ? fmtDate(d.nextHeartbeatAt) : t('ui.schedule.not_scheduled')}</Text></VStack>
          <VStack gap={0}><Text type="supporting">{t('ui.schedule.timezone')}</Text><Text type="label">{tzShown} · {zoneLabel(tzShown, locale)}</Text></VStack>
          {lastTrigger?.runId && <HStack gap={2} vAlign="center"><Text type="supporting">{t('ui.schedule.triggered')}</Text><RunLink runId={lastTrigger.runId} /></HStack>}
          <a className="entity-link" href={`#/audit?agentId=${encodeURIComponent(agentId)}`} onClick={(e) => { e.preventDefault(); location.hash = `/audit?agentId=${encodeURIComponent(agentId)}`; scrollTo(0, 0); }}>{t('ui.runs.all_agent_runs')}</a>
        </VStack>
      </Card>
    </Grid>
  );
}
