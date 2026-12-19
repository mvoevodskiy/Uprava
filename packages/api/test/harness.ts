import { createHmac } from 'node:crypto';
import { I18n, MockTBankAdapter, totp } from '@uprava/core';
import { bootstrapHolding, createPgliteDb, migrate, createObserver, type Db } from '@uprava/db';
import { MockExecutionAdapter } from '@uprava/execution-port';
import { CliOpaEvaluator } from '@uprava/opa';
import ru from '../../core/locales/ru.json';
import en from '../../core/locales/en.json';
import { createApp } from '../src/app';
import { InMemorySecretStore } from '../src/context';
import { createBankProvider } from '../src/bank-provider';
import type { HttpTransport } from '@uprava/bank';
import type { HttpTransport as ForgeTransport } from '@uprava/forge';
import { createForgeProvider } from '../src/forge-provider';
import type { TelegramConfig } from '../src/telegram';

export const BOT = '7000000001:TEST-bot-token';
export const OWNER_TG = 4242;
export const OBSERVER_TG = 5151;
export const TOTP_SECRET = Buffer.from('uprava-owner-totp-secret-20bytes');

export async function makeHarness(opts: { bankTransport?: HttpTransport; forgeTransport?: ForgeTransport; forgeEnv?: Record<string, string>; telegram?: TelegramConfig; keepRunsActive?: boolean; mailer?: import('../src/mailer').Mailer; publicUrl?: string; llm?: import('../src/llm-subscriptions').LlmRuntime; runner?: import('../src/context').Deps['runner'] } = {}) {
  const db: Db = await createPgliteDb();
  await migrate(db, { withRoles: true });
  // UPRAVA_TEST_DB_ROLE=uprava_app runs the whole API as the least-privilege runtime role, as in production (deploy/).
  const role = process.env.UPRAVA_TEST_DB_ROLE;
  if (role) { if (!/^uprava_[a-z]+$/.test(role)) throw new Error('bad UPRAVA_TEST_DB_ROLE'); await db.exec(`SET ROLE ${role}`); }
  const { holdingId, ownerId } = await bootstrapHolding(db, { holdingName: 'Вега', ownerName: 'Михаил', ownerTelegramId: OWNER_TG, ownerPassword: 'owner-pass-1', ownerTotpSecretRef: 'totp:owner' });
  const secrets = new InMemorySecretStore();
  secrets.set('totp:owner', TOTP_SECRET);
  let offsetMs = 0;
  const clock = () => new Date(Date.now() + offsetMs);
  const bank = new MockTBankAdapter('TestTerminal', 'tbank-secret');
  const exec = new MockExecutionAdapter({ now: clock, keepRunsActive: opts.keepRunsActive });
  const bankEnv: Record<string, string | undefined> = {};
  const bankProvider = createBankProvider({ db, env: bankEnv, secrets, transport: opts.bankTransport });
  const forgeProvider = createForgeProvider({ db, env: { ...(opts.forgeEnv ?? {}) }, secrets, transport: opts.forgeTransport });
  const app = createApp({
    db, opa: new CliOpaEvaluator(), exec, payments: bank, bank: bankProvider, forge: forgeProvider, secrets, telegramBotToken: BOT, telegram: opts.telegram,
    i18n: new I18n({ dictionaries: { ru, en }, enabled: ['ru', 'en'], portalDefault: 'ru', fallback: 'ru', userOverride: true }),
    holdingId, ownerId, clock, mailer: opts.mailer, publicUrl: opts.publicUrl, llm: opts.llm, runner: opts.runner,
  });

  async function call(method: string, path: string, opts: { token?: string; body?: unknown; raw?: string; headers?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    let payload: string | undefined;
    if (opts.raw !== undefined) payload = opts.raw;
    else if (opts.body !== undefined) { payload = JSON.stringify(opts.body); headers['content-type'] = 'application/json'; }
    const res = await app.request(path, { method, headers, body: payload });
    const text = await res.text();
    let json: any;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, json, text, headers: res.headers };
  }

  function initData(tgId: number, authDate = Math.floor(clock().getTime() / 1000)) {
    const fields: Record<string, string> = { auth_date: String(authDate), query_id: 'AAE-test', user: JSON.stringify({ id: tgId, first_name: 'T' }) };
    const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join('\n');
    const key = createHmac('sha256', 'WebAppData').update(BOT).digest();
    const hash = createHmac('sha256', key).update(check).digest('hex');
    return new URLSearchParams({ ...fields, hash }).toString();
  }

  const ownerWeb = async () => (await call('POST', '/api/v1/auth/login', { body: { personId: ownerId, password: 'owner-pass-1' } })).json.token as string;
  const ownerMiniApp = async () => (await call('POST', '/api/v1/auth/telegram', { body: { initData: initData(OWNER_TG) } })).json.token as string;
  const totpNow = () => totp(TOTP_SECRET, clock());

  return {
    db, app, call, initData, bankEnv, bankProvider, bankMock: bankProvider.mock, secrets, ownerWeb, ownerMiniApp, totpNow, bank, exec, holdingId, ownerId,
    shift: (ms: number) => { offsetMs += ms; },
    async observer(companyIds: string[]) {
      await createObserver(db, holdingId, { displayName: 'Анна Ким', telegramUserId: OBSERVER_TG, companyIds });
      return (await call('POST', '/api/v1/auth/telegram', { body: { initData: initData(OBSERVER_TG) } })).json.token as string;
    },
  };
}
export type Harness = Awaited<ReturnType<typeof makeHarness>>;
