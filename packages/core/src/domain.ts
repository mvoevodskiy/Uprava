/** Domain vocabulary of the governance layer (spec v0.4 04 + v0.5 delta). */

export type AutonomyLevel = 'L1' | 'L2' | 'L3';
export const AUTONOMY_LEVELS: readonly AutonomyLevel[] = ['L1', 'L2', 'L3'];

export type RepoHosting = 'gitflic' | 'github' | 'gitlab';
export const REPO_HOSTINGS: readonly RepoHosting[] = ['gitflic', 'github', 'gitlab'];

export type CompanyRole = 'operating' | 'shared';
export type DepartmentScope = 'company' | 'holding';

export type InitiativeType =
  | 'OWNER_DIRECTED' | 'OWNER_SPONSORED_COMMERCIAL' | 'AUTONOMOUS_COMMERCIAL'
  | 'CLIENT_DELIVERY' | 'INTERNAL_CAPABILITY' | 'PARTNER_FUNDED';

export type CardStatus =
  | 'PENDING' | 'AWAITING_SECOND_TAP' | 'APPROVED' | 'REJECTED' | 'RETURNED'
  | 'EXPIRED' | 'CANCELLED' | 'EXECUTED';

export type DecisionChannel = 'web' | 'telegram_bot' | 'telegram_miniapp' | 'system';

export type ActorKind = 'owner' | 'observer' | 'agent' | 'system';
export interface Actor { kind: ActorKind; id: string }

/** Integer kopecks. Ledgers are RUB only [v0.4, 04]. */
export type RubMinor = number;

export interface Company {
  id: string;
  slug: string;
  name: string;
  role: CompanyRole;
  autonomyLevel: AutonomyLevel;
  /** Required by the new-company wizard; no global default (Δ8.6). */
  monthlyBudgetMinor: RubMinor;
}

export interface Repository {
  id: string;
  companyId: string;
  name: string;
  hosting: RepoHosting;
  sshUrl: string;
}

export function assertSshUrl(url: string): void {
  if (!/^(ssh:\/\/|git@)/.test(url)) throw new Error(`git access must use SSH: ${url}`);
}

export function assertMinor(n: number, what = 'amount'): void {
  if (!Number.isSafeInteger(n)) throw new Error(`${what} must be an integer number of minor units`);
}
