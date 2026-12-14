/**
 * Resolves the active BankPort from settings (bank.*) on every use, so an owner-approved switch in admin settings
 * takes effect without a restart. Secrets are looked up by reference at call time: env:NAME → environment,
 * anything else → the secret store. Every bank call is written to the audit log (no secrets in events).
 */
import { BANK_SETTING_KEYS, MockBankAdapter, bankConfigFrom, createBankPort, type BankCallEvent, type BankConfig, type BankPort, type HttpTransport } from '@uprava/bank';
import { appendAudit, getSetting, type Db, type Queryable } from '@uprava/db';
import type { SecretStore } from './context';

export interface BankProvider {
  get(q?: Queryable): Promise<BankPort>;
  config(q?: Queryable): Promise<BankConfig>;
  /** Which secret references currently resolve (never the values). */
  secretsPresent(q?: Queryable): Promise<{ token: boolean; mtls: boolean; ca: boolean }>;
  readonly mock: MockBankAdapter;
}

export function createBankProvider(o: { db: Db; env: Record<string, string | undefined>; secrets: SecretStore; transport?: HttpTransport }): BankProvider {
  const resolve = (ref: string): string | undefined => (ref.startsWith('env:') ? o.env[ref.slice(4)] : o.secrets.get(ref)?.toString('utf8'));
  const onCall = async (e: BankCallEvent) => {
    await appendAudit(o.db, { actorKind: 'system', actorId: 'bank', action: 'bank.call', objectType: 'bank_call', objectId: e.requestId, decision: e.ok ? 'executed' : 'failed', channel: 'system', payload: { ...e } });
  };
  const mock = new MockBankAdapter('draft', onCall);
  const config = async (q: Queryable = o.db): Promise<BankConfig> => {
    const vals: Record<string, unknown> = {};
    for (const k of Object.values(BANK_SETTING_KEYS)) vals[k] = await getSetting(q, k);
    return bankConfigFrom((k) => vals[k], o.env);
  };
  return {
    mock,
    config,
    async get(q) {
      const cfg = await config(q);
      if (cfg.adapter === 'mock') { mock.paymentMode = cfg.paymentMode; return mock; }
      return createBankPort(cfg, { resolveSecret: resolve, onCall, transport: o.transport });
    },
    async secretsPresent(q) {
      const cfg = await config(q);
      const has = (r: string | null) => !!r && !!resolve(r);
      return { token: has(cfg.tokenRef), mtls: has(cfg.mtlsCertRef) && has(cfg.mtlsKeyRef), ca: has(cfg.caRef) };
    },
  };
}
