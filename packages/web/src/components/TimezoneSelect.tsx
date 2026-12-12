import { useMemo } from 'react';
import { Selector } from '@astryxdesign/core/Selector';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ErrorBanner, useAction, useApp, zoneLabel } from '../ui';

const PORTAL = '__portal__';
const FALLBACK_ZONES = ['Europe/Moscow', 'Europe/Kaliningrad', 'Europe/Samara', 'Asia/Yekaterinburg', 'Asia/Omsk', 'Asia/Krasnoyarsk', 'Asia/Irkutsk', 'Asia/Yakutsk', 'Asia/Vladivostok', 'Asia/Magadan', 'Asia/Kamchatka', 'UTC', 'Europe/Berlin', 'Europe/London', 'Asia/Dubai', 'Asia/Almaty', 'Asia/Tbilisi', 'Asia/Yerevan', 'America/New_York', 'America/Los_Angeles'];

function zoneList(extra: string[]): string[] {
  let all: string[] = FALLBACK_ZONES;
  try { all = Intl.supportedValuesOf('timeZone'); } catch { /* older engines */ }
  return [...new Set([...extra, ...all])];
}

/** Personal time zone (owner and observer alike); «По умолчанию портала» clears the personal choice. */
export function TimezoneSelect({ compact = false }: { compact?: boolean }) {
  const { t, locale } = useI18n();
  const { me, setMe } = useApp();
  const act = useAction();
  const portalTz = me.timezone ? undefined : me.effectiveTimezone;
  const options = useMemo(() => {
    const zones = zoneList([me.effectiveTimezone]);
    return [
      { value: PORTAL, label: portalTz ? t('ui.tz.portal_default_tz', { tz: portalTz }) : t('ui.tz.portal_default') },
      ...zones.map((z) => ({ value: z, label: `${z} · ${zoneLabel(z, locale)}` })),
    ];
  }, [me.effectiveTimezone, portalTz, t, locale]);
  const change = (v: string) => act.run(async () => {
    await api('PUT', 'i18n/me/timezone', { timezone: v === PORTAL ? null : v });
    setMe(await api('GET', 'auth/me'));
  });
  return <VStack gap={1} className={compact ? 'tz-compact' : ''}>
    <HStack gap={2} vAlign="center">
      <Selector label={t('ui.tz.label')} isLabelHidden={compact} value={me.timezone ?? PORTAL} onChange={(v: string) => void change(v)} options={options} isDisabled={act.busy} data-testid="timezone-select" />
    </HStack>
    {!compact && <Text type="supporting">{t('ui.tz.effective', { tz: me.effectiveTimezone, label: zoneLabel(me.effectiveTimezone, locale) })}</Text>}
    <ErrorBanner error={act.error} />
  </VStack>;
}
