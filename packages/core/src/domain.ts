/** Domain vocabulary of the governance layer (spec v0.4 04 + v0.5 delta). */

export type AutonomyLevel = 'L1' | 'L2' | 'L3';
export const AUTONOMY_LEVELS: readonly AutonomyLevel[] = ['L1', 'L2', 'L3'];

/**
 * Git forges (decision 2026-12-12): cloud GitFlic (Uprava itself), GitFlic Self-Hosted (projects),
 * GitLab Self-Hosted (other installations), GitHub. `gitflic` / `gitlab` are kept as legacy aliases
 * of `gitflic_cloud` / `gitlab_self_hosted` so existing rows and clients stay valid.
 */
export type RepoHosting = 'gitflic_cloud' | 'gitflic_self_hosted' | 'gitlab_self_hosted' | 'github' | 'gitflic' | 'gitlab';
export const REPO_HOSTINGS: readonly RepoHosting[] = ['gitflic_cloud', 'gitflic_self_hosted', 'gitlab_self_hosted', 'github', 'gitflic', 'gitlab'];
/** Canonical forge kind for a stored hosting value (legacy aliases resolved). */
export function canonicalForge(h: RepoHosting): Exclude<RepoHosting, 'gitflic' | 'gitlab'> {
  return h === 'gitflic' ? 'gitflic_cloud' : h === 'gitlab' ? 'gitlab_self_hosted' : h;
}
/** Self-hosted forges need a base URL (https://host[:port][/path]) — except the legacy `gitlab` alias. */
export const FORGE_REQUIRES_BASE_URL: readonly RepoHosting[] = ['gitflic_self_hosted', 'gitlab_self_hosted'];
/** Validates a forge base URL; returns the normalised URL (no trailing slash) and its host. */
export function parseForgeBaseUrl(u: string): { url: string; host: string } | null {
  try {
    const x = new URL(u);
    if (x.protocol !== 'https:' && x.protocol !== 'http:') return null;
    if (x.username || x.password || x.search || x.hash) return null;
    return { url: x.toString().replace(/\/+$/, ''), host: x.hostname.toLowerCase() };
  } catch { return null; }
}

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
