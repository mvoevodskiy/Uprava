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
const executor = createLlmExecutor(
  {
    baseUrl: env.RUNNER_LLM_BASE_URL ?? 'https://api.openai.com/v1',
    apiKey: env.RUNNER_LLM_API_KEY,
    model: env.RUNNER_LLM_MODEL ?? 'gpt-4o-mini',
    roleModels: parseRoleModels(env.RUNNER_LLM_ROLE_MODELS),
    inputUsdPer1M: env.RUNNER_LLM_INPUT_USD_PER_1M ? Number(env.RUNNER_LLM_INPUT_USD_PER_1M) : undefined,
    outputUsdPer1M: env.RUNNER_LLM_OUTPUT_USD_PER_1M ? Number(env.RUNNER_LLM_OUTPUT_USD_PER_1M) : undefined,
  },
  {
    fallback: sandboxExecutor,
    getAgent: (id) => {
      const a = store.getAgent(id);
      return a ? { role: a.role, name: a.name } : undefined;
    },
    getCompanySecrets: (cid) => store.getCompanySecrets(cid),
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
    llmModel: llmEnabled ? (env.RUNNER_LLM_MODEL ?? 'gpt-4o-mini') : null,
  }));
});
