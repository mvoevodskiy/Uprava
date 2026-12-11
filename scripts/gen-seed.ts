import { writeFileSync } from 'node:fs';
import { settingsSeedSql } from '../packages/core/src/settings/seed';

writeFileSync(new URL('../db/migrations/002_settings_seed.sql', import.meta.url), settingsSeedSql());
console.log('db/migrations/002_settings_seed.sql written');
