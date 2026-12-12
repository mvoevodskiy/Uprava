-- Time zone as a personal preference, parallel to language (Δ10.8, requirement 2026-12-12):
-- personal time zone if set, otherwise the portal default `i18n.timezone`.
SET search_path TO uprava, public;

-- New setting value type: IANA time zone (validated in the settings registry).
ALTER TABLE system_settings DROP CONSTRAINT system_settings_value_type_check;
ALTER TABLE system_settings ADD CONSTRAINT system_settings_value_type_check
  CHECK (value_type IN ('int','money_minor','bps','duration_s','decimal','bool','enum','time_list','time_range','string','locale','locale_list','timezone'));

-- 002 is generated and may already be applied: add the new registry rows here (fresh installs get them from either file).
INSERT INTO system_settings (key, section, value_type, scope, risky, risk_direction, default_value, min_value, max_value, enum_values) VALUES
  ('i18n.timezone', 'i18n', 'timezone', 'global', false, 'none', '"Europe/Moscow"'::jsonb, NULL, NULL, NULL),
  ('i18n.user_timezone', 'i18n', 'timezone', 'user', false, 'none', 'null'::jsonb, NULL, NULL, NULL)
ON CONFLICT (key) DO UPDATE SET section = EXCLUDED.section, value_type = EXCLUDED.value_type, scope = EXCLUDED.scope,
  risky = EXCLUDED.risky, risk_direction = EXCLUDED.risk_direction, default_value = EXCLUDED.default_value,
  min_value = EXCLUDED.min_value, max_value = EXCLUDED.max_value, enum_values = EXCLUDED.enum_values;

-- Also bring the already-applied seed up to date on existing databases (fresh installs: no-op).
INSERT INTO system_settings (key, section, value_type, scope, risky, risk_direction, default_value, min_value, max_value, enum_values) VALUES
  ('decision.ttl.money', 'decisions', 'duration_s', 'company', true, 'increase', '43200'::jsonb, '900'::jsonb, NULL, NULL),
  ('decision.ttl.code', 'decisions', 'duration_s', 'global', false, 'none', '43200'::jsonb, '900'::jsonb, NULL, NULL),
  ('decision.ttl.constitution', 'decisions', 'duration_s', 'global', false, 'none', '259200'::jsonb, '3600'::jsonb, NULL, NULL),
  ('decision.hot', 'decisions', 'duration_s', 'global', false, 'none', '14400'::jsonb, '0'::jsonb, NULL, NULL),
  ('constitution.wait', 'decisions', 'duration_s', 'global', true, 'decrease', '86400'::jsonb, '0'::jsonb, NULL, NULL),
  ('confirm.two_tap.window', 'confirm', 'duration_s', 'global', true, 'increase', '60'::jsonb, '10'::jsonb, '600'::jsonb, NULL),
  ('confirm.two_tap.scope', 'confirm', 'enum', 'global', true, 'change', '"irreversible"'::jsonb, NULL, NULL, '["irreversible","all_cards"]'::jsonb),
  ('confirm.totp.threshold', 'confirm', 'money_minor', 'company', true, 'increase', '50000000'::jsonb, '0'::jsonb, NULL, NULL),
  ('rule.ttl', 'rules', 'duration_s', 'global', true, 'increase', '7776000'::jsonb, '86400'::jsonb, '31536000'::jsonb, NULL),
  ('rule.remind', 'rules', 'duration_s', 'global', false, 'none', '604800'::jsonb, '0'::jsonb, NULL, NULL),
  ('rule.max_amount', 'rules', 'money_minor', 'company', true, 'increase', '10000000'::jsonb, '0'::jsonb, NULL, NULL),
  ('rule.max_active', 'rights', 'int', 'company', true, 'increase', '5'::jsonb, '0'::jsonb, NULL, NULL),
  ('autonomy.promote.approvals', 'autonomy', 'int', 'global', true, 'decrease', '20'::jsonb, '1'::jsonb, NULL, NULL),
  ('autonomy.promote.l3_days', 'autonomy', 'int', 'global', true, 'decrease', '30'::jsonb, '1'::jsonb, NULL, NULL),
  ('autonomy.demote.rejections', 'autonomy', 'int', 'global', true, 'increase', '3'::jsonb, '1'::jsonb, NULL, NULL),
  ('autonomy.l3.visible', 'autonomy', 'enum', 'global', false, 'none', '"by_rule"'::jsonb, NULL, NULL, '["by_rule","hidden"]'::jsonb),
  ('budget.month', 'money', 'money_minor', 'company', true, 'increase', NULL, '1'::jsonb, NULL, NULL),
  ('spend.single', 'money', 'money_minor', 'company', true, 'increase', '3000000'::jsonb, '0'::jsonb, NULL, NULL),
  ('payments.daily', 'money', 'money_minor', 'global', true, 'increase', '50000000'::jsonb, '0'::jsonb, NULL, NULL),
  ('refund.limit', 'money', 'money_minor', 'company', true, 'increase', '0'::jsonb, '0'::jsonb, NULL, NULL),
  ('discount.limit', 'money', 'bps', 'company', true, 'increase', '0'::jsonb, '0'::jsonb, '10000'::jsonb, NULL),
  ('capital.l1', 'money', 'money_minor', 'global', true, 'increase', '5000000'::jsonb, '0'::jsonb, NULL, NULL),
  ('fund.min', 'money', 'bps', 'global', true, 'decrease', '2000'::jsonb, '0'::jsonb, '10000'::jsonb, NULL),
  ('payout.owner.max', 'money', 'money_minor', 'global', true, 'increase', '100000000'::jsonb, '0'::jsonb, NULL, NULL),
  ('invoice.autolimit', 'money', 'money_minor', 'company', true, 'increase', '50000000'::jsonb, '0'::jsonb, NULL, NULL),
  ('webhook.replay', 'money', 'duration_s', 'global', true, 'decrease', '259200'::jsonb, '3600'::jsonb, NULL, NULL),
  ('ratio.threshold', 'economy', 'bps', 'company', false, 'none', '2500'::jsonb, '0'::jsonb, '10000'::jsonb, NULL),
  ('stoploss.grace', 'economy', 'duration_s', 'company', true, 'increase', '1209600'::jsonb, '0'::jsonb, NULL, NULL),
  ('burn.warn', 'economy', 'bps', 'global', false, 'none', '7500'::jsonb, '0'::jsonb, '10000'::jsonb, NULL),
  ('fx.source', 'currency', 'enum', 'global', false, 'none', '"cbr"'::jsonb, NULL, NULL, '["cbr"]'::jsonb),
  ('fx.coef', 'currency', 'decimal', 'global', true, 'change', '"1"'::jsonb, NULL, NULL, NULL),
  ('fx.refresh', 'currency', 'time_list', 'global', false, 'none', '["08:30"]'::jsonb, NULL, NULL, NULL),
  ('session.web', 'security', 'duration_s', 'global', true, 'increase', '2592000'::jsonb, '3600'::jsonb, NULL, NULL),
  ('session.miniapp', 'security', 'duration_s', 'global', true, 'increase', '43200'::jsonb, '900'::jsonb, '604800'::jsonb, NULL),
  ('login.tg.ttl', 'security', 'duration_s', 'global', true, 'increase', '120'::jsonb, '30'::jsonb, NULL, NULL),
  ('login.attempts', 'security', 'int', 'global', true, 'increase', '5'::jsonb, '1'::jsonb, NULL, NULL),
  ('agent.budget', 'agents', 'money_minor', 'company', true, 'increase', '1500000'::jsonb, '0'::jsonb, NULL, NULL),
  ('heartbeat.interval', 'agents', 'duration_s', 'company', false, 'none', '3600'::jsonb, '60'::jsonb, NULL, NULL),
  ('heartbeat.cap', 'agents', 'money_minor', 'global', true, 'increase', '5000'::jsonb, '0'::jsonb, NULL, NULL),
  ('review.rounds', 'agents', 'int', 'global', false, 'none', '3'::jsonb, '1'::jsonb, NULL, NULL),
  ('hire.temp.max', 'agents', 'money_minor', 'company', true, 'increase', '0'::jsonb, '0'::jsonb, NULL, NULL),
  ('preview.ttl', 'agents', 'duration_s', 'global', false, 'none', '86400'::jsonb, '3600'::jsonb, NULL, NULL),
  ('run.wallclock', 'agents', 'duration_s', 'global', true, 'increase', '1800'::jsonb, '60'::jsonb, NULL, NULL),
  ('digest.times', 'notify', 'time_list', 'global', false, 'none', '["09:00","18:00"]'::jsonb, NULL, NULL, NULL),
  ('quiet.hours', 'notify', 'time_range', 'user', false, 'none', '{"start":"23:00","end":"08:00"}'::jsonb, NULL, NULL, NULL),
  ('runner.parallel', 'subs', 'int', 'global', false, 'none', '3'::jsonb, '1'::jsonb, '16'::jsonb, NULL),
  ('subs.quota.warn', 'subs', 'bps', 'global', false, 'none', '8000'::jsonb, '0'::jsonb, '10000'::jsonb, NULL),
  ('grant.observer.ttl', 'rights', 'duration_s', 'global', true, 'increase', '2592000'::jsonb, '86400'::jsonb, NULL, NULL),
  ('secrets.rotation', 'rights', 'duration_s', 'global', true, 'increase', '7776000'::jsonb, '86400'::jsonb, NULL, NULL),
  ('repo.hosting.default', 'workshop', 'enum', 'company', false, 'none', '"gitflic"'::jsonb, NULL, NULL, '["gitflic","github","gitlab"]'::jsonb),
  ('merge.reviews', 'workshop', 'int', 'company', true, 'decrease', '2'::jsonb, '1'::jsonb, NULL, NULL),
  ('qa.coverage.min', 'workshop', 'bps', 'company', true, 'decrease', '8000'::jsonb, '0'::jsonb, '10000'::jsonb, NULL),
  ('preview.max', 'workshop', 'int', 'global', false, 'none', '3'::jsonb, '1'::jsonb, NULL, NULL),
  ('sales.touch.max', 'sales', 'int', 'company', true, 'increase', '3'::jsonb, '0'::jsonb, NULL, NULL),
  ('sales.quiet', 'sales', 'time_range', 'company', true, 'change', '{"start":"21:00","end":"09:00"}'::jsonb, NULL, NULL, NULL),
  ('sales.daily.max', 'sales', 'int', 'company', true, 'increase', '40'::jsonb, '0'::jsonb, NULL, NULL),
  ('i18n.default', 'i18n', 'locale', 'global', false, 'none', '"ru"'::jsonb, NULL, NULL, NULL),
  ('i18n.enabled', 'i18n', 'locale_list', 'global', false, 'none', '["ru","en"]'::jsonb, NULL, NULL, NULL),
  ('i18n.fallback', 'i18n', 'locale', 'global', false, 'none', '"ru"'::jsonb, NULL, NULL, NULL),
  ('i18n.user_override', 'i18n', 'bool', 'global', false, 'none', 'true'::jsonb, NULL, NULL, NULL),
  ('i18n.locale', 'i18n', 'locale', 'user', false, 'none', NULL, NULL, NULL, NULL),
  ('i18n.editors', 'i18n', 'enum', 'global', true, 'change', '"owner_only"'::jsonb, NULL, NULL, '["owner_only"]'::jsonb),
  ('i18n.timezone', 'i18n', 'timezone', 'global', false, 'none', '"Europe/Moscow"'::jsonb, NULL, NULL, NULL),
  ('i18n.user_timezone', 'i18n', 'timezone', 'user', false, 'none', NULL, NULL, NULL, NULL),
  ('settings.editors', 'system', 'enum', 'global', true, 'change', '"owner_only"'::jsonb, NULL, NULL, '["owner_only"]'::jsonb),
  ('audit.retention', 'system', 'duration_s', 'global', true, 'decrease', '157680000'::jsonb, '31536000'::jsonb, NULL, NULL)
ON CONFLICT (key) DO UPDATE SET section = EXCLUDED.section, value_type = EXCLUDED.value_type, scope = EXCLUDED.scope,
  risky = EXCLUDED.risky, risk_direction = EXCLUDED.risk_direction, default_value = EXCLUDED.default_value,
  min_value = EXCLUDED.min_value, max_value = EXCLUDED.max_value, enum_values = EXCLUDED.enum_values;
