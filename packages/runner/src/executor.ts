import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildDockerCliEnv, companyUidGid, safeChown, validateSecretKey } from './isolation';
import type { RunnerRun } from './store';

export interface RunCallbacks {
  onStarted: () => void;
  onEvent: (eventType: string, message?: string, payload?: Record<string, unknown>) => void;
  onFinished: (summary: string) => void;
  onFailed: (reason: string, retryable?: boolean) => void;
  onCancelled: () => void;
}

export interface RunExecutor {
  start(run: RunnerRun, cb: RunCallbacks): void;
  cancel(runId: string): boolean;
}

export interface DockerExecutorConfig {
  image: string;
  cpus?: string;
  memory?: string;
  pidsLimit?: number;
  /** Docker network mode for sandbox containers. Defaults to 'none' (full network isolation). */
  network?: string;
  entrypointCmd?: string[];
  /**
   * Stub sandbox only: keep the container alive this many seconds (bounded by the run wall clock)
   * so a live Kill Switch can be exercised. 0 = exit right away.
   */
  holdSeconds?: number;
  /** Optional provider of scoped per-company secrets injected strictly for run.companyId. */
  getCompanySecrets?: (companyId: string) => Record<string, string>;
}

export interface DockerRunSpec {
  containerName: string;
  uid: number;
  gid: number;
  network: string;
  args: string[];
}

/**
 * Pure builder for hardened per-company docker run arguments:
 *  - deterministic non-root --user <uid>:<gid> per companyId (20000..59999)
 *  - --network=none by default (unless explicitly overridden)
 *  - --read-only, --cap-drop=ALL, --security-opt=no-new-privileges:true
 *  - --cpus, --memory, --pids-limit resource bounds
 *  - mounts strictly <workRoot>/<companyId>/<runId>:/workspace
 *  - forwards only validated company secret keys via "-e KEY" (values come from scoped child env, never argv)
 */
export function buildDockerRunArgs(
  run: Pick<RunnerRun, 'id' | 'companyId' | 'workDir'>,
  cfg: DockerExecutorConfig,
  secretKeys: string[] = [],
): DockerRunSpec {
  const containerName = `uprava-run-${run.id}`.replace(/[^a-zA-Z0-9_.-]/g, '-');
  const { uid, gid } = companyUidGid(run.companyId);
  const network = cfg.network?.trim() || 'none';
  const args = [
    'run', '--rm',
    '--name', containerName,
    '--user', `${uid}:${gid}`,
    '--network', network,
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    '--tmpfs', '/tmp:rw,nosuid,nodev,size=512m',
    '--cpus', cfg.cpus ?? '1.5',
    '--memory', cfg.memory ?? '2g',
    '--pids-limit', String(cfg.pidsLimit ?? 256),
    '-v', `${run.workDir}:/workspace`,
    '-w', '/workspace',
    '-e', 'HOME=/tmp/home',
    '-e', 'CI=true',
    '-e', `UPRAVA_RUN_ID=${run.id}`,
    '-e', `UPRAVA_COMPANY_ID=${run.companyId}`,
  ];

  const validKeys = [...new Set(secretKeys.filter((k) => validateSecretKey(k) === null))].sort();
  for (const key of validKeys) {
    args.push('-e', key);
  }

  args.push(cfg.image);
  const hold = Math.max(0, Math.min(3600, Math.floor(cfg.holdSeconds ?? 0)));
  if (cfg.entrypointCmd) args.push(...cfg.entrypointCmd);
  else if (hold > 0) args.push('sh', '-c', 'echo uprava-sandbox-ready; exec sleep ' + hold);
  else args.push('node', '-e', 'console.log("uprava-sandbox-ready")');

  return { containerName, uid, gid, network, args };
}

/**
 * Executes each agent run inside a hardened throw-away Docker container mounted strictly
 * to the company/run workspace (/workspace), with deterministic per-company UID/GID,
 * network=none isolation by default, scoped per-company secrets, wall-clock timeout,
 * and real SIGTERM/SIGKILL cancel.
 */
export function createDockerSandboxExecutor(cfg: DockerExecutorConfig): RunExecutor {
  const active = new Map<string, { proc: ChildProcess; containerName: string; timer: NodeJS.Timeout; cancelled: boolean }>();
  // Runs stopped by cancel(): kept until the docker client exits so 'close' does not overwrite 'cancelled' with 'failed'.
  const cancelledRuns = new Set<string>();

  const killContainer = (containerName: string) => new Promise<void>((resolve) => {
    // Resolves when the daemon confirms the kill (container is stopped), not merely when the CLI was spawned.
    const k = spawn('docker', ['kill', containerName], { stdio: 'ignore', env: buildDockerCliEnv({}) });
    k.on('close', () => resolve());
    k.on('error', () => resolve());
  });

  return {
    start(run, cb) {
      const companySecrets = cfg.getCompanySecrets?.(run.companyId) ?? {};
      const spec = buildDockerRunArgs(run, cfg, Object.keys(companySecrets));
      const { containerName, uid, gid, args } = spec;

      const taskFile = join(run.workDir, '.uprava-task.json');
      writeFileSync(
        taskFile,
        JSON.stringify({ runId: run.id, companyId: run.companyId, agentId: run.agentId, payload: run.payload }, null, 2),
        { mode: 0o600 },
      );
      chmodSync(taskFile, 0o600);
      safeChown(taskFile, uid, gid);

      const wallSec = Math.max(5, Math.min(3600, Number(run.payload.wallClockLimitSeconds ?? 300)));
      const childEnv = buildDockerCliEnv(companySecrets);

      const proc = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'], env: childEnv });
      cb.onStarted();

      const timer = setTimeout(() => {
        const entry = active.get(run.id);
        if (!entry || entry.cancelled) return;
        void killContainer(containerName).then(() => proc.kill('SIGKILL'));
        active.delete(run.id);
        cb.onFailed(`wall-clock timeout after ${wallSec}s`, true);
      }, wallSec * 1000);

      active.set(run.id, { proc, containerName, timer, cancelled: false });

      let lastLine = '';
      proc.stdout.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8').trim();
        if (!text) return;
        lastLine = text.slice(-400);
        cb.onEvent('transcript', text);
      });
      proc.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8').trim();
        if (!text) return;
        cb.onEvent('transcript', `[stderr] ${text}`);
      });

      proc.on('error', (err) => {
        clearTimeout(timer);
        const entry = active.get(run.id);
        active.delete(run.id);
        if (entry?.cancelled || cancelledRuns.delete(run.id)) return;
        cb.onFailed(`spawn error: ${err.message}`, true);
      });

      proc.on('close', (code) => {
        clearTimeout(timer);
        const entry = active.get(run.id);
        active.delete(run.id);
        if (entry?.cancelled || cancelledRuns.delete(run.id)) {
          cb.onCancelled();
          return;
        }
        if (code === 0) cb.onFinished(lastLine || 'completed');
        else cb.onFailed(`sandbox exited with code ${code ?? 'signal'}`, false);
      });
    },

    cancel(runId) {
      const entry = active.get(runId);
      if (!entry) return false;
      entry.cancelled = true;
      cancelledRuns.add(runId);
      clearTimeout(entry.timer);
      // Wait for the daemon to kill the sandbox container, then stop the attached docker client.
      void killContainer(entry.containerName).then(() => entry.proc.kill('SIGKILL'));
      return true;
    },
  };
}
