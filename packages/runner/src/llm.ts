import { writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { RunCallbacks, RunExecutor } from './executor';
import type { RunnerRun } from './store';
import {
  AGENT_TOOL_DEFINITIONS,
  briefToolArgs,
  ensureSharedWorkspace,
  executeWorkspaceTool,
  INTERNAL_COMPANY_TOOL_DEFINITIONS,
  executeInternalCompanyTool,
  isInternalCompanyTool,
  type InternalCompanyApiConfig,
  type ToolCommandRunner,
} from './tools';

export interface LlmConfig {
  /** OpenAI-compatible base URL, e.g. https://api.openai.com/v1 or local gateway */
  baseUrl: string;
  /** Bearer API key; when empty/unset, createLlmExecutor falls back to the sandbox executor. */
  apiKey?: string;
  /** Default model id, e.g. gpt-4o-mini */
  model: string;
  /** Optional per-role model routing, e.g. { cto: 'claude-3-7-sonnet', cfo: 'gpt-4o' } */
  roleModels?: Record<string, string>;
  /** USD per 1M prompt tokens (default 0.15) */
  inputUsdPer1M?: number;
  /** USD per 1M completion tokens (default 0.60) */
  outputUsdPer1M?: number;
  /** Fallback run wall-clock limit in ms when the run carries no wallClockLimitSeconds (default 120_000). */
  timeoutMs?: number;
  /** Timeout of one HTTP request to the LLM gateway in ms (default 180_000), always capped by the remaining run wall-clock. */
  perRequestTimeoutMs?: number;
  /** Base pause before the first retry of transient gateway failures (500/502/503/504, network errors) in ms (default 2_500); grows exponentially. */
  retryDelayMs?: number;
  /** Retries per LLM call on transient gateway failures (default 2, range 0..2). */
  transientRetries?: number;
  /** Old tool results (read_file / run_command / ...) from previous steps longer than this are compacted in the multi-turn context (default 4_000 chars). */
  toolResultCompactChars?: number;
  /** Maximum tool-calling loop steps per run (default 12, range 1..50). */
  maxSteps?: number;
  /** Docker image for run_command sandbox tool (default node:24-bookworm-slim). */
  sandboxImage?: string;
  /** Enable workspace & sandbox tools in the LLM loop (default true). */
  enableTools?: boolean;
  /** Injectable fetch implementation for tests */
  fetch?: typeof fetch;
  /**
   * Internal Uprava proxy (POST /api/v1/internal/llm/complete). Subscription credentials (Codex / Grok)
   * stay inside the Uprava core; the runner only sends the prompt and receives the text.
   */
  proxy?: LlmProxyConfig;
  /**
   * Uprava internal company API (tasks / handoffs / run cost callbacks). When set, agents get the internal
   * pipeline tools and finished runs report their token usage to POST /api/v1/internal/runs/:runId/cost.
   */
  internalApi?: InternalCompanyApiConfig;
}

export interface LlmProxyConfig {
  /** Uprava core base URL, e.g. http://uprava-api:3000 */
  baseUrl: string;
  /** Shared runner bearer (RUNNER_API_TOKEN; same value as PAPERCLIP_API_TOKEN in core). */
  token: string;
  /** Route every run through the proxy, even when a local key exists (RUNNER_LLM_VIA_UPRAVA=1). */
  always?: boolean;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface CostBreakdown {
  usdMicros: number;
  costCents: number;
}

/** Parses RUNNER_LLM_ROLE_MODELS from either JSON object or "cto=modelA,cfo=modelB". */
export function parseRoleModels(raw: string | undefined): Record<string, string> {
  if (!raw?.trim()) return {};
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && v.trim()) out[k.trim().toLowerCase()] = v.trim();
      }
      return out;
    } catch {
      return {};
    }
  }
  const out: Record<string, string> = {};
  for (const part of trimmed.split(',')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const role = part.slice(0, idx).trim().toLowerCase();
    const model = part.slice(idx + 1).trim();
    if (role && model) out[role] = model;
  }
  return out;
}

/**
 * Exact micro-USD and conservative integer cent calculation for budget gating.
 * 1 USD = 1_000_000 usdMicros = 100 cents (1 cent = 10_000 usdMicros).
 */
export function calculateLlmCost(
  usage: TokenUsage,
  pricing: { inputUsdPer1M: number; outputUsdPer1M: number },
): CostBreakdown {
  const prompt = Math.max(0, usage.promptTokens);
  const completion = Math.max(0, usage.completionTokens);
  const usdMicros = Math.round(prompt * pricing.inputUsdPer1M + completion * pricing.outputUsdPer1M);
  const costCents = usdMicros > 0 ? Math.max(1, Math.ceil(usdMicros / 10_000)) : 0;
  return { usdMicros, costCents };
}

export interface LlmToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export const DEFAULT_TOOL_RESULT_COMPACT_CHARS = 4_000;
const COMPACT_MARK = '\n… [результат инструмента сокращён: ';

/**
 * Context compaction for the multi-turn tool loop: tool results from previous steps (all tool messages except
 * those of the latest assistant turn with tool calls) that exceed `maxChars` are shortened to their beginning
 * and end, so the context sent to the LLM gateway does not keep growing with large read_file / run_command outputs.
 * The latest tool results stay intact. Returns the number of compacted messages.
 */
export function compactOldToolResults(messages: LlmChatMessage[], maxChars = DEFAULT_TOOL_RESULT_COMPACT_CHARS): number {
  let lastAssistantTools = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0) { lastAssistantTools = i; break; }
  }
  if (lastAssistantTools < 0) return 0;
  let compacted = 0;
  const limit = Math.max(500, Math.floor(maxChars));
  for (let i = 0; i < lastAssistantTools; i++) {
    const m = messages[i]!;
    if (m.role !== 'tool' || typeof m.content !== 'string') continue;
    if (m.content.length <= limit || m.content.includes(COMPACT_MARK)) continue;
    const head = Math.floor(limit * 0.75);
    const tail = Math.max(0, limit - head - 200);
    const removed = m.content.length - head - tail;
    m.content = m.content.slice(0, head) + COMPACT_MARK + `${removed} символов пропущено]` + (tail > 0 ? '\n' + m.content.slice(-tail) : '');
    compacted++;
  }
  return compacted;
}

interface LlmChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: LlmToolCall[];
  tool_call_id?: string;
  name?: string;
}

interface ProxyCompletionResponse {
  text?: string | null;
  toolCalls?: LlmToolCall[];
  finishReason?: string | null;
  model?: string;
  providerId?: string;
  providerType?: string;
  usage?: { inputTokens?: number | null; outputTokens?: number | null; totalTokens?: number | null };
  error?: { code?: string; message?: string; status?: number; detail?: string };
}

interface ChatCompletionResponse {
  model?: string;
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: Array<{
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: string | Record<string, unknown> };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
  };
  error?: { message?: string; type?: string };
}

export interface LlmExecutorOptions {
  /** Fallback executor used when apiKey is not configured (e.g. Docker sandbox stub). */
  fallback?: RunExecutor;
  /** Optional lookup for agent role & name so model routing and system prompt reflect the agent. */
  getAgent?: (agentId: string) => { role: string; name: string } | undefined;
  /** Optional lookup of the compiled skill synced to the agent (skills/sync), used when the run carries none. */
  getAgentSkill?: (agentId: string) => { documentVersionId: string; content?: string; title?: string; version?: number } | undefined;
  /** Optional scoped per-company secrets lookup (supports per-company LLM_API_KEY / OPENAI_API_KEY / LLM_BASE_URL). */
  getCompanySecrets?: (companyId: string) => Record<string, string>;
  /** Optional resolver for the shared per-company workspace (<workRoot>/<companyId>/shared). */
  getSharedWorkDir?: (companyId: string) => string;
  /** Injectable command runner for run_command tool (used by unit tests without a Docker daemon). */
  runCommand?: ToolCommandRunner;
  /** Called once per finished run with its token usage (best-effort cost attribution in Uprava). */
  onRunCost?: (report: RunCostReport) => Promise<void>;
}

export interface RunCostReport {
  runId: string;
  execCompanyId: string;
  execAgentId: string;
  model: string;
  inputTokens: number;
  cachedTokens?: number;
  outputTokens: number;
  reasoningTokens?: number;
  usdMicros: number;
  costCents: number;
  status: 'finished' | 'failed' | 'cancelled';
}

/** Best-effort POST of run usage to Uprava; never throws (cost reporting must not fail a run). */
export async function reportRunCostToUprava(api: InternalCompanyApiConfig, report: RunCostReport, timeoutMs = 10_000): Promise<boolean> {
  const f = api.fetch ?? fetch;
  try {
    const res = await f(`${api.baseUrl.replace(/\/+$/, '')}/api/v1/internal/runs/${encodeURIComponent(report.runId)}/cost`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${api.token}` },
      body: JSON.stringify(report),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}

function normalizeDirectToolCalls(raw: ChatCompletionResponse['choices']): LlmToolCall[] {
  const list = raw?.[0]?.message?.tool_calls;
  if (!Array.isArray(list)) return [];
  const out: LlmToolCall[] = [];
  for (let i = 0; i < list.length; i++) {
    const tc = list[i];
    const name = tc?.function?.name;
    if (typeof name !== 'string' || !name.trim()) continue;
    const rawArgs = tc?.function?.arguments;
    const args = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs ?? {});
    out.push({
      id: typeof tc?.id === 'string' && tc.id.trim() ? tc.id : `call_${i}`,
      type: 'function',
      function: { name: name.trim(), arguments: args },
    });
  }
  return out;
}

function resolveSharedDir(run: RunnerRun, opts: LlmExecutorOptions): string {
  if (opts.getSharedWorkDir) {
    return ensureSharedWorkspace(opts.getSharedWorkDir(run.companyId), run.companyId);
  }
  const absWork = resolve(run.workDir);
  const parent = dirname(absWork);
  if (basename(parent) === run.companyId) {
    return ensureSharedWorkspace(join(parent, 'shared'), run.companyId);
  }
  return ensureSharedWorkspace(join(absWork, 'shared'), run.companyId);
}

/**
 * OpenAI-compatible HTTP LLM executor with multi-step tool calling (shared company workspace
 * file tools + isolated Docker sandbox command runner), per-role model routing, real token/cost
 * accounting, wall-clock timeout, and immediate Kill Switch cancellation via AbortController.
 *
 * When cfg.apiKey is empty/unset and opts.fallback is provided, delegates cleanly to opts.fallback.
 */
/** A single LLM gateway request exceeded its own timeout while the run still had wall-clock time left. */
class TransientLlmError extends Error {
  override name = 'TransientLlmError';
}

export function createLlmExecutor(cfg: LlmConfig, opts: LlmExecutorOptions = {}): RunExecutor {
  const f = cfg.fetch ?? fetch;
  const baseUrl = cfg.baseUrl.replace(/\/+$/, '');
  const inputUsdPer1M = cfg.inputUsdPer1M ?? 0.15;
  const outputUsdPer1M = cfg.outputUsdPer1M ?? 0.60;
  const defaultTimeoutMs = cfg.timeoutMs ?? 120_000;
  const defaultMaxSteps = Math.max(1, Math.min(60, Math.floor(cfg.maxSteps ?? 35)));
  const sandboxImage = cfg.sandboxImage ?? 'node:24-bookworm-slim';
  const defaultEnableTools = cfg.enableTools ?? true;
  const internalApi = cfg.internalApi && cfg.internalApi.baseUrl && cfg.internalApi.token ? cfg.internalApi : undefined;

  const active = new Map<string, { ac: AbortController; timer: NodeJS.Timeout; cancelled: boolean; timedOut: boolean }>();

  return {
    start(run: RunnerRun, cb: RunCallbacks) {
      const companySecrets = opts.getCompanySecrets?.(run.companyId) ?? {};
      const effectiveApiKey = (companySecrets.LLM_API_KEY || companySecrets.OPENAI_API_KEY || cfg.apiKey || '').trim();
      const effectiveBaseUrl = (companySecrets.LLM_BASE_URL || baseUrl).replace(/\/+$/, '');
      const proxy = cfg.proxy && cfg.proxy.baseUrl && cfg.proxy.token ? cfg.proxy : undefined;
      const payloadProviderType = typeof run.payload.providerType === 'string' ? run.payload.providerType : undefined;
      const payloadProviderId = typeof run.payload.providerId === 'string' && run.payload.providerId ? run.payload.providerId : undefined;
      const subscriptionProvider = payloadProviderType === 'codex' || payloadProviderType === 'grok_build';
      const useProxy = !!proxy && (proxy.always || subscriptionProvider || !effectiveApiKey);
      if (!effectiveApiKey && !useProxy) {
        if (opts.fallback) {
          opts.fallback.start(run, cb);
          return;
        }
        cb.onStarted();
        cb.onFailed('RUNNER_LLM_API_KEY is not configured and no fallback executor is available', false);
        return;
      }

      const agentInfo = opts.getAgent?.(run.agentId);
      const roleKey = (agentInfo?.role ?? 'agent').toLowerCase();
      const payloadModel = typeof run.payload.model === 'string' && run.payload.model.trim() ? run.payload.model.trim() : undefined;
      const proxyModel = payloadModel ?? cfg.roleModels?.[roleKey];
      const model = useProxy ? (proxyModel ?? '') : (payloadModel ?? cfg.roleModels?.[roleKey] ?? cfg.model);
      const prompt = typeof run.payload.prompt === 'string' && run.payload.prompt.trim()
        ? run.payload.prompt.trim()
        : JSON.stringify(run.payload);
      const maxSteps = typeof run.payload.maxSteps === 'number' && Number.isFinite(run.payload.maxSteps)
        ? Math.max(1, Math.min(60, Math.floor(run.payload.maxSteps)))
        : defaultMaxSteps;
      const toolsEnabled = defaultEnableTools && run.payload.disableTools !== true;

      const taskFile = join(run.workDir, '.uprava-task.json');
      writeFileSync(
        taskFile,
        JSON.stringify({ runId: run.id, companyId: run.companyId, agentId: run.agentId, role: roleKey, model, payload: run.payload }, null, 2),
        { mode: 0o640 },
      );

      // The run wall-clock limit comes from the run itself (global setting run.wallclock); the configured
      // default applies only when the run carries no limit. Upper bound: 3600 s.
      const payloadWall = Number(run.payload.wallClockLimitSeconds);
      const hasPayloadWall = run.payload.wallClockLimitSeconds !== undefined && run.payload.wallClockLimitSeconds !== null && Number.isFinite(payloadWall) && payloadWall > 0;
      const wallSec = Math.max(5, Math.min(3600, hasPayloadWall ? payloadWall : Math.ceil(defaultTimeoutMs / 1000)));
      const timeoutMs = wallSec * 1000;
      const perRequestCapMs = Math.max(1_000, cfg.perRequestTimeoutMs ?? 180_000);
      const retryDelayMs = Math.max(0, cfg.retryDelayMs ?? 2_500);
      const maxTransientRetries = Math.max(0, Math.min(8, Math.floor(cfg.transientRetries ?? 5)));
      const startedAt = Date.now();
      const ac = new AbortController();
      const entry = {
        ac,
        timer: setTimeout(() => {
          entry.timedOut = true;
          ac.abort(new Error('wall-clock timeout'));
        }, timeoutMs),
        cancelled: false,
        timedOut: false,
      };
      active.set(run.id, entry);
      cb.onStarted();

      // Compiled skill: the one sent with the run wins, otherwise the active skill synced to the agent.
      const synced = opts.getAgentSkill?.(run.agentId);
      const payloadSkill = typeof run.payload.compiledSkill === 'string' && run.payload.compiledSkill.trim() ? run.payload.compiledSkill : undefined;
      const skillText = (payloadSkill ?? (synced?.content?.trim() ? synced.content : undefined))?.trim();
      const skillRef = payloadSkill
        ? String(run.payload.documentVersionId ?? 'run') + (typeof run.payload.skillVersion === 'number' ? ` (#${run.payload.skillVersion})` : '')
        : synced ? synced.documentVersionId + (typeof synced.version === 'number' ? ` (#${synced.version})` : '') : '';
      const skillTitle = payloadSkill ? run.payload.skillTitle : synced?.title;
      const systemPrompt = [
        [
          `You are ${agentInfo?.name ?? 'an autonomous agent'} (role: ${roleKey}) operating inside Uprava.`,
          `Company workspace: ${run.companyId}, run: ${run.id}.`,
          'Respond concisely and concretely with actionable results.',
          ...(toolsEnabled && internalApi
            ? ['You also have internal company tools (list_company_team, list_internal_tasks, create_internal_task, update_internal_task, handoff_task, submit_release_candidate) to pass work between employees of your company: designer -> developer -> internal QA -> director. Hand tasks over with handoff_task instead of doing another role\'s job; the director submits the release candidate only after internal QA passed.']
            : []),
          ...(toolsEnabled
            ? ['You have workspace tools (list_files, read_file, write_file, run_command) operating on the shared company workspace /workspace. Use them to inspect artifacts from teammates, write deliverables, and run verification commands/tests inside the isolated Node 24 sandbox.']
            : []),
        ].join(' '),
        ...(skillText ? [`Compiled skill instructions (version ${skillRef}${typeof skillTitle === 'string' && skillTitle ? `, ${skillTitle}` : ''}):\n${skillText}`] : []),
      ].join('\n\n');

      const sharedDir = toolsEnabled ? resolveSharedDir(run, opts) : '';
      const toolDefinitions = toolsEnabled && internalApi ? [...AGENT_TOOL_DEFINITIONS, ...INTERNAL_COMPANY_TOOL_DEFINITIONS] : AGENT_TOOL_DEFINITIONS;
      const touchedFiles = new Set<string>();

      /** Sleep that resolves early when the run is cancelled or hits its wall-clock limit. */
      const sleepUnlessStopped = (ms: number) => new Promise<void>((resolve) => {
        const done = () => { clearTimeout(t); ac.signal.removeEventListener('abort', done); resolve(); };
        const t = setTimeout(done, ms);
        if (ac.signal.aborted) done();
        else ac.signal.addEventListener('abort', done, { once: true });
      });

      type LlmTurn = Awaited<ReturnType<typeof callLlmOnce>>;
      const compactChars = Math.max(500, Math.floor(cfg.toolResultCompactChars ?? DEFAULT_TOOL_RESULT_COMPACT_CHARS));
      /** One LLM call with retries on transient gateway failures (500/502/503/504, network drops, single-request timeout). */
      const callLlm = async (
        messages: LlmChatMessage[],
        optsCall: { withTools: boolean; toolChoice?: 'auto' | 'none' },
      ): Promise<LlmTurn> => {
        let retries = 0;
        const compacted = compactOldToolResults(messages, compactChars);
        if (compacted > 0) {
          cb.onEvent('context_compacted', `Compacted ${compacted} old tool result(s) longer than ${compactChars} chars`, { compacted, limitChars: compactChars });
        }
        for (;;) {
          let turn: LlmTurn | undefined;
          let failure: unknown;
          let transient = false;
          let reason = '';
          try {
            turn = await callLlmOnce(messages, optsCall);
            const toolRejection = useProxy && turn.status === 502 && (turn.upstreamStatus === 400 || /tool/i.test(turn.detail ?? ''));
            // HTTP 500 from the gateway (e.g. lowrouter.ru «Внутренняя ошибка») is treated as transient as well.
            if ((turn.status === 500 || turn.status === 502 || turn.status === 503 || turn.status === 504) && !toolRejection) {
              transient = true;
              reason = `HTTP ${turn.status}`;
            }
          } catch (err) {
            if (entry.cancelled || entry.timedOut || ac.signal.aborted) throw err;
            failure = err;
            transient = true;
            reason = err instanceof TransientLlmError ? err.message : `network error: ${err instanceof Error ? err.message : String(err)}`;
          }
          if (!transient || retries >= maxTransientRetries || entry.cancelled || entry.timedOut) {
            if (turn) return turn;
            throw failure;
          }
          // Retry only while enough wall-clock time remains for the pause and another attempt.
          // Exponential backoff: base, 2×base, 4×base, ... capped at 8×base.
          const delayMs = retryDelayMs * Math.min(8, 2 ** retries);
          const remaining = timeoutMs - (Date.now() - startedAt);
          if (remaining <= delayMs + 1_000) {
            if (turn) return turn;
            throw failure;
          }
          retries++;
          cb.onEvent('llm_retry', `Transient LLM gateway failure (${reason}); retry ${retries}/${maxTransientRetries} in ${Math.round(delayMs / 100) / 10}s`, {
            step: retries,
            reason,
          });
          await sleepUnlessStopped(delayMs);
          if (entry.cancelled || entry.timedOut) {
            if (turn && !entry.cancelled && !entry.timedOut) return turn;
            throw failure ?? new Error(entry.cancelled ? 'cancelled by kill switch' : 'wall-clock timeout');
          }
        }
      };

      const callLlmOnce = async (
        messages: LlmChatMessage[],
        optsCall: { withTools: boolean; toolChoice?: 'auto' | 'none' },
      ): Promise<{
        status: number;
        rawText: string;
        text: string;
        toolCalls: LlmToolCall[];
        usedModel: string;
        promptTokens: number;
        cachedTokens?: number;
        completionTokens: number;
        reasoningTokens?: number;
        totalTokens: number;
        detail?: string;
        upstreamStatus?: number;
      }> => {
        const remainingForRequest = timeoutMs - (Date.now() - startedAt);
        const requestMs = Math.max(1, Math.min(remainingForRequest, perRequestCapMs));
        const reqAc = new AbortController();
        const onRunAbort = () => reqAc.abort(ac.signal.reason);
        if (ac.signal.aborted) reqAc.abort(ac.signal.reason);
        else ac.signal.addEventListener('abort', onRunAbort, { once: true });
        let requestTimedOut = false;
        const reqTimer = setTimeout(() => { requestTimedOut = true; reqAc.abort(new Error('llm request timeout')); }, requestMs);
        let res: Response;
        let rawText: string;
        try {
        res = useProxy
          ? await f(`${proxy!.baseUrl.replace(/\/+$/, '')}/api/v1/internal/llm/complete`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${proxy!.token}` },
            body: JSON.stringify({
              agentId: run.agentId,
              runId: run.id,
              ...(payloadProviderId ? { providerId: payloadProviderId } : {}),
              ...(proxyModel ? { model: proxyModel } : {}),
              messages,
              ...(optsCall.withTools ? { tools: toolDefinitions, toolChoice: optsCall.toolChoice ?? 'auto' } : {}),
            }),
            signal: reqAc.signal,
          })
          : await f(`${effectiveBaseUrl}/chat/completions`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${effectiveApiKey}`,
            },
            body: JSON.stringify({
              model,
              messages,
              ...(optsCall.withTools ? { tools: toolDefinitions, tool_choice: optsCall.toolChoice ?? 'auto' } : {}),
            }),
            signal: reqAc.signal,
          });

        rawText = await res.text();
        } catch (err) {
          if (requestTimedOut && !entry.timedOut && !entry.cancelled && !ac.signal.aborted) {
            throw new TransientLlmError(`request timeout after ${Math.round(requestMs / 1000)}s`);
          }
          throw err;
        } finally {
          clearTimeout(reqTimer);
          ac.signal.removeEventListener('abort', onRunAbort);
        }

        let data: ChatCompletionResponse = {};
        try { data = JSON.parse(rawText) as ChatCompletionResponse; } catch { /* non-JSON error body */ }

        const proxyData = useProxy ? (data as unknown as ProxyCompletionResponse) : undefined;
        if (!res.ok) {
          const errObj = (data as unknown as {
            error?: string | { message?: string; detail?: string; status?: number };
            message?: string;
            details?: { detail?: string; status?: number };
            detail?: string;
            status?: number;
          });
          const errNested = typeof errObj.error === 'object' && errObj.error ? errObj.error : undefined;
          const detail = errObj.details?.detail || errNested?.detail || errNested?.message || errObj.detail || errObj.message || rawText.slice(0, 240) || `HTTP ${res.status}`;
          const upstreamStatus = typeof errObj.details?.status === 'number'
            ? errObj.details.status
            : typeof errNested?.status === 'number'
              ? errNested.status
              : typeof errObj.status === 'number'
                ? errObj.status
                : undefined;
          return {
            status: res.status,
            rawText,
            text: '',
            toolCalls: [],
            usedModel: model,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            detail,
            upstreamStatus,
          };
        }

        const text = (useProxy ? proxyData?.text : data.choices?.[0]?.message?.content)?.trim() ?? '';
        const toolCalls = useProxy
          ? (Array.isArray(proxyData?.toolCalls) ? proxyData!.toolCalls! : [])
          : normalizeDirectToolCalls(data.choices);
        const usedModel = data.model || model;
        const inTok = useProxy ? proxyData?.usage?.inputTokens : data.usage?.prompt_tokens;
        const cacheTok = useProxy ? (proxyData?.usage as { cachedTokens?: number } | undefined)?.cachedTokens : data.usage?.prompt_tokens_details?.cached_tokens;
        const outTok = useProxy ? proxyData?.usage?.outputTokens : data.usage?.completion_tokens;
        const reasonTok = useProxy ? (proxyData?.usage as { reasoningTokens?: number } | undefined)?.reasoningTokens : data.usage?.completion_tokens_details?.reasoning_tokens;
        const totTok = useProxy ? proxyData?.usage?.totalTokens : data.usage?.total_tokens;
        const approxIn = Math.ceil(messages.reduce((n, m) => n + (m.content?.length ?? 0), 0) / 4);
        const approxOut = Math.ceil((text.length + JSON.stringify(toolCalls).length) / 4);
        const promptTokens = typeof inTok === 'number' ? inTok : approxIn;
        const completionTokens = typeof outTok === 'number' ? outTok : approxOut;
        const totalTokens = typeof totTok === 'number' ? totTok : promptTokens + completionTokens;

        return {
          status: res.status,
          rawText,
          text,
          toolCalls,
          usedModel,
          promptTokens,
          cachedTokens: typeof cacheTok === 'number' ? cacheTok : 0,
          completionTokens,
          reasoningTokens: typeof reasonTok === 'number' ? reasonTok : 0,
          totalTokens,
        };
      };

      let totalPromptTokens = 0;
      let totalCachedTokens = 0;
      let totalCompletionTokens = 0;
      let totalReasoningTokens = 0;
      let lastModel = model;
      let endStatus: RunCostReport['status'] = 'failed';
      const reportCost = async () => {
        if (!internalApi && !opts.onRunCost) return;
        if (totalPromptTokens + totalCompletionTokens <= 0) return;
        const cost = calculateLlmCost(
          { promptTokens: totalPromptTokens, completionTokens: totalCompletionTokens, totalTokens: totalPromptTokens + totalCompletionTokens },
          { inputUsdPer1M, outputUsdPer1M },
        );
        const report: RunCostReport = {
          runId: run.id, execCompanyId: run.companyId, execAgentId: run.agentId, model: lastModel,
          inputTokens: totalPromptTokens, cachedTokens: totalCachedTokens, outputTokens: totalCompletionTokens, reasoningTokens: totalReasoningTokens,
          usdMicros: cost.usdMicros, costCents: cost.costCents, status: endStatus,
        };
        try {
          if (opts.onRunCost) await opts.onRunCost(report);
          else if (internalApi) await reportRunCostToUprava(internalApi, report);
        } catch {
          // best-effort: cost reporting never changes the run outcome
        }
      };

      void (async () => {
        try {
          const messages: LlmChatMessage[] = [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: prompt },
          ];

          let toolsActive = toolsEnabled;
          let totalAllTokens = 0;
          let finalText = '';
          let executedSteps = 0;

          for (let step = 1; step <= maxSteps; step++) {
            if (entry.cancelled) {
              cb.onCancelled();
              return;
            }
            if (entry.timedOut) {
              cb.onFailed(`wall-clock timeout after ${Math.round(timeoutMs / 1000)}s`, true);
              return;
            }

            executedSteps = step;
            let turn = await callLlm(messages, { withTools: toolsActive, toolChoice: 'auto' });

            if (entry.cancelled) {
              cb.onCancelled();
              return;
            }

            // Graceful fallback when provider rejects tool definitions.
            const rejectedTools = toolsActive && step === 1 && (
              turn.status === 400
              || (useProxy && turn.status === 502 && (turn.upstreamStatus === 400 || /tool/i.test(turn.detail ?? '')))
            );
            if (rejectedTools) {
              cb.onEvent('tool_fallback', `Provider rejected tools (HTTP ${turn.upstreamStatus ?? turn.status}); retrying without tools`, {
                tool: 'fallback',
                step,
                status: turn.upstreamStatus ?? turn.status,
              });
              toolsActive = false;
              turn = await callLlm(messages, { withTools: false });
              if (entry.cancelled) {
                cb.onCancelled();
                return;
              }
            }

            if (turn.status < 200 || turn.status >= 300) {
              const retryable = turn.status === 429 || turn.status >= 500;
              cb.onFailed(`LLM gateway error (${turn.status}): ${turn.detail ?? 'unknown error'}`, retryable);
              return;
            }

            lastModel = turn.usedModel;
            totalPromptTokens += turn.promptTokens;
            totalCachedTokens += turn.cachedTokens ?? 0;
            totalCompletionTokens += turn.completionTokens;
            totalReasoningTokens += turn.reasoningTokens ?? 0;
            totalAllTokens += turn.totalTokens;

            if (toolsActive && turn.toolCalls.length > 0) {
              messages.push({
                role: 'assistant',
                content: turn.text || null,
                tool_calls: turn.toolCalls,
              });

              for (const tc of turn.toolCalls) {
                if (entry.cancelled) {
                  cb.onCancelled();
                  return;
                }
                if (entry.timedOut) {
                  cb.onFailed(`wall-clock timeout after ${Math.round(timeoutMs / 1000)}s`, true);
                  return;
                }

                let parsedArgs: Record<string, unknown> = {};
                let parseError: string | null = null;
                try {
                  const raw = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
                  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
                    parsedArgs = raw as Record<string, unknown>;
                  } else {
                    parseError = 'Tool arguments must be a JSON object';
                  }
                } catch (e) {
                  parseError = `Invalid JSON arguments: ${e instanceof Error ? e.message : String(e)}`;
                }

                const brief = briefToolArgs(tc.function.name, parsedArgs);
                cb.onEvent('tool_call', `${tc.function.name}(${JSON.stringify(brief)})`, {
                  tool: tc.function.name,
                  step,
                  args: brief,
                  allowed: true,
                });

                const remainingMs = Math.max(1000, timeoutMs - (Date.now() - startedAt));
                const toolRes = parseError
                  ? { success: false, output: `Error: ${parseError}`, summary: 'invalid arguments' }
                  : isInternalCompanyTool(tc.function.name)
                  ? (internalApi
                    ? await executeInternalCompanyTool({ name: tc.function.name, args: parsedArgs, api: internalApi, execCompanyId: run.companyId, execAgentId: run.agentId, runId: run.id, signal: ac.signal })
                    : { success: false, output: `Error: internal company tools are not configured`, summary: 'not configured' })
                  : await executeWorkspaceTool({
                    name: tc.function.name,
                    args: parsedArgs,
                    sharedDir,
                    companyId: run.companyId,
                    runId: run.id,
                    step,
                    sandboxImage,
                    remainingMs,
                    signal: ac.signal,
                    touchedFiles,
                    runCommand: opts.runCommand,
                  });

                if (entry.cancelled) {
                  cb.onCancelled();
                  return;
                }
                if (entry.timedOut) {
                  cb.onFailed(`wall-clock timeout after ${Math.round(timeoutMs / 1000)}s`, true);
                  return;
                }

                cb.onEvent('tool_result', `${tc.function.name}: ${toolRes.summary}`, {
                  tool: tc.function.name,
                  step,
                  success: toolRes.success,
                  summary: toolRes.summary,
                  allowed: true,
                });

                messages.push({
                  role: 'tool',
                  tool_call_id: tc.id,
                  name: tc.function.name,
                  content: toolRes.output,
                });
              }

              if (step === maxSteps) {
                messages.push({
                  role: 'user',
                  content: 'Step limit reached. Provide a concise final summary of the completed work, test results, and files created or updated in /workspace.',
                });
                const summaryTurn = await callLlm(messages, { withTools: true, toolChoice: 'none' });
                if (entry.cancelled) {
                  cb.onCancelled();
                  return;
                }
                if (summaryTurn.status >= 200 && summaryTurn.status < 300) {
                  lastModel = summaryTurn.usedModel;
                  totalPromptTokens += summaryTurn.promptTokens;
                  totalCompletionTokens += summaryTurn.completionTokens;
                  totalAllTokens += summaryTurn.totalTokens;
                  finalText = summaryTurn.text;
                }
                break;
              }
              continue;
            }

            finalText = turn.text;
            break;
          }

          const { usdMicros, costCents } = calculateLlmCost(
            { promptTokens: totalPromptTokens, completionTokens: totalCompletionTokens, totalTokens: totalAllTokens },
            { inputUsdPer1M, outputUsdPer1M },
          );

          const touchedList = [...touchedFiles].sort();
          writeFileSync(join(run.workDir, 'output.txt'), finalText + '\n', { mode: 0o640 });
          writeFileSync(join(run.workDir, '.uprava-llm-output.md'), finalText + '\n', { mode: 0o640 });
          if (touchedList.length > 0) {
            writeFileSync(join(run.workDir, '.uprava-touched-files.json'), JSON.stringify(touchedList, null, 2) + '\n', { mode: 0o640 });
          }

          if (finalText) {
            cb.onEvent('transcript', finalText, {
              model: lastModel,
              steps: executedSteps,
              ...(touchedList.length > 0 ? { touchedFiles: touchedList } : {}),
            });
          }
          cb.onEvent(
            'cost',
            `model=${lastModel} steps=${executedSteps} tokens=${totalPromptTokens}+${totalCompletionTokens} cost=${costCents}c`,
            {
              costEventId: `ce_${run.id}`,
              model: lastModel,
              inputTokens: totalPromptTokens,
              outputTokens: totalCompletionTokens,
              totalTokens: totalAllTokens,
              usdMicros,
              costCents,
              steps: executedSteps,
            },
          );
          endStatus = 'finished';
          cb.onFinished(finalText.slice(0, 400) || 'completed');
        } catch (err) {
          if (entry.cancelled) {
            cb.onCancelled();
            return;
          }
          if (entry.timedOut) {
            cb.onFailed(`wall-clock timeout after ${Math.round(timeoutMs / 1000)}s`, true);
            return;
          }
          const msg = err instanceof Error ? err.message : String(err);
          cb.onFailed(`LLM request failed: ${msg}`, true);
        } finally {
          clearTimeout(entry.timer);
          active.delete(run.id);
          if (entry.cancelled) endStatus = 'cancelled';
          await reportCost();
        }
      })();
    },

    cancel(runId: string): boolean {
      const entry = active.get(runId);
      if (entry) {
        entry.cancelled = true;
        clearTimeout(entry.timer);
        entry.ac.abort(new Error('cancelled by kill switch'));
        return true;
      }
      if (opts.fallback) return opts.fallback.cancel(runId);
      return false;
    },
  };
}
