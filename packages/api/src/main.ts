/**
 * API server: PGlite (UPRAVA_PGLITE_DIR, default in-memory) or PostgreSQL (DATABASE_URL).
 * Mock T-Bank and MockExecutionAdapter until the owner provides a terminal and picks the execution layer.
 * UPRAVA_DEV_SEED=1 — local development: demo accounts, rich seed data, Mini App sign-in without Telegram.
 * Production (deploy/): DATABASE_URL is the least-privilege runtime role uprava_app; migrations run over
 * DATABASE_MIGRATE_URL (a login that is a member of uprava_owner) with SET ROLE DATABASE_MIGRATE_ROLE, and
 * UPRAVA_MIGRATE_ONLY=1 applies them and exits (the one-shot «migrate» container).
 */
import { createHash, randomBytes } from 'node:crypto';
import { serve } from '@hono/node-server';
import { I18n, MockTBankAdapter } from '@uprava/core';
import { bootstrapHolding, createObserver, createPgDb, createPgliteDb, migrate, seedBaseDictionaries, ensureSkillLibrary, one } from '@uprava/db';
import { MockExecutionAdapter, PaperclipExecutionAdapter, type ExecutionPort } from '@uprava/execution-port';
import { createOpaEvaluator } from '@uprava/opa';
import ru from '../../core/locales/ru.json' with { type: 'json' };
import en from '../../core/locales/en.json' with { type: 'json' };
import { createApp } from './app';
import { createBankProvider } from './bank-provider';
import { createForgeProvider } from './forge-provider';
import { InMemorySecretStore, type Deps } from './context';
import { seedDev } from './dev-seed';
import { logEvent } from './metrics';
import { createTelegramService, telegramConfigFromEnv } from './telegram';
import { HeartbeatScheduler } from './heartbeat';
import { BankReconciliationScheduler, reconciliationConfigFromEnv } from './reconciliation';
import { DigestScheduler } from './digest';
import { SmtpMailer } from './mailer';

const env = process.env;
const devSeed = env.UPRAVA_DEV_SEED === '1';
const ownerPassword = env.UPRAVA_OWNER_PASSWORD ?? (devSeed ? 'owner-dev' : undefined);
const observerPassword = 'observer-dev';

const migrateUrl = env.DATABASE_MIGRATE_URL;
if (migrateUrl || env.UPRAVA_MIGRATE_ONLY === '1') {
  const url = migrateUrl ?? env.DATABASE_URL;
  if (!url) throw new Error('UPRAVA_MIGRATE_ONLY needs DATABASE_MIGRATE_URL or DATABASE_URL');
  // one connection, so SET ROLE holds for every migration and the objects belong to the schema owner
  const mdb = createPgDb(url, 1);
  try {
    const role = env.DATABASE_MIGRATE_ROLE;
    if (role) { if (!/^[a-z_][a-z0-9_]*$/.test(role)) throw new Error('bad DATABASE_MIGRATE_ROLE'); await mdb.exec(`SET ROLE ${role}`); }
    const applied = await migrate(mdb);
    logEvent('info', 'migrations', { applied });
  } finally { await mdb.close(); }
  if (env.UPRAVA_MIGRATE_ONLY === '1') process.exit(0);
}
const db = env.DATABASE_URL ? createPgDb(env.DATABASE_URL, Number(env.DATABASE_POOL_MAX ?? 10)) : await createPgliteDb(env.UPRAVA_PGLITE_DIR);
if (!migrateUrl) await migrate(db, { withRoles: db.kind === 'pglite' });
const secrets = new InMemorySecretStore();
secrets.set('totp:owner', env.UPRAVA_OWNER_TOTP_SECRET ? Buffer.from(env.UPRAVA_OWNER_TOTP_SECRET, 'base64') : randomBytes(20));
const { holdingId, ownerId } = await bootstrapHolding(db, {
  holdingName: env.UPRAVA_HOLDING_NAME ?? 'Вега', ownerName: env.UPRAVA_OWNER_NAME ?? 'Михаил Воеводский',
  ownerTelegramId: env.UPRAVA_OWNER_TG_ID ? Number(env.UPRAVA_OWNER_TG_ID) : undefined, ownerPassword, ownerTotpSecretRef: 'totp:owner',
});
await db.tx((q) => seedBaseDictionaries(q, { ru, en }, ownerId));
// Built-in reusable audit skills (QA, business analysis, technical audit, information security) as holding-wide skills.
await ensureSkillLibrary(db).then((keys) => { if (keys.length) logEvent('info', 'skill_library', { installed: keys }); }).catch((e) => logEvent('warn', 'skill_library', { error: e instanceof Error ? e.message : String(e) }));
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
// Telegram bot channel for decision cards: on when TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET are both set.
const telegram = telegramConfigFromEnv(env);
// Forge tokens / webhook secrets: refs on each repository (env:NAME works out of the box; vault:// refs come from the secret store).
const forge = createForgeProvider({ db, env, secrets });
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
  if (seeded) logEvent('info', 'dev_seed', { created: true });
}

// Autonomous cycle (ROADMAP 3.3): one scheduler shared by the timer and the manual trigger endpoint.
const heartbeat = new HeartbeatScheduler({ db, exec } as Deps, () => new Date());
const reconciliation = new BankReconciliationScheduler({ db, bank, holdingId }, () => new Date(), reconciliationConfigFromEnv(env));

// Outgoing mail (invitations, password resets, delivery checks). Credentials stay in env and are never logged.
const mailer = new SmtpMailer(env.SMTP_URL, env.SMTP_FROM, env.UPRAVA_PUBLIC_URL);
const publicUrl = env.UPRAVA_PUBLIC_URL || undefined;
// Key for sealing user TOTP secrets at rest: UPRAVA_SEAL_KEY, otherwise derived from the owner TOTP secret / owner password
// (stable across restarts of the same deployment). Never logged.
const sealKey = createHash('sha256').update('uprava-totp-seal:' + (env.UPRAVA_SEAL_KEY || env.UPRAVA_OWNER_TOTP_SECRET || env.UPRAVA_OWNER_PASSWORD || 'uprava-dev-seal')).digest();

function makeDeps(d: Deps['dev']): Deps {
  return {
    db, opa: createOpaEvaluator(env), exec, secrets, holdingId, ownerId, dev: d, heartbeat, reconciliation,
    mailer, publicUrl, sealKey,
    llm: {
      runnerToken: env.RUNNER_API_TOKEN || env.PAPERCLIP_API_TOKEN || undefined,
      codexClientVersion: env.UPRAVA_CODEX_CLIENT_VERSION || undefined,
      grokClientVersion: env.UPRAVA_GROK_CLIENT_VERSION || undefined,
    },
    runner: { baseUrl: env.PAPERCLIP_URL ?? env.RUNNER_URL ?? 'http://127.0.0.1:3100', token: env.RUNNER_API_TOKEN || env.PAPERCLIP_API_TOKEN || undefined },
    payments, bank, forge, telegramBotToken: env.TELEGRAM_BOT_TOKEN ?? '', telegram,
    i18n: new I18n({ dictionaries: { ru, en }, enabled: ['ru', 'en'], portalDefault: 'ru', fallback: 'ru', userOverride: true }),
  };
}
const prodDeps = makeDeps(dev);
const app = createApp(prodDeps);
// UPRAVA_HEARTBEAT_SCHEDULER=0 disables the background loop (manual triggers still work).
const heartbeatEnabled = env.UPRAVA_HEARTBEAT_SCHEDULER !== '0';
if (heartbeatEnabled) heartbeat.start(Number(env.UPRAVA_HEARTBEAT_TICK_MS ?? 5000));
reconciliation.start();
// Holding digests at digest.times and critical blocker notifications (ROADMAP 6.3); works without a configured bot.
const digest = new DigestScheduler(prodDeps, () => new Date());
const digestEnabled = env.UPRAVA_DIGEST_SCHEDULER !== '0';
if (digestEnabled) digest.start(Number(env.UPRAVA_DIGEST_TICK_MS ?? 60_000));
// Telegram bot outbox: new cards → owner chat, decided / expired cards → message rewritten without buttons.
let tgTimer: ReturnType<typeof setInterval> | undefined;
if (telegram) {
  const tgSvc = createTelegramService(prodDeps, () => new Date());
  let busy = false;
  tgTimer = setInterval(() => {
    if (busy) return; busy = true;
    tgSvc.dispatch().catch((e) => logEvent('warn', 'telegram_dispatch_failed', { error: e instanceof Error ? e.name : 'error' })).finally(() => { busy = false; });
  }, Math.max(1000, Number(env.TELEGRAM_DISPATCH_INTERVAL_MS ?? 5000)));
  tgTimer.unref();
}
const port = Number(env.PORT ?? 3100);
const server = serve({ fetch: app.fetch, port, hostname: env.HOST ?? '127.0.0.1' });
// docker stop → SIGTERM: stop accepting, let in-flight requests finish, close the pool
let stopping = false;
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => {
  if (stopping) return; stopping = true;
  logEvent('info', 'shutdown', { signal: sig });
  if (tgTimer) clearInterval(tgTimer);
  heartbeat.stop();
  reconciliation.stop();
  digest.stop();
  const force = setTimeout(() => process.exit(1), 10_000); force.unref();
  server.close(() => { void db.close().finally(() => process.exit(0)); });
});
logEvent('info', 'listening', { host: env.HOST ?? '127.0.0.1', port, telegram_bot: !!telegram, heartbeat_scheduler: heartbeatEnabled, db: db.kind, dev_seed: devSeed, metrics_protected: !!(env.UPRAVA_METRICS_TOKEN || env.UPRAVA_METRICS_ALLOW) });
