import { spawn, type ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
  network?: string;
  entrypointCmd?: string[];
}

/**
 * Executes each agent run inside a hardened throw-away Docker container mounted strictly
 * to the company/run workspace (/work), with wall-clock timeout and real SIGTERM/SIGKILL cancel.
 */
export function createDockerSandboxExecutor(cfg: DockerExecutorConfig): RunExecutor {
  const active = new Map<string, { proc: ChildProcess; containerName: string; timer: NodeJS.Timeout; cancelled: boolean }>();

  return {
    start(run, cb) {
      const containerName = `uprava-run-${run.id}`.replace(/[^a-zA-Z0-9_.-]/g, '-');
      const taskFile = join(run.workDir, '.uprava-task.json');
      writeFileSync(taskFile, JSON.stringify({ runId: run.id, companyId: run.companyId, agentId: run.agentId, payload: run.payload }, null, 2), { mode: 0o640 });

      const wallSec = Math.max(5, Math.min(3600, Number(run.payload.wallClockLimitSeconds ?? 300)));
      const args = [
        'run', '--rm',
        '--name', containerName,
        '--read-only',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges:true',
        '--tmpfs', '/tmp:rw,nosuid,nodev,size=512m',
        '--cpus', cfg.cpus ?? '1.5',
        '--memory', cfg.memory ?? '2g',
        '--pids-limit', String(cfg.pidsLimit ?? 256),
        '-v', `${run.workDir}:/work`,
        '-w', '/work',
        '-e', 'HOME=/tmp/home',
        '-e', 'CI=true',
        '-e', `UPRAVA_RUN_ID=${run.id}`,
        '-e', `UPRAVA_COMPANY_ID=${run.companyId}`,
      ];
      if (cfg.network) args.push('--network', cfg.network);
      args.push(cfg.image);
      args.push(...(cfg.entrypointCmd ?? ['node', '-e', 'console.log("uprava-sandbox-ready")']));

      const proc = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      cb.onStarted();

      const timer = setTimeout(() => {
        const entry = active.get(run.id);
        if (!entry || entry.cancelled) return;
        spawn('docker', ['kill', containerName], { stdio: 'ignore' });
        proc.kill('SIGKILL');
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
        if (entry?.cancelled) return;
        cb.onFailed(`spawn error: ${err.message}`, true);
      });

      proc.on('close', (code) => {
        clearTimeout(timer);
        const entry = active.get(run.id);
        active.delete(run.id);
        if (entry?.cancelled) return;
        if (code === 0) cb.onFinished(lastLine || 'completed');
        else cb.onFailed(`sandbox exited with code ${code ?? 'signal'}`, false);
      });
    },

    cancel(runId) {
      const entry = active.get(runId);
      if (!entry) return false;
      entry.cancelled = true;
      clearTimeout(entry.timer);
      active.delete(runId);
      spawn('docker', ['kill', entry.containerName], { stdio: 'ignore' });
      entry.proc.kill('SIGKILL');
      return true;
    },
  };
}
