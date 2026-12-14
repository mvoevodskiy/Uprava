/**
 * Builds the BankPort from settings (bank.*) with env overrides. Secrets are only references (secret_ref):
 * the token and the mTLS key are resolved at call time and never stored in tables, logs or audit.
 */
import { MockBankAdapter } from './mock';
import { TBankBusinessAdapter } from './tbank-business';
import type { HttpTransport } from './http';
import { BankError, type BankAdapterKind, type BankCallObserver, type BankEnvironment, type BankPort, type PaymentMode } from './types';

export interface BankConfig {
  adapter: BankAdapterKind;
  environment: BankEnvironment;
  paymentMode: PaymentMode;
  baseUrl: string;
  securedBaseUrl: string;
  sandboxUrl: string;
  sandboxSecuredUrl: string;
  tokenRef: string | null;
  mtlsCertRef: string | null;
  mtlsKeyRef: string | null;
  caRef: string | null;
  timeoutMs: number;
  statementPageLimit: number;
}

/** Setting key → BankConfig field. Values come from the settings registry (admin-configurable). */
export const BANK_SETTING_KEYS = {
  adapter: 'bank.adapter', environment: 'bank.environment', paymentMode: 'bank.payment_mode',
  baseUrl: 'bank.tbank.base_url', securedBaseUrl: 'bank.tbank.secured_url', sandboxUrl: 'bank.tbank.sandbox_url', sandboxSecuredUrl: 'bank.tbank.sandbox_secured_url',
  tokenRef: 'bank.tbank.token_ref', mtlsCertRef: 'bank.tbank.mtls_cert_ref', mtlsKeyRef: 'bank.tbank.mtls_key_ref', caRef: 'bank.tbank.ca_ref',
  timeoutS: 'bank.http.timeout', statementPageLimit: 'bank.statement.page_limit',
} as const;

/** Env overrides (deployment-level). UPRAVA_BANK_ADAPTER wins over the setting. */
export function bankConfigFrom(get: (key: string) => unknown, env: Record<string, string | undefined> = {}): BankConfig {
  const str = (k: string) => { const v = get(k); return typeof v === 'string' && v !== '' ? v : null; };
  const pick = <T extends string>(envVal: string | undefined, setting: unknown, allowed: readonly T[], dflt: T): T =>
    (allowed as readonly string[]).includes(envVal ?? '') ? (envVal as T) : (allowed as readonly string[]).includes(String(setting)) ? (setting as T) : dflt;
  const K = BANK_SETTING_KEYS;
  return {
    adapter: pick(env.UPRAVA_BANK_ADAPTER, get(K.adapter), ['mock', 'tbank_business'] as const, 'mock'),
    environment: pick(env.UPRAVA_BANK_ENVIRONMENT, get(K.environment), ['sandbox', 'production'] as const, 'sandbox'),
    paymentMode: pick(env.UPRAVA_BANK_PAYMENT_MODE, get(K.paymentMode), ['draft', 'pay'] as const, 'draft'),
    baseUrl: env.TBANK_BASE_URL ?? str(K.baseUrl) ?? 'https://business.tbank.ru/openapi',
    securedBaseUrl: env.TBANK_SECURED_URL ?? str(K.securedBaseUrl) ?? 'https://secured-openapi.tbank.ru',
    sandboxUrl: env.TBANK_SANDBOX_URL ?? str(K.sandboxUrl) ?? 'https://business.tbank.ru/openapi/sandbox',
    sandboxSecuredUrl: env.TBANK_SANDBOX_SECURED_URL ?? str(K.sandboxSecuredUrl) ?? 'https://business.tbank.ru/openapi/sandbox/secured',
    tokenRef: env.TBANK_TOKEN_REF ?? str(K.tokenRef),
    mtlsCertRef: env.TBANK_MTLS_CERT_REF ?? str(K.mtlsCertRef),
    mtlsKeyRef: env.TBANK_MTLS_KEY_REF ?? str(K.mtlsKeyRef),
    caRef: env.TBANK_CA_REF ?? str(K.caRef),
    timeoutMs: Math.max(1, Number(get(K.timeoutS) ?? 20)) * 1000,
    statementPageLimit: Math.min(5000, Math.max(1, Number(get(K.statementPageLimit) ?? 1000))),
  };
}

export interface BankFactoryDeps {
  resolveSecret: (ref: string) => string | undefined;
  onCall?: BankCallObserver;
  /** Shared mock instance so its state survives between requests. */
  mock?: MockBankAdapter;
  transport?: HttpTransport;
}

export function createBankPort(cfg: BankConfig, deps: BankFactoryDeps): BankPort {
  if (cfg.adapter === 'mock') return deps.mock ?? new MockBankAdapter(cfg.paymentMode, deps.onCall);
  const prod = cfg.environment === 'production';
  if (prod && !cfg.tokenRef) throw new BankError('bank.not_configured', 'bank.tbank.token_ref is required in production', { definitive: true });
  const ref = (r: string | null) => (r ? deps.resolveSecret(r) : undefined);
  return new TBankBusinessAdapter({
    environment: cfg.environment, paymentMode: cfg.paymentMode, timeoutMs: cfg.timeoutMs, statementPageLimit: cfg.statementPageLimit,
    baseUrl: prod ? cfg.baseUrl : cfg.sandboxUrl,
    securedBaseUrl: prod ? cfg.securedBaseUrl : cfg.sandboxSecuredUrl,
    token: () => ref(cfg.tokenRef),
    tls: () => ({ cert: ref(cfg.mtlsCertRef), key: ref(cfg.mtlsKeyRef), ca: ref(cfg.caRef) }),
    onCall: deps.onCall, transport: deps.transport,
  });
}
