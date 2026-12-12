/**
 * Local dev server: PGlite (UPRAVA_PGLITE_DIR, default in-memory) or PostgreSQL (DATABASE_URL).
 * Mock T-Bank and MockExecutionAdapter until the owner provides a terminal and picks the execution layer.
 */
import { serve } from '@hono/node-server';
import { I18n, MockTBankAdapter } from '@uprava/core';
import { bootstrapHolding, createPgDb, createPgliteDb, migrate } from '@uprava/db';
import { MockExecutionAdapter } from '@uprava/execution-port';
import { createOpaEvaluator } from '@uprava/opa';
import ru from '../../core/locales/ru.json' with { type: 'json' };
import en from '../../core/locales/en.json' with { type: 'json' };
import { createApp } from './app';
import { InMemorySecretStore } from './context';

const env = process.env;
const db = env.DATABASE_URL ? createPgDb(env.DATABASE_URL) : await createPgliteDb(env.UPRAVA_PGLITE_DIR);
await migrate(db, { withRoles: db.kind === 'pglite' });
const { holdingId, ownerId } = await bootstrapHolding(db, {
  holdingName: env.UPRAVA_HOLDING_NAME ?? 'Холдинг', ownerName: env.UPRAVA_OWNER_NAME ?? 'Владелец',
  ownerTelegramId: env.UPRAVA_OWNER_TG_ID ? Number(env.UPRAVA_OWNER_TG_ID) : undefined, ownerPassword: env.UPRAVA_OWNER_PASSWORD,
});
const app = createApp({
  db, opa: createOpaEvaluator(env), exec: new MockExecutionAdapter({ now: () => new Date() }),
  payments: new MockTBankAdapter(env.TBANK_TERMINAL_KEY ?? 'MockTerminal', env.TBANK_PASSWORD ?? 'mock-password'),
  secrets: new InMemorySecretStore(), telegramBotToken: env.TELEGRAM_BOT_TOKEN ?? '',
  i18n: new I18n({ dictionaries: { ru, en }, enabled: ['ru', 'en'], portalDefault: 'ru', fallback: 'ru', userOverride: true }),
  holdingId, ownerId,
});
const port = Number(env.PORT ?? 3100);
serve({ fetch: app.fetch, port, hostname: env.HOST ?? '127.0.0.1' });
console.log(`uprava-api listening on http://${env.HOST ?? '127.0.0.1'}:${port} (db: ${db.kind}, owner: ${ownerId})`);
