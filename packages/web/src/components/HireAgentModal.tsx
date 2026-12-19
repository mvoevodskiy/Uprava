import { useState } from 'react';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, useAction, useLoad } from '../ui';

const PRESETS = [
  { key: 'designer', roleKey: 'designer', labelKey: 'ui.hire.preset_designer', defaultName: 'UX/UI и графический дизайнер', defaultDesc: 'Проектирование интерфейсов, визуального стиля, иконок, графики и пользовательских сценариев продукта.' },
  { key: 'ceo', roleKey: 'ceo', labelKey: 'ui.hire.preset_ceo', defaultName: 'Директор компании', defaultDesc: 'Управление компанией, координация команды, контроль качества и сдача релизов.' },
  { key: 'engineer', roleKey: 'engineer', labelKey: 'ui.hire.preset_engineer', defaultName: 'Разработчик', defaultDesc: 'Реализация функциональности и внедрение дизайн-макетов.' },
  { key: 'qa', roleKey: 'qa', labelKey: 'ui.hire.preset_qa', defaultName: 'Инженер по тестированию (QA)', defaultDesc: 'Внутреннее тестирование продукта, проверка сценариев и качества до внешней приёмки.' },
  { key: 'marketing', roleKey: 'marketing', labelKey: 'ui.hire.preset_marketing', defaultName: 'Маркетолог', defaultDesc: 'Позиционирование, каналы привлечения и маркетинговая стратегия.' },
  { key: 'sales', roleKey: 'sales', labelKey: 'ui.hire.preset_sales', defaultName: 'Менеджер по продажам', defaultDesc: 'План продаж, оффер, воронка и привлечение первых платящих клиентов.' },
  { key: 'analyst', roleKey: 'analyst', labelKey: 'ui.hire.preset_analyst', defaultName: 'Бизнес-аналитик', defaultDesc: 'Исследование рынка, требований и экономики продукта.' },
  { key: 'custom', roleKey: '', labelKey: 'ui.hire.preset_custom', defaultName: '', defaultDesc: '' },
];

export function HireAgentModal({ companyId, onClose, onHired }: { companyId: string; onClose: () => void; onHired: (agent: any) => void }) {
  const { t } = useI18n();
  const providers = useLoad<{ items: any[] }>('providers');
  const act = useAction();
  const [preset, setPreset] = useState('designer');
  const [roleKey, setRoleKey] = useState('designer');
  const [displayName, setDisplayName] = useState(PRESETS[0]!.defaultName);
  const [description, setDescription] = useState(PRESETS[0]!.defaultDesc);
  const [monthlyLimitRub, setMonthlyLimitRub] = useState('');
  const [providerId, setProviderId] = useState('');
  const [initialSkillMarkdown, setInitialSkillMarkdown] = useState('');

  const applyPreset = (k: string) => {
    setPreset(k);
    const p = PRESETS.find((x) => x.key === k);
    if (!p) return;
    if (p.roleKey) setRoleKey(p.roleKey);
    if (p.defaultName) setDisplayName(p.defaultName);
    if (p.defaultDesc) setDescription(p.defaultDesc);
  };

  const submit = () => act.run(async () => {
    const rub = monthlyLimitRub.trim() === '' ? null : Number(monthlyLimitRub.replace(/[\s,]/g, ''));
    const body: Record<string, unknown> = {
      companyId,
      roleKey: roleKey.trim().toLowerCase(),
      displayName: displayName.trim(),
      description: description.trim() || null,
      monthlyLimitMinor: rub === null || Number.isNaN(rub) ? null : Math.round(rub * 100),
      ...(providerId ? { providerId } : {}),
      ...(initialSkillMarkdown.trim() ? { initialSkillMarkdown: initialSkillMarkdown.trim() } : {}),
    };
    const created = await api('POST', 'agents', body);
    onHired(created);
    onClose();
  });

  const providerOpts = [
    { value: '', label: t('ui.hire.provider_default') },
    ...(providers.data?.items ?? []).filter((p) => p.enabled !== false && (!p.company_id || p.company_id === companyId))
      .map((p) => ({ value: p.id, label: `${p.name} (${p.model_name ?? p.provider_type})` })),
  ];

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" data-testid="hire-agent-modal">
      <div className="modal-dialog">
        <Card padding={5}>
          <VStack gap={3}>
            <HStack hAlign="between" vAlign="center">
              <Heading level={2}>{t('ui.hire.title')}</Heading>
              <Button label={t('ui.common.close')} size="sm" variant="ghost" onClick={onClose} />
            </HStack>
            <Text type="supporting">{t('ui.hire.subtitle')}</Text>
            <Grid columns={2} gap={3} className="g-2">
              <Selector
                label={t('ui.hire.preset')}
                value={preset}
                onChange={(v: string) => applyPreset(v)}
                options={PRESETS.map((p) => ({ value: p.key, label: t(p.labelKey) }))}
                data-testid="hire-preset"
              />
              <TextInput
                label={t('ui.hire.role_key')}
                value={roleKey}
                onChange={setRoleKey}
                isRequired
                description={t('ui.hire.role_key_hint')}
                data-testid="hire-role-key"
              />
            </Grid>
            <Grid columns={2} gap={3} className="g-2">
              <TextInput
                label={t('ui.hire.display_name')}
                value={displayName}
                onChange={setDisplayName}
                isRequired
                data-testid="hire-display-name"
              />
              <TextInput
                label={t('ui.hire.monthly_limit')}
                value={monthlyLimitRub}
                onChange={setMonthlyLimitRub}
                placeholder="1000"
                description={t('ui.hire.monthly_limit_hint')}
              />
            </Grid>
            <TextArea
              label={t('ui.hire.description')}
              value={description}
              onChange={setDescription}
              rows={2}
              data-testid="hire-description"
            />
            <Selector
              label={t('ui.hire.provider')}
              value={providerId}
              onChange={(v: string) => setProviderId(v)}
              options={providerOpts}
            />
            <TextArea
              label={t('ui.hire.initial_skill')}
              value={initialSkillMarkdown}
              onChange={setInitialSkillMarkdown}
              rows={5}
              placeholder={t('ui.hire.initial_skill_hint')}
              data-testid="hire-initial-skill"
            />
            <ErrorBanner error={act.error} />
            <HStack gap={2} hAlign="end">
              <Button label={t('ui.common.cancel')} variant="secondary" onClick={onClose} />
              <Button
                label={t('ui.hire.submit')}
                variant="primary"
                isLoading={act.busy}
                isDisabled={!roleKey.trim() || !displayName.trim()}
                onClick={() => void submit()}
                data-testid="hire-submit"
              />
            </HStack>
          </VStack>
        </Card>
      </div>
    </div>
  );
}
