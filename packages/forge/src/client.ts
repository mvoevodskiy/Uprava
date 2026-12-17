/** Shared request helper for the adapters: auth header, timeout, error mapping, call observer. */
import { ForgeError, type ForgeCallObserver, type ForgeErrorCode, type ForgeKind } from './types';
import { HttpTransportError, nodeHttpTransport, type HttpMethod, type HttpResponse, type HttpTransport, type TlsOptions } from './http';

export interface ClientOptions {
  /** REST API root, e.g. https://gitlab.corp:8443/api/v4 or https://api.gitflic.ru. */
  apiUrl: string;
  /** Resolved at call time from a secret reference; never stored. */
  token: () => string | undefined;
  tls?: () => TlsOptions | undefined;
  timeoutMs?: number;
  transport?: HttpTransport;
  onCall?: ForgeCallObserver;
}

export function normaliseApiUrl(u: string): URL {
  let x: URL;
  try { x = new URL(u); } catch { throw new ForgeError('forge.not_configured', 'invalid forge API URL'); }
  if (x.protocol !== 'https:' && x.protocol !== 'http:') throw new ForgeError('forge.not_configured', 'forge API URL must be http(s)');
  if (x.username || x.password || x.search || x.hash) throw new ForgeError('forge.not_configured', 'forge API URL must not carry credentials, query or fragment');
  x.pathname = x.pathname.replace(/\/+$/, '');
  return x;
}

export function statusToCode(status: number): ForgeErrorCode {
  if (status === 401) return 'forge.auth';
  if (status === 403) return 'forge.forbidden';
  if (status === 404) return 'forge.not_found';
  if (status === 409) return 'forge.conflict';
  if (status === 400 || status === 422) return 'forge.validation';
  if (status === 429) return 'forge.rate_limited';
  if (status >= 500) return 'forge.unavailable';
  return 'forge.bad_response';
}

type Query = Record<string, string | number | boolean | undefined>;

export class ForgeClient {
  readonly base: URL;
  constructor(readonly kind: ForgeKind, private readonly o: ClientOptions, private readonly authHeader: (token: string) => [string, string]) {
    this.base = normaliseApiUrl(o.apiUrl);
  }
  get apiUrl(): string { return this.base.toString().replace(/\/+$/, ''); }

  url(path: string, query?: Query): URL {
    const u = new URL(this.base.toString());
    u.pathname = (this.base.pathname + path).replace(/\/{2,}/g, '/');
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== '') u.searchParams.set(k, String(v));
    return u;
  }

  /** Performs the call; maps transport and HTTP errors to ForgeError. Returns parsed JSON (or null for an empty body). */
  async request<T = unknown>(method: HttpMethod, path: string, o: { query?: Query; body?: unknown } = {}): Promise<{ data: T; res: HttpResponse }> {
    const token = this.o.token();
    if (!token) throw new ForgeError('forge.not_configured', 'forge token is not configured (secret reference did not resolve)');
    const [hk, hv] = this.authHeader(token);
    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': 'uprava-forge/0.5', [hk]: hv };
    let body: string | undefined;
    if (o.body !== undefined) { body = JSON.stringify(o.body); headers['content-type'] = 'application/json'; }
    const t0 = Date.now();
    const url = this.url(path, o.query);
    let res: HttpResponse;
    try {
      res = await (this.o.transport ?? nodeHttpTransport)({ method, url, headers, body, timeoutMs: this.o.timeoutMs ?? 20_000, tls: this.o.tls?.() });
    } catch (e) {
      const code: ForgeErrorCode = e instanceof HttpTransportError && e.kind === 'timeout' ? 'forge.timeout' : 'forge.network';
      await this.o.onCall?.({ forge: this.kind, method, path, status: null, success: false, durationMs: Date.now() - t0, errorCode: code });
      throw new ForgeError(code, (e as Error).message, { retryable: true });
    }
    const success = res.status >= 200 && res.status < 300;
    const errorCode = success ? undefined : statusToCode(res.status);
    await this.o.onCall?.({ forge: this.kind, method, path, status: res.status, success, durationMs: Date.now() - t0, ...(errorCode ? { errorCode } : {}) });
    if (!success) throw new ForgeError(errorCode!, forgeMessage(res.body) ?? 'HTTP ' + res.status, { status: res.status, retryable: res.status === 429 || res.status >= 500 });
    if (!res.body.trim()) return { data: null as T, res };
    try { return { data: JSON.parse(res.body) as T, res }; }
    catch { throw new ForgeError('forge.bad_response', 'forge returned non-JSON', { status: res.status }); }
  }
}

/** Short, token-free error text from a forge JSON error body. */
export function forgeMessage(body: string): string | undefined {
  try {
    const j = JSON.parse(body) as Record<string, unknown>;
    const m = j.message ?? j.error ?? j.title ?? j.detail;
    const s = typeof m === 'string' ? m : m !== undefined ? JSON.stringify(m) : undefined;
    return s?.slice(0, 300);
  } catch { return body ? body.slice(0, 200) : undefined; }
}

export const asStr = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : typeof v === 'number' ? String(v) : null);
export const asBool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
export const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
/** owner/name (GitLab allows nested groups: a/b/c). */
export function checkPath(path: string): string {
  if (!/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)+$/.test(path) || path.split('/').some((s) => s === '.' || s === '..')) throw new ForgeError('forge.validation', 'project path must be owner/name');
  return path;
}
export function checkIid(iid: number): number { if (!Number.isSafeInteger(iid) || iid < 1) throw new ForgeError('forge.validation', 'merge request number must be a positive integer'); return iid; }
const DRAFT_RE = /^\s*(\[draft\]|\(draft\)|draft:|wip:|\[wip\])\s*/i;
export const isDraftTitle = (t: string) => DRAFT_RE.test(t);
