/**
 * API server: PGlite (UPRAVA_PGLITE_DIR, default in-memory) or PostgreSQL (DATABASE_URL).
 * Mock T-Bank and MockExecutionAdapter until the owner provides a terminal and picks the execution layer.
 * UPRAVA_DEV_SEED=1 — local development: demo accounts, rich seed data, Mini App sign-in without Telegram.
 */
import { randomBytes } from 'node:crypto';
import { serve } from '@hono/node-server';
import { I18n, MockTBankAdapter } from '@uprava/core';
import { bootstrapHolding, createObserver, createPgDb, createPgliteDb, migrate, seedBaseDictionaries, one } from '@uprava/db';
import { MockExecutionAdapter, PaperclipExecutionAdapter, type ExecutionPort } from '@uprava/execution-port';
import { createOpaEvaluator } from '@uprava/opa';
import ru from '../../core/locales/ru.json' with { type: 'json' };
import en from '../../core/locales/en.json' with { type: 'json' };
import { createApp } from './app';
import { createBankProvider } from './bank-provider';
import { InMemorySecretStore, type Deps } from './context';
import { seedDev } from './dev-seed';

const env = process.env;
const devSeed = env.UPRAVA_DEV_SEED === '1';
const ownerPassword = env.UPRAVA_OWNER_PASSWORD ?? (devSeed ? 'owner-dev' : undefined);
const observerPassword = 'observer-dev';

const db = env.DATABASE_URL ? createPgDb(env.DATABASE_URL) : await createPgliteDb(env.UPRAVA_PGLITE_DIR);
await migrate(db, { withRoles: db.kind === 'pglite' });
const secrets = new InMemorySecretStore();
secrets.set('totp:owner', env.UPRAVA_OWNER_TOTP_SECRET ? Buffer.from(env.UPRAVA_OWNER_TOTP_SECRET, 'base64') : randomBytes(20));
const { holdingId, ownerId } = await bootstrapHolding(db, {
  holdingName: env.UPRAVA_HOLDING_NAME ?? 'Вега', ownerName: env.UPRAVA_OWNER_NAME ?? 'Михаил Воеводский',
  ownerTelegramId: env.UPRAVA_OWNER_TG_ID ? Number(env.UPRAVA_OWNER_TG_ID) : undefined, ownerPassword, ownerTotpSecretRef: 'totp:owner',
});
await db.tx((q) => seedBaseDictionaries(q, { ru, en }, ownerId));
// one instance each: the mock execution store and mock T-Bank must survive between the seed app and the server app
// UPRAVA_EXEC_ADAPTER=paperclip → real Paperclip (decision 2026-12-12). The board key comes from the secret store by
// reference (PAPERCLIP_API_TOKEN_REF); the env var PAPERCLIP_API_TOKEN only seeds that store and is never logged.
if (env.PAPERCLIP_API_TOKEN) secrets.set(env.PAPERCLIP_API_TOKEN_REF ?? 'paperclip:board', Buffer.from(env.PAPERCLIP_API_TOKEN));
const exec: ExecutionPort = env.UPRAVA_EXEC_ADAPTER === 'paperclip'
  ? new PaperclipExecutionAdapter({
      baseUrl: env.PAPERCLIP_URL ?? 'http://127.0.0.1:3100', apiTokenRef: env.PAPERCLIP_API_TOKEN_REF ?? 'paperclip:board',
      resolveSecret: (ref) => secrets.get(ref)?.toString(), timeoutMs: Number(env.PAPERCLIP_TIMEOUT_MS ?? 10_000), companyPrefix: env.PAPERCLIP_COMPANY_PREFIX ?? 'uprava:',
    })
  : new MockExecutionAdapter({ now: () => new Date() });
// Bank (T-Bank Business T-API): mock unless settings/env say otherwise. TBANK_TOKEN only seeds the secret store under the
// default reference; the token value is never logged or stored in tables.
if (env.TBANK_TOKEN) secrets.set(env.TBANK_TOKEN_REF ?? 'vault://tbank/business-token', Buffer.from(env.TBANK_TOKEN));
if (env.TBANK_MTLS_CERT_PEM && env.TBANK_MTLS_KEY_PEM) { secrets.set('vault://tbank/mtls-cert', Buffer.from(env.TBANK_MTLS_CERT_PEM)); secrets.set('vault://tbank/mtls-key', Buffer.from(env.TBANK_MTLS_KEY_PEM)); }
const bank = createBankProvider({ db, env, secrets });
const payments = new MockTBankAdapter(env.TBANK_TERMINAL_KEY ?? 'MockTerminal', env.TBANK_PASSWORD ?? 'mock-password');

let dev: Deps['dev'];
if (devSeed) {
  let obs = await one<{ id: string }>(db, `SELECT id FROM people WHERE holding_id = $1 AND NOT is_owner ORDER BY created_at LIMIT 1`, [holdingId]);
  dev = { accounts: [{ personId: ownerId, displayName: 'Михаил Воеводский', role: 'owner', password: ownerPassword! }], totpRef: 'totp:owner' };
  const deps0 = makeDeps(dev);
  const app0 = createApp(deps0);
  const seeded = await seedDev(app0, { ownerId, ownerPassword: ownerPassword! });
  if (!obs) {
    const luch = await one<{ id: string }>(db, `SELECT id FROM companies WHERE slug = 'luch'`);
    obs = await createObserver(db, holdingId, { displayName: 'Анна Ким', password: observerPassword, companyIds: luch ? [luch.id] : [] });
  }
  dev.accounts.push({ personId: obs.id, displayName: 'Анна Ким', role: 'observer', password: observerPassword });
  if (seeded) console.log('dev seed: holding data created');
}

function makeDeps(d: Deps['dev']): Deps {
  return {
    db, opa: createOpaEvaluator(env), exec, secrets, holdingId, ownerId, dev: d,
    payments, bank, telegramBotToken: env.TELEGRAM_BOT_TOKEN ?? '',
    i18n: new I18n({ dictionaries: { ru, en }, enabled: ['ru', 'en'], portalDefault: 'ru', fallback: 'ru', userOverride: true }),
  };
}
const app = createApp(makeDeps(dev));
const port = Number(env.PORT ?? 3100);
serve({ fetch: app.fetch, port, hostname: env.HOST ?? '127.0.0.1' });
console.log(`uprava-api listening on http://${env.HOST ?? '127.0.0.1'}:${port} (db: ${db.kind}${devSeed ? ', dev seed' : ''})`);
