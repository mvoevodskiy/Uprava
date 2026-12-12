/**
 * OPA evaluator — strictly default deny. Any error, timeout, non-object or missing result
 * yields a deny decision with reason `opa_unavailable` ("при сбое закрывается решение OPA" [v0.4, 05]).
 * Backends: OPA HTTP server (OPA_URL) or the `opa` CLI (OPA_BIN, /workspace/uprava/tools/opa, PATH).
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export interface OpaDecision {
  allow: boolean;
  require_card: boolean;
  reasons: string[];
  /** raw result object (e.g. raises_risk for settings) */
  raw: Record<string, unknown>;
  decisionId: string;
  backend: 'cli' | 'http' | 'none';
}

export interface OpaEvaluator {
  evaluate(path: string, input: unknown): Promise<OpaDecision>;
}

export const POLICIES_DIR = fileURLToPath(new URL('../../../opa/policies/', import.meta.url));

const deny = (reason: string, backend: OpaDecision['backend'], decisionId: string = randomUUID()): OpaDecision =>
  ({ allow: false, require_card: false, reasons: [reason], raw: {}, decisionId, backend });

function normalise(v: unknown, backend: OpaDecision['backend'], decisionId: string): OpaDecision {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return deny('opa_unavailable', backend, decisionId);
  const o = v as Record<string, unknown>;
  const allowRaw = o.allow ?? o.accept;
  const reasons = Array.isArray(o.reasons) ? o.reasons.map(String) : [];
  return {
    allow: allowRaw === true && reasons.length === 0,
    require_card: o.require_card === true,
    reasons,
    raw: o,
    decisionId,
    backend,
  };
}

const pathOk = (p: string) => /^[a-z_][a-z0-9_]*(\/[a-z_][a-z0-9_]*)+$/.test(p);

export function resolveOpaBin(): string | undefined {
  const candidates = [process.env.OPA_BIN, '/workspace/uprava/tools/opa'].filter(Boolean) as string[];
  for (const c of candidates) if (existsSync(c)) return c;
  for (const dir of (process.env.PATH ?? '').split(':')) if (dir && existsSync(`${dir}/opa`)) return `${dir}/opa`;
  return undefined;
}

export class CliOpaEvaluator implements OpaEvaluator {
  constructor(private readonly bin: string | undefined = resolveOpaBin(), private readonly policiesDir = POLICIES_DIR, private readonly timeoutMs = 5000) {}

  evaluate(path: string, input: unknown): Promise<OpaDecision> {
    const decisionId = randomUUID();
    if (!this.bin || !pathOk(path)) return Promise.resolve(deny('opa_unavailable', 'cli', decisionId));
    const query = `data.${path.replace(/\//g, '.')}`;
    return new Promise((resolve) => {
      let out = '';
      let done = false;
      const finish = (d: OpaDecision) => { if (!done) { done = true; resolve(d); } };
      const child = spawn(this.bin!, ['eval', '--format=json', '--stdin-input', '-d', this.policiesDir, query], { stdio: ['pipe', 'pipe', 'pipe'] });
      const timer = setTimeout(() => { child.kill('SIGKILL'); finish(deny('opa_timeout', 'cli', decisionId)); }, this.timeoutMs);
      child.stdout.on('data', (b) => { out += b; });
      child.on('error', () => { clearTimeout(timer); finish(deny('opa_unavailable', 'cli', decisionId)); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) return finish(deny('opa_unavailable', 'cli', decisionId));
        try {
          const v = JSON.parse(out)?.result?.[0]?.expressions?.[0]?.value;
          finish(normalise(v, 'cli', decisionId));
        } catch {
          finish(deny('opa_unavailable', 'cli', decisionId));
        }
      });
      child.stdin.end(JSON.stringify(input ?? {}));
    });
  }
}

export class HttpOpaEvaluator implements OpaEvaluator {
  constructor(private readonly baseUrl: string, private readonly timeoutMs = 2000, private readonly fetchFn: typeof fetch = fetch) {}

  async evaluate(path: string, input: unknown): Promise<OpaDecision> {
    const decisionId = randomUUID();
    if (!pathOk(path)) return deny('opa_unavailable', 'http', decisionId);
    try {
      const res = await this.fetchFn(`${this.baseUrl.replace(/\/$/, '')}/v1/data/${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input }), signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) return deny('opa_unavailable', 'http', decisionId);
      const body = (await res.json()) as { result?: unknown; decision_id?: string };
      return normalise(body.result, 'http', body.decision_id ?? decisionId);
    } catch (e) {
      return deny((e as Error).name === 'TimeoutError' ? 'opa_timeout' : 'opa_unavailable', 'http', decisionId);
    }
  }
}

/** Always denies — used when no backend is configured. */
export class DenyAllEvaluator implements OpaEvaluator {
  async evaluate(): Promise<OpaDecision> { return deny('opa_unavailable', 'none'); }
}

export function createOpaEvaluator(env: NodeJS.ProcessEnv = process.env): OpaEvaluator {
  if (env.OPA_URL) return new HttpOpaEvaluator(env.OPA_URL);
  const bin = resolveOpaBin();
  return bin ? new CliOpaEvaluator(bin) : new DenyAllEvaluator();
}
