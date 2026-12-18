/** AES-256-GCM sealing of user TOTP secrets at rest. Key: deps.sealKey (derived at startup in main.ts). */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Deps } from './context';

function sealKey(deps: Deps): Buffer { return deps.sealKey ?? createHash('sha256').update('uprava-totp-seal').digest(); }
export function seal(deps: Deps, plain: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', sealKey(deps), iv);
  const enc = Buffer.concat([c.update(plain), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), enc.toString('base64url')].join('.');
}
export function unseal(deps: Deps, sealed: string | null | undefined): Buffer | undefined {
  if (!sealed) return undefined;
  try {
    const [v, iv, tag, data] = sealed.split('.');
    if (v !== 'v1') return undefined;
    const d = createDecipheriv('aes-256-gcm', sealKey(deps), Buffer.from(iv!, 'base64url'));
    d.setAuthTag(Buffer.from(tag!, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(data!, 'base64url')), d.final()]);
  } catch { return undefined; }
}
