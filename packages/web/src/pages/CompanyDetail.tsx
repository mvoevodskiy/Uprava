import { useEffect, useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, Loading, StatusBadge, canManage, roleOf, useAction, useApp, useFmtDate, useLoad } from '../ui';
import { AgentLink, Breadcrumbs, RunLink } from '../components/EntityNav';
import { HireAgentModal } from '../components/HireAgentModal';
import { EmployeeChat } from '../components/EmployeeChat';
import { ArtifactViewer } from '../components/ArtifactViewer';
import { CompanyPipeline } from '../components/CompanyPipeline';

const ALL_TABS = ['overview', 'staff', 'chat', 'artifacts', 'pipeline', 'initiatives', 'repos', 'finance'] as const;
const ACCOUNTANT_TABS = ['overview', 'finance'] as const;

export function CompanyDetail({ companyId, initialTab }: { companyId: string; initialTab?: string }) {
  const { t, money } = useI18n();
  const fmtDate = useFmtDate();
  const { me, nav, navPath, route } = useApp();
  const role = roleOf(me);
  const manage = canManage(me);
  const isAccountant = role === 'accountant';
  const allowedTabs: readonly string[] = isAccountant ? ACCOUNTANT_TABS : ALL_TABS;

  const normalizeTab = (v?: string) => (v && allowedTabs.includes(v) ? v : 'overview');
  const [tab, setTab] = useState<string>(() => normalizeTab(initialTab));
  useEffect(() => { setTab(normalizeTab(initialTab)); }, [initialTab, isAccountant]);

  const company = useLoad<any>(`companies/${companyId}`, [companyId]);
  const agents = useLoad<{ items: any[] }>(!isAccountant ? `agents?companyId=${companyId}` : null, [companyId, isAccountant]);
  const initiatives = useLoad<{ items: any[] }>(`initiatives?companyId=${companyId}`, [companyId]);
  const repos = useLoad<{ items: any[] }>(!isAccountant ? `repos?companyId=${companyId}` : null, [companyId, isAccountant]);
  const bal = useLoad<{ items: any[] }>('treasury/balances');
  const llm = useLoad<any>(`treasury/llm-costs?companyId=${companyId}`, [companyId]);
  const audit = useLoad<{ items: any[] }>('audit?limit=100');

  const [editOpen, setEditOpen] = useState(false);
  const [hireOpen, setHireOpen] = useState(false);
  const [chatAgentId, setChatAgentId] = useState<string>('');
  const [editForm, setEditForm] = useState({ name: '', goal: '', strategy: '', productUrl: '', budgetRub: '', status: 'active' });
  const [newIni, setNewIni] = useState({ title: '', type: 'CLIENT_DELIVERY', budgetRub: '' });
  const act = useAction();

  const co = company.data;
  const staff: any[] = agents.data?.items ?? [];
  const ceo = staff.find((a) => a.role_key === 'ceo') ?? staff[0];

  useEffect(() => {
    if (!chatAgentId && ceo?.id) setChatAgentId(ceo.id);
  }, [ceo?.id, chatAgentId]);

  const openEdit = () => {
    if (!co) return;
    setEditForm({
      name: co.name ?? '',
      goal: co.goal ?? '',
      strategy: co.strategy ?? '',
      productUrl: co.product_url ?? '',
      budgetRub: co.monthly_budget_minor ? String(Math.round(Number(co.monthly_budget_minor) / 100)) : '',
      status: co.status ?? (co.archived_at ? 'archived' : 'active'),
    });
    setEditOpen(true);
  };

  const saveEdit = () => act.run(async () => {
    const rub = editForm.budgetRub.trim() === '' ? undefined : Number(editForm.budgetRub.replace(/[\s,]/g, ''));
    await api('PATCH', `companies/${companyId}`, {
      name: editForm.name.trim(),
      goal: editForm.goal.trim() || null,
      strategy: editForm.strategy.trim() || null,
      productUrl: editForm.productUrl.trim() || null,
      monthlyBudgetMinor: rub && !Number.isNaN(rub) ? Math.round(rub * 100) : undefined,
      status: editForm.status,
    });
    setEditOpen(false);
    company.reload();
  });

  const togglePause = () => act.run(async () => {
    if (!co) return;
    const cur = co.status ?? (co.archived_at ? 'archived' : 'active');
    const next = cur === 'paused' ? 'active' : 'paused';
    await api('PATCH', `companies/${companyId}`, { status: next });
    company.reload();
  });

  const createInitiative = () => act.run(async () => {
    if (!newIni.title.trim()) return;
    const rub = newIni.budgetRub.trim() === '' ? undefined : Number(newIni.budgetRub.replace(/[\s,]/g, ''));
    await api('POST', 'initiatives', {
      companyId,
      title: newIni.title.trim(),
      type: newIni.type,
      ...(rub && !Number.isNaN(rub) ? { budgetMinor: Math.round(rub * 100) } : {}),
    });
    setNewIni({ title: '', type: 'CLIENT_DELIVERY', budgetRub: '' });
    initiatives.reload();
  });

  const selectTab = (v: string) => {
    setTab(v);
    navPath('companies', companyId, v);
  };

  if (company.loading) return <Loading />;
  if (company.error || !co) return <ErrorBanner error={company.error} />;

  const status = co.status ?? (co.archived_at ? 'archived' : 'active');
  const budgetMinor = Number(co.monthly_budget_minor ?? 0);
  const spendMinor = Number(llm.data?.total?.rubMinor ?? 0);
  const spendPct = budgetMinor > 0 ? Math.min(100, Math.round((spendMinor / budgetMinor) * 100)) : 0;
  const subaccount = bal.data?.items?.find((b) => b.company_id === companyId);
  const companyAudit = (audit.data?.items ?? []).filter((x) => x.company_id === companyId).slice(0, 30);

  return (
    <VStack gap={4} data-testid="company-detail">
      <Breadcrumbs items={[
        { label: t('ui.nav.companies'), onClick: () => nav('companies') },
        { label: co.name },
      ]} />

      <Card padding={5}>
        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
            <VStack gap={1}>
              <HStack gap={2} vAlign="center" wrap="wrap">
                <Heading level={1}>{co.name}</Heading>
                <StatusBadge status={status} />
                <Badge label={t(`ui.company_role.${co.role}`)} />
              </HStack>
              <Text type="code" color="secondary">{co.slug}</Text>
            </VStack>
            <HStack gap={2} wrap="wrap">
              {co.product_url && (
                <a href={co.product_url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
                  <Button label={t('ui.company_detail.open_product')} size="sm" variant="secondary" data-testid="product-url-btn" />
                </a>
              )}
              {!isAccountant && ceo && (
                <Button
                  label={t('ui.company_detail.chat_ceo')}
                  size="sm"
                  variant="primary"
                  onClick={() => { setChatAgentId(ceo.id); selectTab('chat'); }}
                  data-testid="chat-ceo-btn"
                />
              )}
              {manage && status !== 'archived' && (
                <Button
                  label={status === 'paused' ? t('ui.agents.resume') : t('ui.agents.pause')}
                  size="sm"
                  variant="secondary"
                  isLoading={act.busy}
                  onClick={() => void togglePause()}
                  data-testid="company-pause-btn"
                />
              )}
              {manage && (
                <Button label={t('ui.common.edit')} size="sm" variant="ghost" onClick={openEdit} data-testid="company-edit-btn" />
              )}
            </HStack>
          </HStack>

          <VStack gap={1}>
            <HStack hAlign="between" vAlign="center" wrap="wrap">
              <Text type="supporting">
                {t('ui.company_detail.budget_spend', { spend: money(spendMinor), budget: money(budgetMinor), pct: spendPct })}
              </Text>
              <Text type="supporting">
                {t('ui.companies.subaccount')}: {money(Number(subaccount?.balance_minor ?? 0))}
              </Text>
            </HStack>
            <div className="company-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={spendPct}>
              <div style={{ width: `${spendPct}%` }} />
            </div>
          </VStack>
          <ErrorBanner error={act.error} />
        </VStack>
      </Card>

      <TabList value={tab} onChange={selectTab}>
        {allowedTabs.map((k) => (
          <Tab key={k} value={k} label={t(`ui.company_detail.tab_${k}`)} />
        ))}
      </TabList>

      {tab === 'overview' && (
        <Grid columns={2} gap={4} className="g-2">
          <Card padding={5}>
            <VStack gap={3}>
              <Heading level={3}>{t('ui.company_detail.goal_strategy')}</Heading>
              <VStack gap={1}>
                <Text type="label">{t('ui.company_detail.goal')}</Text>
                <Text type="body">{co.goal || t('ui.company_detail.not_set')}</Text>
              </VStack>
              <VStack gap={1}>
                <Text type="label">{t('ui.company_detail.strategy')}</Text>
                <Text type="body">{co.strategy || t('ui.company_detail.not_set')}</Text>
              </VStack>
              {co.product_url && (
                <VStack gap={1}>
                  <Text type="label">{t('ui.company_detail.product_url')}</Text>
                  <a href={co.product_url} target="_blank" rel="noopener noreferrer" className="entity-link">{co.product_url}</a>
                </VStack>
              )}
            </VStack>
          </Card>
          <Card padding={5}>
            <VStack gap={3}>
              <Heading level={3}>{t('ui.company_detail.metrics')}</Heading>
              <Grid columns={2} gap={3} className="g-2">
                {!isAccountant && (
                  <VStack gap={0}>
                    <Text type="supporting">{t('ui.company_detail.tab_staff')}</Text>
                    <Text type="display-3">{staff.length}</Text>
                  </VStack>
                )}
                <VStack gap={0}>
                  <Text type="supporting">{t('ui.company_detail.tab_initiatives')}</Text>
                  <Text type="display-3">{initiatives.data?.items?.length ?? 0}</Text>
                </VStack>
                <VStack gap={0}>
                  <Text type="supporting">{t('ui.treasury.llm_runs')}</Text>
                  <Text type="display-3">{llm.data?.total?.runs ?? 0}</Text>
                </VStack>
                <VStack gap={0}>
                  <Text type="supporting">{t('ui.company_detail.llm_spend_rub')}</Text>
                  <Text type="display-3">{money(spendMinor)}</Text>
                </VStack>
              </Grid>
              {!isAccountant && ceo && (
                <HStack gap={2} wrap="wrap">
                  <Button label={t('ui.company_detail.chat_ceo')} variant="primary" size="sm" onClick={() => { setChatAgentId(ceo.id); selectTab('chat'); }} />
                  <Button label={t('ui.company_detail.tab_artifacts')} variant="secondary" size="sm" onClick={() => selectTab('artifacts')} />
                  <Button label={t('ui.company_detail.tab_pipeline')} variant="secondary" size="sm" onClick={() => selectTab('pipeline')} />
                </HStack>
              )}
            </VStack>
          </Card>
        </Grid>
      )}

      {tab === 'staff' && !isAccountant && (
        <VStack gap={4}>
          <HStack hAlign="between" vAlign="center">
            <Heading level={3}>{t('ui.company_detail.tab_staff')} ({staff.length})</Heading>
            {manage && (
              <Button label={t('ui.hire.button')} variant="primary" onClick={() => setHireOpen(true)} data-testid="hire-agent-btn" />
            )}
          </HStack>
          {agents.loading ? <Loading /> : (
            <Grid columns={3} gap={4} className="g-3">
              {staff.map((a) => (
                <Card key={a.id} padding={4} data-testid={`staff-card-${a.id}`}>
                  <VStack gap={2}>
                    <HStack hAlign="between" vAlign="center" gap={2}>
                      <AgentLink companyId={companyId} agentId={a.id} name={a.display_name} />
                      <StatusBadge status={a.status} />
                    </HStack>
                    <HStack gap={1} wrap="wrap">
                      <Badge label={a.role_key} />
                      {a.activeSkill && <Badge label={`v${a.activeSkill.version}`} variant="info" />}
                    </HStack>
                    {a.description && <Text type="supporting">{a.description}</Text>}
                    <HStack gap={2} wrap="wrap">
                      <Button label={t('ui.common.open')} size="sm" variant="secondary" onClick={() => navPath('companies', companyId, 'agents', a.id)} />
                      <Button label={t('ui.company_detail.tab_chat')} size="sm" variant="ghost" onClick={() => { setChatAgentId(a.id); selectTab('chat'); }} />
                    </HStack>
                  </VStack>
                </Card>
              ))}
            </Grid>
          )}
        </VStack>
      )}

      {tab === 'chat' && !isAccountant && (
        <VStack gap={3}>
          {staff.length === 0 ? (
            <Card padding={5}><Text type="supporting">{t('ui.chat.no_agents')}</Text></Card>
          ) : (
            <>
              <Selector
                label={t('ui.chat.select_employee')}
                value={chatAgentId || ceo?.id || ''}
                onChange={(v: string) => setChatAgentId(v)}
                options={staff.map((a) => ({ value: a.id, label: `${a.display_name} (${a.role_key})` }))}
                data-testid="chat-agent-selector"
              />
              {(chatAgentId || ceo?.id) && <EmployeeChat companyId={companyId} agentId={chatAgentId || ceo.id} />}
            </>
          )}
        </VStack>
      )}

      {tab === 'artifacts' && !isAccountant && (
        <ArtifactViewer companyId={companyId} agents={staff} initialPath={route.query.path} />
      )}

      {tab === 'pipeline' && !isAccountant && (
        <CompanyPipeline companyId={companyId} agents={staff} />
      )}

      {tab === 'initiatives' && !isAccountant && (
        <VStack gap={4}>
          {manage && (
            <Card padding={4}>
              <VStack gap={3}>
                <Heading level={4}>{t('ui.initiatives.new')}</Heading>
                <Grid columns={3} gap={3} className="g-3">
                  <TextInput label={t('ui.initiatives.title_label')} value={newIni.title} onChange={(v) => setNewIni({ ...newIni, title: v })} />
                  <Selector
                    label={t('ui.initiatives.type')}
                    value={newIni.type}
                    onChange={(v: string) => setNewIni({ ...newIni, type: v })}
                    options={['OWNER_DIRECTED', 'OWNER_SPONSORED_COMMERCIAL', 'AUTONOMOUS_COMMERCIAL', 'CLIENT_DELIVERY', 'INTERNAL_CAPABILITY', 'PARTNER_FUNDED'].map((x) => ({ value: x, label: t('ui.initiative_type.' + x.toLowerCase()) }))}
                  />
                  <TextInput label={t('ui.companies.budget')} value={newIni.budgetRub} onChange={(v) => setNewIni({ ...newIni, budgetRub: v })} />
                </Grid>
                <HStack hAlign="end"><Button label={t('ui.common.create')} size="sm" variant="primary" isLoading={act.busy} isDisabled={!newIni.title.trim()} onClick={() => void createInitiative()} /></HStack>
              </VStack>
            </Card>
          )}
          <Card padding={4}>
            <VStack gap={2}>
              {(initiatives.data?.items ?? []).length === 0 ? (
                <Text type="supporting">{t('ui.initiatives.empty')}</Text>
              ) : (initiatives.data?.items ?? []).map((i: any) => (
                <HStack key={i.id} hAlign="between" vAlign="center" wrap="wrap" className="task-event-item">
                  <VStack gap={0}>
                    <Text type="label">{i.title}</Text>
                    <Text type="supporting">{t('ui.initiative_type.' + String(i.type).toLowerCase())}</Text>
                  </VStack>
                  <HStack gap={2} vAlign="center">
                    {i.budget_minor != null && <Text type="supporting">{money(Number(i.budget_minor))}</Text>}
                    <StatusBadge status={i.status ?? 'active'} />
                  </HStack>
                </HStack>
              ))}
            </VStack>
          </Card>
        </VStack>
      )}

      {tab === 'repos' && !isAccountant && (
        <Card padding={4}>
          <VStack gap={2}>
            {(repos.data?.items ?? []).length === 0 ? (
              <Text type="supporting">{t('ui.repos.empty')}</Text>
            ) : (repos.data?.items ?? []).map((r: any) => (
              <HStack key={r.id} hAlign="between" vAlign="center" wrap="wrap" className="task-event-item">
                <VStack gap={0}>
                  <Text type="label">{r.name}</Text>
                  <Text type="code" color="secondary">{r.ssh_url}</Text>
                </VStack>
                <Badge label={r.hosting} />
              </HStack>
            ))}
          </VStack>
        </Card>
      )}

      {tab === 'finance' && (
        <Grid columns={2} gap={4} className="g-2">
          <Card padding={5}>
            <VStack gap={3}>
              <Heading level={3}>{t('ui.company_detail.llm_by_agent')}</Heading>
              {(llm.data?.byAgent ?? []).length === 0 ? (
                <Text type="supporting">{t('ui.treasury.llm_empty')}</Text>
              ) : (llm.data?.byAgent ?? []).map((g: any, idx: number) => (
                <HStack key={idx} hAlign="between" vAlign="center" className="task-event-item">
                  <VStack gap={0}>
                    {g.agentId && !isAccountant ? (
                      <AgentLink companyId={companyId} agentId={g.agentId} name={g.agentName ?? g.roleKey ?? g.agentId} />
                    ) : (
                      <Text type="label">{g.agentName ?? g.roleKey ?? t('ui.common.system')}</Text>
                    )}
                    <Text type="supporting">{t('ui.treasury.llm_runs')}: {g.runs}</Text>
                  </VStack>
                  <Text type="label">{money(Number(g.rubMinor ?? 0))}</Text>
                </HStack>
              ))}
            </VStack>
          </Card>
          <Card padding={5}>
            <VStack gap={3}>
              <Heading level={3}>{t('ui.company_detail.recent_audit')}</Heading>
              {companyAudit.length === 0 ? (
                <Text type="supporting">{t('ui.audit.empty')}</Text>
              ) : companyAudit.map((ev: any) => (
                <HStack key={ev.id} hAlign="between" vAlign="center" wrap="wrap" className="task-event-item">
                  <VStack gap={0}>
                    <Text type="code">{ev.action}</Text>
                    <Text type="supporting">{ev.object_type === 'run' && ev.object_id ? <RunLink runId={ev.object_id} /> : (ev.object_id ?? '—')}</Text>
                  </VStack>
                  <Text type="supporting">{fmtDate(ev.occurred_at)}</Text>
                </HStack>
              ))}
            </VStack>
          </Card>
        </Grid>
      )}

      {editOpen && manage && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" data-testid="company-edit-modal">
          <div className="modal-dialog">
            <Card padding={5}>
              <VStack gap={3}>
                <HStack hAlign="between" vAlign="center">
                  <Heading level={2}>{t('ui.company_detail.edit_title')}</Heading>
                  <Button label={t('ui.common.close')} size="sm" variant="ghost" onClick={() => setEditOpen(false)} />
                </HStack>
                <Grid columns={2} gap={3} className="g-2">
                  <TextInput label={t('ui.companies.name')} value={editForm.name} onChange={(v) => setEditForm({ ...editForm, name: v })} isRequired />
                  <Selector
                    label={t('ui.company_detail.status')}
                    value={editForm.status}
                    onChange={(v: string) => setEditForm({ ...editForm, status: v })}
                    options={['active', 'paused', 'archived'].map((s) => ({ value: s, label: t(`ui.status.${s}`) }))}
                  />
                </Grid>
                <Grid columns={2} gap={3} className="g-2">
                  <TextInput label={t('ui.company_detail.product_url')} value={editForm.productUrl} onChange={(v) => setEditForm({ ...editForm, productUrl: v })} placeholder="https://..." />
                  <TextInput label={t('ui.companies.budget')} value={editForm.budgetRub} onChange={(v) => setEditForm({ ...editForm, budgetRub: v })} />
                </Grid>
                <TextArea label={t('ui.company_detail.goal')} value={editForm.goal} onChange={(v) => setEditForm({ ...editForm, goal: v })} rows={2} />
                <TextArea label={t('ui.company_detail.strategy')} value={editForm.strategy} onChange={(v) => setEditForm({ ...editForm, strategy: v })} rows={3} />
                <ErrorBanner error={act.error} />
                <HStack gap={2} hAlign="end">
                  <Button label={t('ui.common.cancel')} variant="secondary" onClick={() => setEditOpen(false)} />
                  <Button label={t('ui.common.save')} variant="primary" isLoading={act.busy} isDisabled={!editForm.name.trim()} onClick={() => void saveEdit()} data-testid="company-edit-save" />
                </HStack>
              </VStack>
            </Card>
          </div>
        </div>
      )}

      {hireOpen && manage && (
        <HireAgentModal
          companyId={companyId}
          onClose={() => setHireOpen(false)}
          onHired={() => { agents.reload(); }}
        />
      )}
    </VStack>
  );
}
