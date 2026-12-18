/** Shared AES-256-GCM sealing for secrets at rest (TOTP secrets, LLM subscription credentials, auth-flow payloads). */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Deps } from './context';

export function sealKeyOf(deps: Deps): Buffer { return deps.sealKey ?? createHash('sha256').update('uprava-totp-seal').digest(); }

export function sealWithKey(key: Buffer, plain: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(plain), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), enc.toString('base64url')].join('.');
}

export function unsealWithKey(key: Buffer, sealed: string | null | undefined): Buffer | undefined {
  if (!sealed) return undefined;
  try {
    const [v, iv, tag, data] = sealed.split('.');
    if (v !== 'v1') return undefined;
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv!, 'base64url'));
    d.setAuthTag(Buffer.from(tag!, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(data!, 'base64url')), d.final()]);
  } catch { return undefined; }
}

export const sealSecret = (deps: Deps, plain: string): string => sealWithKey(sealKeyOf(deps), Buffer.from(plain, 'utf8'));
export function unsealSecret(deps: Deps, sealed: string | null | undefined): string | undefined {
  return unsealWithKey(sealKeyOf(deps), sealed)?.toString('utf8');
}
export function sealJson(deps: Deps, v: unknown): string { return sealSecret(deps, JSON.stringify(v)); }
export function unsealJson<T>(deps: Deps, sealed: string | null | undefined): T | undefined {
  const s = unsealSecret(deps, sealed);
  if (s === undefined) return undefined;
  try { return JSON.parse(s) as T; } catch { return undefined; }
}
