/** AES-256-GCM sealing of user TOTP secrets at rest. Key: deps.sealKey (derived at startup in main.ts). */
import type { Deps } from './context';
import { sealKeyOf, sealWithKey, unsealWithKey } from './secret-seal';

export function seal(deps: Deps, plain: Buffer): string { return sealWithKey(sealKeyOf(deps), plain); }
export function unseal(deps: Deps, sealed: string | null | undefined): Buffer | undefined { return unsealWithKey(sealKeyOf(deps), sealed); }
