import { SETTINGS } from './registry';

const lit = (v: unknown) => (v === null || v === undefined ? 'NULL' : `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`);

/** SQL that seeds system_settings from the registry (db/migrations/002_settings_seed.sql is generated from it). */
export function settingsSeedSql(): string {
  const rows = SETTINGS.map((d) =>
    `  ('${d.key}', '${d.section}', '${d.type}', '${d.scope}', ${d.risky}, '${d.riskDirection}', ${lit(d.default)}, ${lit(d.min)}, ${lit(d.max)}, ${lit(d.enumValues)})`);
  return [
    '-- GENERATED from packages/core/src/settings/registry.ts — do not edit by hand.',
    '-- Regenerate: pnpm gen:seed. Defaults live here as data, not in code branches (Δ8).',
    'SET search_path TO uprava, public;',
    'INSERT INTO system_settings (key, section, value_type, scope, risky, risk_direction, default_value, min_value, max_value, enum_values) VALUES',
    rows.join(',\n'),
    'ON CONFLICT (key) DO UPDATE SET section = EXCLUDED.section, value_type = EXCLUDED.value_type, scope = EXCLUDED.scope,',
    '  risky = EXCLUDED.risky, risk_direction = EXCLUDED.risk_direction, default_value = EXCLUDED.default_value,',
    '  min_value = EXCLUDED.min_value, max_value = EXCLUDED.max_value, enum_values = EXCLUDED.enum_values;',
    '',
  ].join('\n');
}
