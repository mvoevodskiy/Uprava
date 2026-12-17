import { createHash } from 'node:crypto';
import { chmodSync, chownSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const COMPANY_UID_MIN = 20000;
export const COMPANY_UID_SPAN = 40000; // 20000..59999 inclusive

export const SECRET_KEY_RE = /^[A-Z_][A-Z0-9_]{0,127}$/;

/** Environment keys that cannot be overwritten via company secrets. */
export const RESERVED_SECRET_KEYS = new Set([
  'PATH',
  'HOME',
  'USER',
  'SHELL',
  'PWD',
  'TERM',
  'CI',
  'NODE_OPTIONS',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'DOCKER_HOST',
  'DOCKER_CONFIG',
  'DOCKER_TLS_VERIFY',
  'DOCKER_CERT_PATH',
  'DOCKER_API_VERSION',
  'UPRAVA_RUN_ID',
  'UPRAVA_COMPANY_ID',
  'RUNNER_API_TOKEN',
  'RUNNER_HOST',
  'RUNNER_PORT',
  'RUNNER_WORK_DIR',
  'RUNNER_STATE_FILE',
  'RUNNER_SECRETS_FILE',
]);

/**
 * Deterministic non-root UID/GID per company derived from SHA-256(companyId),
 * mapped into [20000, 59999].
 */
export function companyUidGid(companyId: string): { uid: number; gid: number } {
  const digest = createHash('sha256').update(companyId, 'utf8').digest();
  const num = digest.readUInt32BE(0);
  const id = COMPANY_UID_MIN + (num % COMPANY_UID_SPAN);
  return { uid: id, gid: id };
}

/**
 * Attempts chownSync(path, uid, gid). Succeeds when runner has CAP_CHOWN (e.g. inside the runner container),
 * and returns false on EPERM/EACCES/EINVAL in unprivileged local/test environments.
 */
export function safeChown(path: string, uid: number, gid: number): boolean {
  try {
    chownSync(path, uid, gid);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EPERM' || code === 'EACCES' || code === 'EINVAL') return false;
    throw err;
  }
}

/** Validates a company secret environment variable name. Returns an error message or null when valid. */
export function validateSecretKey(key: string): string | null {
  if (!SECRET_KEY_RE.test(key)) {
    return `invalid secret key "${key}": must match /^[A-Z_][A-Z0-9_]{0,127}$/`;
  }
  if (RESERVED_SECRET_KEYS.has(key)) {
    return `reserved secret key "${key}" is not allowed`;
  }
  return null;
}

const DOCKER_CLI_ALLOWLIST = ['PATH', 'DOCKER_HOST', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH', 'DOCKER_API_VERSION'] as const;

/**
 * Builds a minimal environment for the docker CLI child process: only allowlisted CLI transport
 * variables from the host plus the target company's scoped secrets. Host runner secrets never leak.
 */
export function buildDockerCliEnv(
  companySecrets: Record<string, string>,
  hostEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const k of DOCKER_CLI_ALLOWLIST) {
    if (hostEnv[k] !== undefined) out[k] = hostEnv[k];
  }
  if (!out.PATH) out.PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
  for (const [k, v] of Object.entries(companySecrets)) {
    if (validateSecretKey(k) === null) out[k] = v;
  }
  return out;
}

/**
 * File-backed per-company secret store persisted separately from runner state with strict 0600 permissions.
 * Public listings return key names only; secret values are exposed only internally to executors for that company.
 */
export class CompanySecretStore {
  private readonly data: Record<string, Record<string, string>> = {};

  constructor(private readonly secretsFile: string) {
    mkdirSync(dirname(secretsFile), { recursive: true, mode: 0o700 });
    if (existsSync(secretsFile)) {
      try {
        const parsed = JSON.parse(readFileSync(secretsFile, 'utf8')) as Record<string, Record<string, string>>;
        if (parsed && typeof parsed === 'object') {
          for (const [cid, entries] of Object.entries(parsed)) {
            if (!entries || typeof entries !== 'object') continue;
            const clean: Record<string, string> = {};
            for (const [k, v] of Object.entries(entries)) {
              if (typeof v === 'string' && validateSecretKey(k) === null) clean[k] = v;
            }
            if (Object.keys(clean).length > 0) this.data[cid] = clean;
          }
        }
      } catch {
        // Start with an empty map if the file is unreadable or corrupt.
      }
    }
  }

  private flush(): void {
    const tmp = `${this.secretsFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.secretsFile);
    chmodSync(this.secretsFile, 0o600);
  }

  listKeys(companyId: string): string[] {
    const bucket = this.data[companyId];
    return bucket ? Object.keys(bucket).sort() : [];
  }

  getSecrets(companyId: string): Record<string, string> {
    const bucket = this.data[companyId];
    return bucket ? { ...bucket } : {};
  }

  setSecrets(companyId: string, entries: Record<string, string>): string[] {
    for (const [k, v] of Object.entries(entries)) {
      const err = validateSecretKey(k);
      if (err) throw new Error(err);
      if (typeof v !== 'string') throw new Error(`secret value for "${k}" must be a string`);
    }
    const bucket = (this.data[companyId] ??= {});
    for (const [k, v] of Object.entries(entries)) {
      bucket[k] = v;
    }
    this.flush();
    return Object.keys(bucket).sort();
  }

  deleteSecret(companyId: string, key: string): { deleted: boolean; keys: string[] } {
    const bucket = this.data[companyId];
    if (!bucket || !(key in bucket)) {
      return { deleted: false, keys: this.listKeys(companyId) };
    }
    delete bucket[key];
    if (Object.keys(bucket).length === 0) delete this.data[companyId];
    this.flush();
    return { deleted: true, keys: this.listKeys(companyId) };
  }

  clearSecrets(companyId: string): void {
    if (companyId in this.data) {
      delete this.data[companyId];
      this.flush();
    }
  }
}
