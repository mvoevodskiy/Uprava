import type { RunExecutor } from './executor';
import type { RunnerRun, RunnerStore } from './store';

export interface RecoveryReport {
  recovered: string[];
  abandoned: Array<{ runId: string; reason: string }>;
}

export interface ShutdownReport {
  drained: boolean;
  interruptedRunIds: string[];
}

export interface RunnerLifecycleOptions {
  /** Maximum automatic recovery attempts per run before marking it failed (poison-pill guard). */
  maxRecoveryAttempts?: number;
}

/**
 * Summarizes completed tool calls and steps from previous events so an automatically resumed run
 * can continue idempotently without redoing already-completed side effects.
 */
function buildRecoverySummary(run: RunnerRun): string {
  const tools: string[] = [];
  let steps = 0;
  for (const ev of run.events) {
    if (ev.eventType === 'tool_call' && typeof ev.payload?.tool === 'string') {
      if (!ev.payload.phase || ev.payload.phase === 'call') {
        tools.push(String(ev.payload.tool));
      }
    } else if (ev.eventType === 'llm_step' || ev.eventType === 'step') {
      steps += 1;
    }
  }
  const uniqueTools = [...new Set(tools)];
  const parts: string[] = [];
  if (steps > 0) parts.push(`выполнено шагов: ${steps}`);
  if (uniqueTools.length > 0) parts.push(`вызванные инструменты: ${uniqueTools.join(', ')}`);
  return parts.length > 0 ? parts.join('; ') : 'шаги до прерывания не зафиксированы';
}

export class RunnerLifecycle {
  private readonly maxRecoveryAttempts: number;
  private readonly activeRuns = new Set<string>();
  private readonly interruptedByShutdown = new Set<string>();
  private readonly drainWaiters: Array<() => void> = [];
  private shuttingDown = false;

  constructor(
    private readonly store: RunnerStore,
    private readonly executor: RunExecutor,
    options: RunnerLifecycleOptions = {},
  ) {
    this.maxRecoveryAttempts = Math.max(1, options.maxRecoveryAttempts ?? 3);
  }

  isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  activeRunIds(): string[] {
    return [...this.activeRuns];
  }

  private markInactive(runId: string): void {
    this.activeRuns.delete(runId);
    if (this.activeRuns.size === 0) {
      while (this.drainWaiters.length > 0) {
        const resolve = this.drainWaiters.shift();
        resolve?.();
      }
    }
  }

  /** Dispatches a run through the executor while tracking it for graceful shutdown. */
  dispatchRun(run: RunnerRun): void {
    this.activeRuns.add(run.id);
    this.executor.start(run, {
      onStarted: () => {
        if (this.interruptedByShutdown.has(run.id)) return;
        this.store.setRunStatus(run.id, 'running');
        this.store.appendEvent(run.id, 'started');
      },
      onEvent: (eventType, message, payload) => {
        this.store.appendEvent(run.id, eventType, message, payload);
      },
      onFinished: (summary) => {
        if (this.interruptedByShutdown.has(run.id)) {
          this.markInactive(run.id);
          return;
        }
        this.store.setRunStatus(run.id, 'succeeded');
        this.store.appendEvent(run.id, 'succeeded', summary, { summary });
        this.markInactive(run.id);
      },
      onFailed: (reason, retryable = false) => {
        if (this.interruptedByShutdown.has(run.id)) {
          this.markInactive(run.id);
          return;
        }
        this.store.setRunStatus(run.id, 'failed');
        this.store.appendEvent(run.id, 'failed', reason, { reason, retryable });
        this.markInactive(run.id);
      },
      onCancelled: () => {
        if (this.interruptedByShutdown.has(run.id)) {
          // Preserve running status in persisted state so the next boot automatically resumes the run.
          this.markInactive(run.id);
          return;
        }
        this.store.setRunStatus(run.id, 'cancelled');
        this.store.appendEvent(run.id, 'cancelled', 'cancelled by controller');
        this.markInactive(run.id);
      },
    });
  }

  /**
   * Scans persisted state on startup for runs left in queued/running state (after a crash or SIGTERM)
   * and either automatically resumes them or marks them failed if they cannot safely resume.
   */
  recoverInterruptedRuns(): RecoveryReport {
    const report: RecoveryReport = { recovered: [], abandoned: [] };
    const interrupted = this.store.listInterruptedRuns();
    for (const run of interrupted) {
      if (this.activeRuns.has(run.id)) continue;

      const company = this.store.getCompany(run.companyId);
      const agent = this.store.getAgent(run.agentId);
      if (!company || !agent || agent.status !== 'active') {
        const reason = !company
          ? 'interrupted_company_missing'
          : !agent
            ? 'interrupted_agent_missing'
            : `interrupted_agent_${agent.status}`;
        this.store.setRunStatus(run.id, 'failed');
        this.store.appendEvent(run.id, 'recovery_abandoned', reason, { reason, retryable: false });
        this.store.appendEvent(run.id, 'failed', reason, { reason, retryable: false });
        report.abandoned.push({ runId: run.id, reason });
        continue;
      }

      const attempts = run.recoveryAttempts ?? 0;
      if (attempts >= this.maxRecoveryAttempts) {
        const reason = 'max_recovery_attempts_exceeded';
        this.store.setRunStatus(run.id, 'failed');
        this.store.appendEvent(run.id, 'recovery_abandoned', reason, { reason, attempts, maxRecoveryAttempts: this.maxRecoveryAttempts, retryable: false });
        this.store.appendEvent(run.id, 'failed', reason, { reason, retryable: false });
        report.abandoned.push({ runId: run.id, reason });
        continue;
      }

      const violation = this.store.checkBudget(company, agent);
      if (violation) {
        const reason = 'budget_exceeded';
        this.store.setRunStatus(run.id, 'failed');
        this.store.appendEvent(run.id, 'recovery_abandoned', violation.message, { reason, violation, retryable: false });
        this.store.appendEvent(run.id, 'failed', violation.message, { reason, retryable: false });
        report.abandoned.push({ runId: run.id, reason });
        continue;
      }

      const attemptNo = this.store.incrementRecoveryAttempts(run.id);
      const summary = buildRecoverySummary(run);
      const originalPrompt = typeof run.payload.originalPrompt === 'string'
        ? run.payload.originalPrompt
        : (typeof run.payload.prompt === 'string' ? run.payload.prompt : '');
      const resumeNotice = [
        `[Автоматическое восстановление прогона после перезапуска раннера, попытка ${attemptNo}/${this.maxRecoveryAttempts}]`,
        `Предыдущий прогресс: ${summary}.`,
        'Проверь текущее состояние файлов в рабочем каталоге и продолжи с незавершённого шага, не дублируя уже выполненные действия.',
      ].join('\n');
      const nextPrompt = originalPrompt ? `${resumeNotice}\n\n${originalPrompt}` : resumeNotice;

      this.store.updateRunPayload(run.id, {
        originalPrompt,
        prompt: nextPrompt,
        recoveredAt: new Date().toISOString(),
        recoveryAttempt: attemptNo,
      });
      this.store.setRunStatus(run.id, 'queued');
      this.store.appendEvent(run.id, 'recovery_scheduled', `auto-recovery attempt ${attemptNo}/${this.maxRecoveryAttempts}`, {
        attempt: attemptNo,
        maxRecoveryAttempts: this.maxRecoveryAttempts,
        previousSummary: summary,
      });

      const refreshed = this.store.getRun(run.id)!;
      this.dispatchRun(refreshed);
      report.recovered.push(run.id);
    }
    return report;
  }

  /**
   * Graceful shutdown: stops accepting new runs, waits up to drainTimeoutMs for active runs
   * to complete, and checkpoints any remaining runs for automatic resume on the next boot.
   */
  async shutdown(opts: { drainTimeoutMs?: number; onStopAccepting?: () => Promise<void> | void } = {}): Promise<ShutdownReport> {
    this.shuttingDown = true;
    await opts.onStopAccepting?.();

    const drainTimeoutMs = Math.max(0, opts.drainTimeoutMs ?? 15_000);
    if (this.activeRuns.size > 0 && drainTimeoutMs > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, drainTimeoutMs);
        timer.unref?.();
        this.drainWaiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }

    const remaining = [...this.activeRuns];
    for (const runId of remaining) {
      this.interruptedByShutdown.add(runId);
      this.store.appendEvent(runId, 'shutdown_interrupted', 'runner shutting down; run will resume automatically on next start', {
        willAutoResume: true,
      });
      this.executor.cancel(runId);
    }

    return {
      drained: remaining.length === 0,
      interruptedRunIds: remaining,
    };
  }
}
