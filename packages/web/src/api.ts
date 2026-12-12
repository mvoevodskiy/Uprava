/** Thin client for @uprava/api. Session token lives in localStorage with its expiry (12 h, from the server). */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: Record<string, unknown> = {}) { super(message); }
}
export interface Session { token: string; expiresAt: string; channel: string }
const KEY = 'uprava.session';

export function loadSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Session | null;
    if (!s || new Date(s.expiresAt).getTime() <= Date.now()) { localStorage.removeItem(KEY); return null; }
    return s;
  } catch { return null; }
}
export function saveSession(s: Session | null) { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); }

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(f: () => void) { onUnauthorized = f; }
let currentLocale = 'ru';
export function setApiLocale(l: string) { currentLocale = l; }

export async function api<T = any>(method: string, path: string, body?: unknown, opts: { raw?: string; text?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { 'accept-language': currentLocale };
  const s = loadSession();
  if (s) headers.authorization = `Bearer ${s.token}`;
  let payload: string | undefined;
  if (opts.raw !== undefined) { payload = opts.raw; headers['content-type'] = 'text/plain'; }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  const res = await fetch(path.startsWith('/') ? path : `/api/v1/${path}`, { method, headers, body: payload });
  const text = await res.text();
  let json: any; try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  if (!res.ok) {
    if (res.status === 401 && s) { saveSession(null); onUnauthorized(); }
    const e = json?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'internal', e.message ?? text, e.details ?? {});
  }
  return (opts.text ? text : json) as T;
}
export const get = <T = any>(p: string) => api<T>('GET', p);
