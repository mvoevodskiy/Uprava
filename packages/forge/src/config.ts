/**
 * Builds a ForgePort for one repository row (per-installation / per-project forge config).
 * Secrets are references only (vault://…, env:…): token, webhook secret / signing token, CA PEM — resolved at call time.
 */
import { GitFlicAdapter, gitflicApiUrl } from './gitflic';
import { GitLabAdapter, gitlabApiUrl } from './gitlab';
import type { HttpTransport } from './http';
import { ForgeError, type ForgeCallObserver, type ForgeHosting, type ForgeKind, type ForgePort } from './types';

/** Hosting value (incl. legacy aliases) → adapter hosting, or null for forges without an adapter (github). */
export function forgeHostingOf(hosting: string): ForgeHosting | null {
  if (hosting === 'gitflic' || hosting === 'gitflic_cloud') return 'gitflic_cloud';
  if (hosting === 'gitflic_self_hosted') return 'gitflic_self_hosted';
  if (hosting === 'gitlab' || hosting === 'gitlab_self_hosted') return 'gitlab_self_hosted';
  return null;
}
export const forgeKindOf = (h: ForgeHosting): ForgeKind => (h === 'gitlab_self_hosted' ? 'gitlab' : 'gitflic');

export interface RepoForgeConfig {
  hosting: string;
  /** Web base URL (https://host[:port][/prefix]); required for self-hosted. */
  baseUrl: string | null;
  /** Optional explicit REST root (reverse proxy / non-standard path). */
  apiUrl: string | null;
  projectPath: string | null;
  tokenRef: string | null;
  caRef: string | null;
}

/** REST root that will be used for this config (no network). */
export function resolveApiUrl(c: Pick<RepoForgeConfig, 'hosting' | 'baseUrl' | 'apiUrl'>): string {
  const h = forgeHostingOf(c.hosting);
  if (!h) throw new ForgeError('forge.unsupported', 'no forge adapter for hosting ' + c.hosting);
  if (c.apiUrl) return c.apiUrl.replace(/\/+$/, '');
  if (h === 'gitlab_self_hosted') {
    if (!c.baseUrl) throw new ForgeError('forge.not_configured', 'GitLab needs a base URL');
    return gitlabApiUrl(c.baseUrl);
  }
  return gitflicApiUrl(h, c.baseUrl);
}

export interface ForgeFactoryDeps {
  resolveSecret: (ref: string) => string | undefined;
  timeoutMs?: number;
  transport?: HttpTransport;
  onCall?: ForgeCallObserver;
}

export function createForgePort(c: RepoForgeConfig, d: ForgeFactoryDeps): ForgePort {
  const h = forgeHostingOf(c.hosting);
  if (!h) throw new ForgeError('forge.unsupported', 'no forge adapter for hosting ' + c.hosting);
  const apiUrl = resolveApiUrl(c);
  const ref = (r: string | null) => (r ? d.resolveSecret(r) : undefined);
  const o = {
    apiUrl, timeoutMs: d.timeoutMs, transport: d.transport, onCall: d.onCall,
    token: () => ref(c.tokenRef),
    tls: () => { const ca = ref(c.caRef); return ca ? { ca } : undefined; },
  };
  if (h === 'gitlab_self_hosted') return new GitLabAdapter(o);
  return new GitFlicAdapter(h, { ...o, ...(c.baseUrl ? { webUrl: c.baseUrl } : {}) });
}

/** What each forge supports (shown in the UI and used by the API). */
export const FORGE_CAPABILITIES = {
  gitflic_cloud: { kind: 'gitflic', defaultApi: 'https://api.gitflic.ru', webhookAuth: ['token', 'allowlist'], mergeShaGuard: 'precheck', draftFlag: false },
  gitflic_self_hosted: { kind: 'gitflic', defaultApi: '<base>/rest-api', webhookAuth: ['token', 'allowlist'], mergeShaGuard: 'precheck', draftFlag: false },
  gitlab_self_hosted: { kind: 'gitlab', defaultApi: '<base>/api/v4', webhookAuth: ['hmac', 'token', 'allowlist'], mergeShaGuard: 'server', draftFlag: true },
} as const;
