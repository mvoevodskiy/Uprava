import type { ExecutionPort } from '@uprava/execution-port';
import type { I18n, PaymentProvider, DecisionChannel } from '@uprava/core';
import type { Db } from '@uprava/db';
import type { OpaEvaluator } from '@uprava/opa';
import type { BankProvider } from './bank-provider';
import type { ForgeProvider } from './forge-provider';
import type { TelegramConfig } from './telegram';

/** Secret store port: TOTP secrets etc. are referenced, never stored in tables. */
export interface SecretStore { get(ref: string): Buffer | undefined }
export class InMemorySecretStore implements SecretStore {
  constructor(private readonly m: Map<string, Buffer> = new Map()) {}
  set(ref: string, v: Buffer) { this.m.set(ref, v); }
  get(ref: string) { return this.m.get(ref); }
}

export interface Deps {
  db: Db;
  opa: OpaEvaluator;
  exec: ExecutionPort;
  payments: PaymentProvider;
  /** Bank adapter resolved from settings (mock by default). */
  bank: BankProvider;
  /** Forge adapters (GitFlic / GitLab) per repository, plus the gated merge dispatcher. */
  forge: ForgeProvider;
  secrets: SecretStore;
  i18n: I18n;
  telegramBotToken: string;
  /** Telegram bot channel for decision cards (notifications + inline approve / reject); undefined = off. */
  telegram?: TelegramConfig;
  holdingId: string;
  ownerId: string;
  clock?: () => Date;
  /** Heartbeat scheduler (ROADMAP 3.3); when absent, routes create a private instance without a timer. */
  heartbeat?: import('./heartbeat').HeartbeatScheduler;
  /** Automatic bank reconciliation and budget control scheduler (ROADMAP 4.4). */
  reconciliation?: import('./reconciliation').BankReconciliationScheduler;
  version?: string;
  /** Local development only (UPRAVA_DEV_SEED=1): demo accounts, Mini App sign-in without Telegram, TOTP helper. Never set in production. */
  dev?: { accounts: Array<{ personId: string; displayName: string; role: 'owner' | 'observer'; password: string }>; totpRef?: string };
  /** Outgoing mail (SMTP_URL / SMTP_FROM). */
  mailer?: import('./mailer').Mailer;
  /** Public base URL for links in mail (UPRAVA_PUBLIC_URL). */
  publicUrl?: string;
  /** Key material for sealing user TOTP secrets at rest. */
  sealKey?: Buffer;
  /** LLM subscription runtime: injectable fetch (tests), runner bearer for the internal proxy, client versions. */
  llm?: import('./llm-subscriptions').LlmRuntime;
  /** Runner HTTP endpoint for read-only workspace (artifact) access: PAPERCLIP_URL / RUNNER_URL + runner bearer. */
  runner?: { baseUrl?: string; token?: string; fetch?: typeof fetch; timeoutMs?: number };
}

export interface Actor {
  kind: 'owner' | 'observer' | 'agent';
  /** person id or agent id */
  id: string;
  personId?: string;
  agentId?: string;
  companyId?: string;
  channel: DecisionChannel;
  locale: string;
  /** observers: companies they may read; undefined = all */
  readable?: string[];
  token: string;
  /** RBAC role of a person (owner / director / accountant / auditor). */
  role?: 'owner' | 'director' | 'accountant' | 'auditor';
  /** Set by the RBAC middleware when the role may perform this owner-level operation. */
  delegated?: boolean;
  /** Pre-roles observer limited by company read grants: keeps the old read-only behaviour without role delegation. */
  legacyObserver?: boolean;
}

export type Env = { Variables: { actor: Actor; locale: string } };
