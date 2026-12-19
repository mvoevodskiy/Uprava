import { useEffect, useState } from 'react';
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
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, StatusBadge, canManage, useAction, useApp, useFmtDate, useLoad } from '../ui';
import { Breadcrumbs, RunLink, TaskLink } from '../components/EntityNav';
import { EmployeeChat } from '../components/EmployeeChat';
import { AgentSchedule } from '../components/AgentSchedule';

export function AgentDetail({ companyId, agentId }: { companyId: string; agentId: string }) {
  const { t } = useI18n();
  const fmtDate = useFmtDate();
  const { me, nav, navPath } = useApp();
  const manage = canManage(me);

  const [tab, setTab] = useState<string>('profile');
  const company = useLoad<any>(`companies/${companyId}`, [companyId]);
  const agent = useLoad<any>(`agents/${agentId}`, [agentId]);
  const skill = useLoad<any>(`agents/${agentId}/skill`, [agentId]);
  const bindings = useLoad<{ items: any[] }>(`agents/${agentId}/providers`, [agentId]);
  const allProviders = useLoad<{ items: any[] }>('providers');
  const tasks = useLoad<{ items: any[] }>(`companies/${companyId}/tasks?assignedAgentId=${agentId}`, [companyId, agentId]);
  const runs = useLoad<{ items: any[] }>('runs');

  const [profile, setProfile] = useState({ displayName: '', roleKey: '', description: '', monthlyLimitRub: '' });
  const [skillDraft, setSkillDraft] = useState('');
  const [skillChangelog, setSkillChangelog] = useState('');
  const [newProviderId, setNewProviderId] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const act = useAction();

  useEffect(() => {
    if (!agent.data) return;
    setProfile({
      displayName: agent.data.display_name ?? '',
      roleKey: agent.data.role_key ?? '',
      description: agent.data.description ?? '',
      monthlyLimitRub: agent.data.monthly_limit_minor != null ? String(Math.round(Number(agent.data.monthly_limit_minor) / 100)) : '',
    });
  }, [agent.data]);

  useEffect(() => {
    if (skill.data?.skill?.content != null) setSkillDraft(skill.data.skill.content);
  }, [skill.data?.skill?.versionId]);

  const saveProfile = () => act.run(async () => {
    setNotice(null);
    const rub = profile.monthlyLimitRub.trim() === '' ? null : Number(profile.monthlyLimitRub.replace(/[\s,]/g, ''));
    await api('PATCH', `agents/${agentId}`, {
      displayName: profile.displayName.trim(),
      roleKey: profile.roleKey.trim().toLowerCase(),
      description: profile.description.trim() || null,
      monthlyLimitMinor: rub === null || Number.isNaN(rub) ? null : Math.round(rub * 100),
    });
    setNotice(t('ui.agent_detail.saved'));
    agent.reload();
  });

  const pauseOrResume = (op: 'pause' | 'resume') => act.run(async () => {
    setNotice(null);
    await api('POST', `agents/${agentId}/${op}`, {});
    agent.reload();
  });

  const killAgent = () => act.run(async () => {
    setNotice(null);
    await api('POST', `agents/${agentId}/kill`, { mode: 'terminate' });
    agent.reload();
  });

  const bindProvider = () => act.run(async () => {
    if (!newProviderId) return;
    await api('POST', `agents/${agentId}/providers`, { providerId: newProviderId, priority: 100 });
    setNewProviderId('');
    bindings.reload();
  });

  const unbindProvider = (pid: string) => act.run(async () => {
    await api('DELETE', `agents/${agentId}/providers/${pid}`);
    bindings.reload();
  });

  const saveAndDeploySkill = () => act.run(async () => {
    if (!agent.data || !skillDraft.trim()) return;
    setNotice(null);
    let versionId: string;
    const curDocId = skill.data?.skill?.documentId;
    if (curDocId) {
      const created = await api<any>('POST', `skills/${curDocId}/versions`, { content: skillDraft.trim(), changelog: skillChangelog.trim() || undefined });
      versionId = created.version.id;
    } else {
      const created = await api<any>('POST', 'skills', {
        companyId,
        role: agent.data.role_key,
        title: `${agent.data.display_name} — навык`,
        content: skillDraft.trim(),
      });
      versionId = created.version.id;
    }
    await api('POST', `skills/versions/${versionId}/approve`, {});
    await api('POST', `agents/${agentId}/skill`, { versionId });
    setSkillChangelog('');
    setNotice(t('ui.agent_detail.skill_deployed'));
    skill.reload();
  });

  if (agent.loading) return <Loading />;
  if (agent.error || !agent.data) return <ErrorBanner error={agent.error} />;

  const ag = agent.data;
  const agentRuns = (runs.data?.items ?? []).filter((r: any) => r.agentId === agentId).slice(0, 30);
  const availProviders = (allProviders.data?.items ?? []).filter((p: any) => p.enabled !== false && (!p.company_id || p.company_id === companyId));

  return (
    <VStack gap={4} data-testid="agent-detail">
      <Breadcrumbs items={[
        { label: t('ui.nav.companies'), onClick: () => nav('companies') },
        { label: company.data?.name ?? companyId.slice(0, 8), onClick: () => navPath('companies', companyId) },
        { label: ag.display_name },
      ]} />

      <Card padding={5}>
        <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
          <VStack gap={1}>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Heading level={1}>{ag.display_name}</Heading>
              <Badge label={ag.role_key} />
              <StatusBadge status={ag.status} />
            </HStack>
            {ag.description && <Text type="supporting">{ag.description}</Text>}
          </VStack>
          {manage && (
            <HStack gap={2} wrap="wrap">
              {ag.status === 'active' && (
                <Button label={t('ui.agents.pause')} size="sm" variant="secondary" isLoading={act.busy} onClick={() => void pauseOrResume('pause')} />
              )}
              {ag.status === 'paused' && (
                <Button label={t('ui.agents.resume')} size="sm" variant="primary" isLoading={act.busy} onClick={() => void pauseOrResume('resume')} />
              )}
              {ag.status !== 'terminated' && (
                <Button label={t('ui.agents.kill')} size="sm" variant="destructive" isLoading={act.busy} onClick={() => void killAgent()} />
              )}
            </HStack>
          )}
        </HStack>
      </Card>

      {notice && <Banner status="success" title={notice} />}
      <ErrorBanner error={act.error} />

      <TabList value={tab} onChange={setTab}>
        <Tab value="profile" label={t('ui.agent_detail.tab_profile')} />
        <Tab value="skill" label={t('ui.agent_detail.tab_skill')} />
        <Tab value="chat" label={t('ui.company_detail.tab_chat')} />
        <Tab value="tasks" label={t('ui.agent_detail.tab_tasks')} />
        <Tab value="schedule" label={t('ui.agent_detail.tab_schedule')} />
      </TabList>

      <HStack gap={2} wrap="wrap">
        <a className="entity-link" href={`#/audit?agentId=${encodeURIComponent(agentId)}`} data-testid="agent-all-runs"
          onClick={(e) => { e.preventDefault(); location.hash = `/audit?agentId=${encodeURIComponent(agentId)}`; scrollTo(0, 0); }}>{t('ui.runs.all_agent_runs')}</a>
      </HStack>

      {tab === 'schedule' && <AgentSchedule agentId={agentId} agentStatus={ag.status} manage={manage} />}

      {tab === 'profile' && (
        <Grid columns={2} gap={4} className="g-2">
          <Card padding={5}>
            <VStack gap={3}>
              <Heading level={3}>{t('ui.agent_detail.profile_title')}</Heading>
              <TextInput label={t('ui.hire.display_name')} value={profile.displayName} onChange={(v) => setProfile({ ...profile, displayName: v })} isDisabled={!manage} />
              <TextInput label={t('ui.hire.role_key')} value={profile.roleKey} onChange={(v) => setProfile({ ...profile, roleKey: v })} isDisabled={!manage} />
              <TextInput label={t('ui.hire.monthly_limit')} value={profile.monthlyLimitRub} onChange={(v) => setProfile({ ...profile, monthlyLimitRub: v })} isDisabled={!manage} />
              <TextArea label={t('ui.hire.description')} value={profile.description} onChange={(v) => setProfile({ ...profile, description: v })} rows={3} isDisabled={!manage} />
              {manage && (
                <HStack hAlign="end">
                  <Button label={t('ui.common.save')} variant="primary" isLoading={act.busy} onClick={() => void saveProfile()} data-testid="agent-profile-save" />
                </HStack>
              )}
            </VStack>
          </Card>

          <Card padding={5}>
            <VStack gap={3}>
              <Heading level={3}>{t('ui.agent_detail.providers_title')}</Heading>
              {(bindings.data?.items ?? []).length === 0 ? (
                <Text type="supporting">{t('ui.agent_detail.providers_default')}</Text>
              ) : (bindings.data?.items ?? []).map((p: any) => (
                <HStack key={p.id} hAlign="between" vAlign="center" className="task-event-item">
                  <VStack gap={0}>
                    <Text type="label">{p.name}</Text>
                    <Text type="supporting">{p.model_name ?? p.provider_type}</Text>
                  </VStack>
                  {manage && <Button label={t('ui.common.remove')} size="sm" variant="ghost" onClick={() => void unbindProvider(p.id)} />}
                </HStack>
              ))}
              {manage && availProviders.length > 0 && (
                <HStack gap={2} vAlign="end">
                  <Selector
                    label={t('ui.hire.provider')}
                    value={newProviderId}
                    onChange={(v: string) => setNewProviderId(v)}
                    options={[{ value: '', label: t('ui.pipeline.select_agent') }, ...availProviders.map((p: any) => ({ value: p.id, label: `${p.name} (${p.model_name ?? p.provider_type})` }))]}
                  />
                  <Button label={t('ui.common.add')} size="sm" variant="secondary" isDisabled={!newProviderId} onClick={() => void bindProvider()} />
                </HStack>
              )}
            </VStack>
          </Card>
        </Grid>
      )}

      {tab === 'skill' && (
        <Card padding={5}>
          <VStack gap={3}>
            <HStack hAlign="between" vAlign="center" wrap="wrap">
              <Heading level={3}>
                {skill.data?.skill
                  ? t('ui.agent_detail.skill_active', { title: skill.data.skill.title, version: skill.data.skill.version })
                  : t('ui.agent_detail.skill_none')}
              </Heading>
              {skill.data?.skill?.deployedAt && (
                <Text type="supporting">{fmtDate(skill.data.skill.deployedAt)}</Text>
              )}
            </HStack>
            {manage ? (
              <>
                <TextArea label={t('ui.skills.content')} value={skillDraft} onChange={setSkillDraft} rows={12} data-testid="agent-skill-editor" />
                <TextInput label={t('ui.agent_detail.skill_changelog')} value={skillChangelog} onChange={setSkillChangelog} />
                <HStack hAlign="end">
                  <Button
                    label={t('ui.agent_detail.skill_deploy_btn')}
                    variant="primary"
                    isLoading={act.busy}
                    isDisabled={!skillDraft.trim()}
                    onClick={() => void saveAndDeploySkill()}
                    data-testid="agent-skill-deploy"
                  />
                </HStack>
              </>
            ) : (
              <pre className="skill-text">{skill.data?.skill?.content ?? t('ui.agent_detail.skill_none')}</pre>
            )}
          </VStack>
        </Card>
      )}

      {tab === 'chat' && <EmployeeChat companyId={companyId} agentId={agentId} />}

      {tab === 'tasks' && (
        <Grid columns={2} gap={4} className="g-2">
          <Card padding={5}>
            <VStack gap={2}>
              <Heading level={3}>{t('ui.company_detail.tab_pipeline')}</Heading>
              {(tasks.data?.items ?? []).length === 0 ? (
                <Text type="supporting">{t('ui.pipeline.empty')}</Text>
              ) : (tasks.data?.items ?? []).map((tk: any) => (
                <HStack key={tk.id} hAlign="between" vAlign="center" className="task-event-item">
                  <TaskLink companyId={companyId} taskId={tk.id} title={tk.title} />
                  <HStack gap={1}><StatusBadge status={tk.stage} /><StatusBadge status={tk.status} /></HStack>
                </HStack>
              ))}
            </VStack>
          </Card>
          <Card padding={5}>
            <VStack gap={2}>
              <Heading level={3}>{t('ui.agent_detail.runs_title')}</Heading>
              {agentRuns.length === 0 ? (
                <Text type="supporting">{t('ui.audit.empty')}</Text>
              ) : agentRuns.map((r: any) => (
                <HStack key={r.runId} hAlign="between" vAlign="center" className="task-event-item">
                  <VStack gap={0}>
                    <RunLink runId={r.runId} />
                    <Text type="supporting">{fmtDate(r.startedAt)}</Text>
                  </VStack>
                  <StatusBadge status={r.status} />
                </HStack>
              ))}
            </VStack>
          </Card>
        </Grid>
      )}
    </VStack>
  );
}
