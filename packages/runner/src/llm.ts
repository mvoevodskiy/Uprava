import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunCallbacks, RunExecutor } from './executor';
import type { RunnerRun } from './store';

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
  /** Default request timeout in ms (bounded by run wallClockLimitSeconds) */
  timeoutMs?: number;
  /** Injectable fetch implementation for tests */
  fetch?: typeof fetch;
  /**
   * Internal Uprava proxy (POST /api/v1/internal/llm/complete). Subscription credentials (Codex / Grok)
   * stay inside the Uprava core; the runner only sends the prompt and receives the text.
   */
  proxy?: LlmProxyConfig;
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

interface ProxyCompletionResponse {
  text?: string | null;
  model?: string;
  providerId?: string;
  providerType?: string;
  usage?: { inputTokens?: number | null; outputTokens?: number | null; totalTokens?: number | null };
  error?: { code?: string; message?: string };
}

interface ChatCompletionResponse {
  model?: string;
  choices?: Array<{
    message?: { role?: string; content?: string | null };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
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
}

/**
 * OpenAI-compatible HTTP LLM executor with per-role model routing, real token/cost accounting
 * (emitting 'cost' events consumed by RunnerStore budget enforcement), workspace artifact persistence,
 * wall-clock timeout, and immediate Kill Switch cancellation via AbortController.
 *
 * When cfg.apiKey is empty/unset and opts.fallback is provided, delegates cleanly to opts.fallback.
 */
export function createLlmExecutor(cfg: LlmConfig, opts: LlmExecutorOptions = {}): RunExecutor {
  const f = cfg.fetch ?? fetch;
  const baseUrl = cfg.baseUrl.replace(/\/+$/, '');
  const inputUsdPer1M = cfg.inputUsdPer1M ?? 0.15;
  const outputUsdPer1M = cfg.outputUsdPer1M ?? 0.60;
  const defaultTimeoutMs = cfg.timeoutMs ?? 120_000;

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
      const model = (useProxy ? payloadModel : undefined) ?? cfg.roleModels?.[roleKey] ?? cfg.model;
      const prompt = typeof run.payload.prompt === 'string' && run.payload.prompt.trim()
        ? run.payload.prompt.trim()
        : JSON.stringify(run.payload);

      const taskFile = join(run.workDir, '.uprava-task.json');
      writeFileSync(
        taskFile,
        JSON.stringify({ runId: run.id, companyId: run.companyId, agentId: run.agentId, role: roleKey, model, payload: run.payload }, null, 2),
        { mode: 0o640 },
      );

      const wallSec = Math.max(5, Math.min(3600, Number(run.payload.wallClockLimitSeconds ?? Math.ceil(defaultTimeoutMs / 1000))));
      const timeoutMs = Math.min(defaultTimeoutMs, wallSec * 1000);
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
        ].join(' '),
        ...(skillText ? [`Compiled skill instructions (version ${skillRef}${typeof skillTitle === 'string' && skillTitle ? `, ${skillTitle}` : ''}):\n${skillText}`] : []),
      ].join('\n\n');

      void (async () => {
        try {
          const res = useProxy
            ? await f(`${proxy!.baseUrl.replace(/\/+$/, '')}/api/v1/internal/llm/complete`, {
              method: 'POST',
              headers: { 'content-type': 'application/json', authorization: `Bearer ${proxy!.token}` },
              body: JSON.stringify({
                agentId: run.agentId,
                runId: run.id,
                ...(payloadProviderId ? { providerId: payloadProviderId } : {}),
                model,
                messages: [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: prompt },
                ],
              }),
              signal: ac.signal,
            })
            : await f(`${effectiveBaseUrl}/chat/completions`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${effectiveApiKey}`,
            },
            body: JSON.stringify({
              model,
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: prompt },
              ],
            }),
            signal: ac.signal,
          });

          if (entry.cancelled) {
            cb.onCancelled();
            return;
          }

          const rawText = await res.text();
          let data: ChatCompletionResponse = {};
          try { data = JSON.parse(rawText) as ChatCompletionResponse; } catch { /* non-JSON error body */ }

          if (!res.ok) {
            const detail = data.error?.message || rawText.slice(0, 240) || `HTTP ${res.status}`;
            const retryable = res.status === 429 || res.status >= 500;
            cb.onFailed(`LLM gateway error (${res.status}): ${detail}`, retryable);
            return;
          }

          // The Uprava proxy answers { text, model, usage: { inputTokens, outputTokens, totalTokens } }.
          const proxyData = useProxy ? (data as unknown as ProxyCompletionResponse) : undefined;
          const content = (useProxy ? proxyData?.text : data.choices?.[0]?.message?.content)?.trim() ?? '';
          const usedModel = data.model || model;
          const inTok = useProxy ? proxyData?.usage?.inputTokens : data.usage?.prompt_tokens;
          const outTok = useProxy ? proxyData?.usage?.outputTokens : data.usage?.completion_tokens;
          const totTok = useProxy ? proxyData?.usage?.totalTokens : data.usage?.total_tokens;
          const promptTokens = typeof inTok === 'number' ? inTok : Math.ceil((systemPrompt.length + prompt.length) / 4);
          const completionTokens = typeof outTok === 'number' ? outTok : Math.ceil(content.length / 4);
          const totalTokens = typeof totTok === 'number' ? totTok : promptTokens + completionTokens;

          const { usdMicros, costCents } = calculateLlmCost(
            { promptTokens, completionTokens, totalTokens },
            { inputUsdPer1M, outputUsdPer1M },
          );

          const outputFile = join(run.workDir, '.uprava-llm-output.md');
          writeFileSync(outputFile, content + '\n', { mode: 0o640 });

          if (content) cb.onEvent('transcript', content, { model: usedModel });
          cb.onEvent(
            'cost',
            `model=${usedModel} tokens=${promptTokens}+${completionTokens} cost=${costCents}c`,
            {
              costEventId: `ce_${run.id}`,
              model: usedModel,
              inputTokens: promptTokens,
              outputTokens: completionTokens,
              totalTokens,
              usdMicros,
              costCents,
            },
          );
          cb.onFinished(content.slice(0, 400) || 'completed');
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
