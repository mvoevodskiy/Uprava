/**
 * Registry of system settings (Δ8). Nothing behavioural is hardcoded elsewhere:
 * code reads values through SettingsService. Keys mirror the approved mockups
 * («Настройки системы», mockups/kabinet/src/settings/params.js).
 *
 * Units: money in kopecks, durations in seconds, ratios in basis points.
 */

export type SettingScope = 'global' | 'company' | 'user';
/** Which direction of change raises risk (and therefore needs an owner card). */
export type RiskDirection = 'increase' | 'decrease' | 'change' | 'none';
export type SettingValueType =
  | 'int' | 'money_minor' | 'bps' | 'duration_s' | 'decimal' | 'bool' | 'enum'
  | 'time_list' | 'time_range' | 'string' | 'locale' | 'locale_list' | 'timezone';

export type TimeRange = { start: string; end: string };
export type SettingValue = number | string | boolean | string[] | TimeRange | null;

export interface SettingDefinition {
  key: string;
  section: string;
  type: SettingValueType;
  scope: SettingScope;
  /** `null` = no default; must be set explicitly (e.g. budget.month in the company wizard). */
  default: SettingValue;
  risky: boolean;
  riskDirection: RiskDirection;
  min?: number;
  max?: number;
  enumValues?: readonly string[];
  /** Must be provided when a company is created. */
  requiredOnCompanyCreate?: boolean;
  /** Nullable = the value may be explicitly empty (e.g. quiet hours off). */
  nullable?: boolean;
  /** Extra check for `string` values: a secret-store reference (never a raw secret) or an https URL without credentials. */
  format?: 'secret_ref' | 'https_url';
}

const H = 3600;
const D = 86_400;
const RUB = 100; // kopecks per rouble

type Opt = Partial<Omit<SettingDefinition, 'key' | 'section' | 'type' | 'default'>>;
const def = (section: string, key: string, type: SettingValueType, dflt: SettingValue, o: Opt = {}): SettingDefinition => ({
  key, section, type, default: dflt, scope: 'global', risky: false, riskDirection: 'none', ...o,
});
const riskyUp = { risky: true, riskDirection: 'increase' as const };
const riskyDown = { risky: true, riskDirection: 'decrease' as const };
const riskyAny = { risky: true, riskDirection: 'change' as const };

export const SETTINGS: readonly SettingDefinition[] = [
  // Решения и карточки
  def('decisions', 'decision.ttl.money', 'duration_s', 12 * H, { scope: 'company', min: 15 * 60, ...riskyUp }),
  def('decisions', 'decision.ttl.code', 'duration_s', 12 * H, { min: 15 * 60 }),
  def('decisions', 'decision.ttl.constitution', 'duration_s', 72 * H, { min: H }),
  def('decisions', 'decision.hot', 'duration_s', 4 * H, { min: 0 }),
  def('decisions', 'constitution.wait', 'duration_s', 24 * H, { min: 0, ...riskyDown }),
  // Подтверждения и Telegram (Δ5, Δ6)
  def('confirm', 'confirm.two_tap.window', 'duration_s', 60, { min: 10, max: 600, ...riskyUp }),
  def('confirm', 'confirm.two_tap.scope', 'enum', 'irreversible', { enumValues: ['irreversible', 'all_cards'], ...riskyAny }),
  def('confirm', 'confirm.totp.threshold', 'money_minor', 500_000 * RUB, { scope: 'company', min: 0, ...riskyUp }),
  // «Всегда разрешать» (Δ6.2)
  def('rules', 'rule.ttl', 'duration_s', 90 * D, { min: D, max: 365 * D, ...riskyUp }),
  def('rules', 'rule.remind', 'duration_s', 7 * D, { min: 0 }),
  def('rules', 'rule.max_amount', 'money_minor', 100_000 * RUB, { scope: 'company', min: 0, ...riskyUp }),
  def('rights', 'rule.max_active', 'int', 5, { scope: 'company', min: 0, ...riskyUp }),
  // Автономность (Δ7)
  def('autonomy', 'autonomy.promote.approvals', 'int', 20, { min: 1, ...riskyDown }),
  def('autonomy', 'autonomy.promote.l3_days', 'int', 30, { min: 1, ...riskyDown }),
  def('autonomy', 'autonomy.demote.rejections', 'int', 3, { min: 1, ...riskyUp }),
  def('autonomy', 'autonomy.l3.visible', 'enum', 'by_rule', { enumValues: ['by_rule', 'hidden'] }),
  // Деньги и лимиты (Δ9)
  def('money', 'budget.month', 'money_minor', null, { scope: 'company', min: 1, requiredOnCompanyCreate: true, ...riskyUp }),
  def('money', 'spend.single', 'money_minor', 30_000 * RUB, { scope: 'company', min: 0, ...riskyUp }),
  def('money', 'payments.daily', 'money_minor', 500_000 * RUB, { min: 0, ...riskyUp }),
  // [v0.4, 07]: empty refund limit = every refund needs a card.
  def('money', 'refund.limit', 'money_minor', 0, { scope: 'company', min: 0, ...riskyUp }),
  def('money', 'discount.limit', 'bps', 0, { scope: 'company', min: 0, max: 10_000, ...riskyUp }),
  def('money', 'capital.l1', 'money_minor', 50_000 * RUB, { min: 0, ...riskyUp }),
  def('money', 'fund.min', 'bps', 2_000, { min: 0, max: 10_000, ...riskyDown }),
  def('money', 'payout.owner.max', 'money_minor', 1_000_000 * RUB, { min: 0, ...riskyUp }),
  def('money', 'invoice.autolimit', 'money_minor', 500_000 * RUB, { scope: 'company', min: 0, ...riskyUp }),
  def('money', 'webhook.replay', 'duration_s', 72 * H, { min: H, ...riskyDown }),
  // Экономика и ratio (Δ6.3) — [v0.4, 07] commercial_ai_cost_ratio_threshold_bps = 2500
  def('economy', 'ratio.threshold', 'bps', 2_500, { scope: 'company', min: 0, max: 10_000 }), // not risky per approved mockup; owner-only anyway
  def('economy', 'stoploss.grace', 'duration_s', 14 * D, { scope: 'company', min: 0, ...riskyUp }),
  def('economy', 'burn.warn', 'bps', 7_500, { min: 0, max: 10_000 }),
  // Валюта (Δ9.1)
  def('currency', 'fx.source', 'enum', 'cbr', { enumValues: ['cbr'] }),
  def('currency', 'fx.coef', 'decimal', '1', { ...riskyAny }),
  def('currency', 'fx.refresh', 'time_list', ['08:30']),
  // Вход и сессии
  def('security', 'session.web', 'duration_s', 30 * D, { min: H, ...riskyUp }),
  def('security', 'session.miniapp', 'duration_s', 12 * H, { min: 15 * 60, max: 7 * D, ...riskyUp }),
  def('security', 'login.tg.ttl', 'duration_s', 120, { min: 30, ...riskyUp }),
  def('security', 'login.attempts', 'int', 5, { min: 1, ...riskyUp }),
  // Агенты и прогоны
  def('agents', 'agent.budget', 'money_minor', 15_000 * RUB, { scope: 'company', min: 0, ...riskyUp }),
  def('agents', 'heartbeat.interval', 'duration_s', 60 * 60, { scope: 'company', min: 60 }),
  def('agents', 'heartbeat.cap', 'money_minor', 50 * RUB, { min: 0, ...riskyUp }),
  def('agents', 'review.rounds', 'int', 3, { min: 1 }),
  def('agents', 'hire.temp.max', 'money_minor', 0, { scope: 'company', min: 0, ...riskyUp }),
  def('agents', 'preview.ttl', 'duration_s', 24 * H, { min: H }),
  def('agents', 'run.wallclock', 'duration_s', 30 * 60, { min: 60, ...riskyUp }),
  // Уведомления (Δ8.8)
  def('notify', 'digest.times', 'time_list', ['09:00', '18:00']),
  def('notify', 'telegram.notify.cards', 'bool', true),
  def('notify', 'telegram.digest.enabled', 'bool', true),
  def('notify', 'telegram.blockers.enabled', 'bool', true),
  def('notify', 'telegram.blockers.repeat', 'duration_s', 6 * H, { min: 300, max: 7 * D }),
  def('notify', 'quiet.hours', 'time_range', { start: '23:00', end: '08:00' }, { scope: 'user', nullable: true }),
  // Подписки и раннеры
  def('subs', 'runner.parallel', 'int', 3, { min: 1, max: 16 }),
  def('subs', 'subs.quota.warn', 'bps', 8_000, { min: 0, max: 10_000 }),
  // Права и секреты
  def('rights', 'grant.observer.ttl', 'duration_s', 30 * D, { min: D, ...riskyUp }),
  def('rights', 'secrets.rotation', 'duration_s', 90 * D, { min: D, ...riskyUp }),
  // Цех (Δ8.7)
  def('workshop', 'repo.hosting.default', 'enum', 'gitflic', { scope: 'company', enumValues: ['gitflic', 'gitflic_cloud', 'gitflic_self_hosted', 'gitlab', 'gitlab_self_hosted', 'github'] }),
  def('workshop', 'merge.reviews', 'int', 2, { scope: 'company', min: 1, ...riskyDown }),
  def('workshop', 'qa.coverage.min', 'bps', 8_000, { scope: 'company', min: 0, max: 10_000, ...riskyDown }),
  def('workshop', 'preview.max', 'int', 3, { min: 1 }),
  // Продажи [v0.4, 07]
  def('sales', 'sales.touch.max', 'int', 3, { scope: 'company', min: 0, ...riskyUp }),
  def('sales', 'sales.quiet', 'time_range', { start: '21:00', end: '09:00' }, { scope: 'company', ...riskyAny }),
  def('sales', 'sales.daily.max', 'int', 40, { scope: 'company', min: 0, ...riskyUp }),
  // Язык и словари (Δ10)
  def('i18n', 'i18n.default', 'locale', 'ru'),
  def('i18n', 'i18n.enabled', 'locale_list', ['ru', 'en']),
  def('i18n', 'i18n.fallback', 'locale', 'ru'),
  def('i18n', 'i18n.user_override', 'bool', true),
  def('i18n', 'i18n.locale', 'locale', null, { scope: 'user', nullable: true }),
  def('i18n', 'i18n.editors', 'enum', 'owner_only', { enumValues: ['owner_only'], ...riskyAny }),
  // Time zone, parallel to language (Δ10.8): personal if set, else the portal default.
  def('i18n', 'i18n.timezone', 'timezone', 'Europe/Moscow'),
  def('i18n', 'i18n.user_timezone', 'timezone', null, { scope: 'user', nullable: true }),
  // Банк (T-Bank Business T-API; decision 2026-12-14). Mock by default; switching to the real bank, production,
  // pay mode, hosts and secret references all raise risk and go through an owner card.
  def('bank', 'bank.adapter', 'enum', 'mock', { enumValues: ['mock', 'tbank_business'], ...riskyAny }),
  def('bank', 'bank.environment', 'enum', 'sandbox', { enumValues: ['sandbox', 'production'], ...riskyAny }),
  def('bank', 'bank.payment_mode', 'enum', 'draft', { enumValues: ['draft', 'pay'], ...riskyAny }),
  def('bank', 'bank.tbank.base_url', 'string', 'https://business.tbank.ru/openapi', { format: 'https_url', ...riskyAny }),
  def('bank', 'bank.tbank.secured_url', 'string', 'https://secured-openapi.tbank.ru', { format: 'https_url', ...riskyAny }),
  def('bank', 'bank.tbank.sandbox_url', 'string', 'https://business.tbank.ru/openapi/sandbox', { format: 'https_url', ...riskyAny }),
  def('bank', 'bank.tbank.sandbox_secured_url', 'string', 'https://business.tbank.ru/openapi/sandbox/secured', { format: 'https_url', ...riskyAny }),
  def('bank', 'bank.tbank.token_ref', 'string', 'vault://tbank/business-token', { format: 'secret_ref', nullable: true, ...riskyAny }),
  def('bank', 'bank.tbank.mtls_cert_ref', 'string', null, { format: 'secret_ref', nullable: true, ...riskyAny }),
  def('bank', 'bank.tbank.mtls_key_ref', 'string', null, { format: 'secret_ref', nullable: true, ...riskyAny }),
  def('bank', 'bank.tbank.ca_ref', 'string', null, { format: 'secret_ref', nullable: true, ...riskyAny }),
  def('bank', 'bank.http.timeout', 'duration_s', 20, { min: 1, max: 120 }),
  def('bank', 'bank.statement.page_limit', 'int', 1000, { min: 1, max: 5000 }),
  // 0 = every outgoing bank payment needs an owner card; above 0 an agent at L2+ may pay up to this amount itself.
  def('bank', 'bank.payment.autolimit', 'money_minor', 0, { scope: 'company', min: 0, ...riskyUp }),
  def('bank', 'bank.import.max_bytes', 'int', 10 * 1024 * 1024, { min: 1024, max: 50 * 1024 * 1024 }),
  // Форжи (GitFlic / GitLab): Uprava's own merge gate — neither GitFlic Free nor GitLab CE enforces it server-side
  def('forge', 'forge.merge.require_pipeline', 'bool', true, { scope: 'company', ...riskyDown }),
  def('forge', 'forge.merge.squash', 'bool', false, { scope: 'company' }),
  def('forge', 'forge.merge.remove_source_branch', 'bool', true, { scope: 'company' }),
  def('forge', 'forge.http.timeout', 'duration_s', 20, { min: 1, max: 120 }),
  def('forge', 'forge.webhook.tolerance', 'duration_s', 300, { min: 30, max: 3600, ...riskyUp }),
  def('forge', 'forge.webhook.max_bytes', 'int', 1024 * 1024, { min: 1024, max: 25 * 1024 * 1024 }),
  // Система
  def('system', 'settings.editors', 'enum', 'owner_only', { enumValues: ['owner_only'], ...riskyAny }),
  def('system', 'audit.retention', 'duration_s', 5 * 365 * D, { min: 365 * D, ...riskyDown }),
];

export const SETTINGS_BY_KEY: ReadonlyMap<string, SettingDefinition> = new Map(SETTINGS.map((s) => [s.key, s]));

export function getDefinition(key: string): SettingDefinition {
  const d = SETTINGS_BY_KEY.get(key);
  if (!d) throw new SettingsError('unknown_key', `unknown setting ${key}`);
  return d;
}

export class SettingsError extends Error {
  constructor(
    readonly code: 'unknown_key' | 'forbidden' | 'validation' | 'scope' | 'missing_value' | 'not_found' | 'card_mismatch',
    message: string,
  ) {
    super(message);
    this.name = 'SettingsError';
  }
}
