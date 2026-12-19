import { serve } from '@hono/node-server';
import { createDockerSandboxExecutor } from './executor';
import { createLlmExecutor, parseRoleModels } from './llm';
import { createRunnerApp } from './server';
import { RunnerStore } from './store';

const env = process.env;
const host = env.RUNNER_HOST ?? '0.0.0.0';
const port = Number(env.RUNNER_PORT ?? 3100);
const workRoot = env.RUNNER_WORK_DIR ?? '/var/lib/uprava-runner/work';
const stateFile = env.RUNNER_STATE_FILE ?? '/var/lib/uprava-runner/state.json';
const secretsFile = env.RUNNER_SECRETS_FILE;
const apiToken = env.RUNNER_API_TOKEN;

const rawDefaultDaily = env.RUNNER_DEFAULT_DAILY_BUDGET_CENTS?.trim();
const defaultDailyBudgetCents = rawDefaultDaily && Number.isFinite(Number(rawDefaultDaily)) && Number(rawDefaultDaily) >= 0
  ? Number(rawDefaultDaily)
  : null;
const store = new RunnerStore(workRoot, stateFile, { defaultDailyBudgetCents, secretsFile });
const sandboxExecutor = createDockerSandboxExecutor({
  image: env.RUNNER_SANDBOX_IMAGE ?? 'node:24-bookworm-slim',
  cpus: env.RUNNER_CPUS ?? '1.5',
  memory: env.RUNNER_MEMORY ?? '2g',
  pidsLimit: Number(env.RUNNER_PIDS ?? 256),
  network: env.RUNNER_SANDBOX_NETWORK ?? 'none',
  holdSeconds: Number(env.RUNNER_SANDBOX_HOLD_SECONDS ?? 0),
  getCompanySecrets: (cid) => store.getCompanySecrets(cid),
});

const llmEnabled = Boolean(env.RUNNER_LLM_API_KEY?.trim());
// Uprava internal LLM proxy: subscription providers (Codex / Grok) are called through the core, secrets never reach the runner.
const upravaApiUrl = env.RUNNER_UPRAVA_API_URL?.trim() || env.UPRAVA_API_URL?.trim();
const llmProxy = upravaApiUrl && apiToken ? { baseUrl: upravaApiUrl, token: apiToken, always: env.RUNNER_LLM_VIA_UPRAVA === '1' } : undefined;
// Internal company API (team / tasks / handoffs) and run cost callbacks use the same Uprava URL and runner bearer.
const internalApi = upravaApiUrl && apiToken ? { baseUrl: upravaApiUrl, token: apiToken } : undefined;
const executor = createLlmExecutor(
  {
    baseUrl: env.RUNNER_LLM_BASE_URL ?? 'https://api.openai.com/v1',
    apiKey: env.RUNNER_LLM_API_KEY,
    model: env.RUNNER_LLM_MODEL ?? 'gpt-4o-mini',
    roleModels: parseRoleModels(env.RUNNER_LLM_ROLE_MODELS),
    inputUsdPer1M: env.RUNNER_LLM_INPUT_USD_PER_1M ? Number(env.RUNNER_LLM_INPUT_USD_PER_1M) : undefined,
    proxy: llmProxy,
    outputUsdPer1M: env.RUNNER_LLM_OUTPUT_USD_PER_1M ? Number(env.RUNNER_LLM_OUTPUT_USD_PER_1M) : undefined,
    maxSteps: env.RUNNER_LLM_MAX_STEPS ? Number(env.RUNNER_LLM_MAX_STEPS) : 35,
    transientRetries: env.RUNNER_LLM_TRANSIENT_RETRIES ? Number(env.RUNNER_LLM_TRANSIENT_RETRIES) : 5,
    internalApi,
    sandboxImage: env.RUNNER_SANDBOX_IMAGE ?? 'node:24-bookworm-slim',
  },
  {
    fallback: sandboxExecutor,
    getAgent: (id) => {
      const a = store.getAgent(id);
      return a ? { role: a.role, name: a.name } : undefined;
    },
    getAgentSkill: (id) => store.activeSkill(id),
    getCompanySecrets: (cid) => store.getCompanySecrets(cid),
    getSharedWorkDir: (cid) => store.ensureCompanySharedDir(cid),
  },
);

const app = createRunnerApp({ store, executor, apiToken });

serve({ fetch: app.fetch, hostname: host, port }, () => {
  console.log(JSON.stringify({
    level: 'info',
    event: 'uprava_runner_started',
    host,
    port,
    workRoot,
    authEnabled: Boolean(apiToken),
    defaultDailyBudgetCents,
    llmEnabled,
    llmProxyEnabled: Boolean(llmProxy),
    internalApiEnabled: Boolean(internalApi),
    llmModel: llmEnabled ? (env.RUNNER_LLM_MODEL ?? 'gpt-4o-mini') : null,
  }));
});
