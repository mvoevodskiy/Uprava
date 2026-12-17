import { serve } from '@hono/node-server';
import { createDockerSandboxExecutor } from './executor';
import { createRunnerApp } from './server';
import { RunnerStore } from './store';

const env = process.env;
const host = env.RUNNER_HOST ?? '0.0.0.0';
const port = Number(env.RUNNER_PORT ?? 3100);
const workRoot = env.RUNNER_WORK_DIR ?? '/var/lib/uprava-runner/work';
const stateFile = env.RUNNER_STATE_FILE ?? '/var/lib/uprava-runner/state.json';
const apiToken = env.RUNNER_API_TOKEN;

const store = new RunnerStore(workRoot, stateFile);
const executor = createDockerSandboxExecutor({
  image: env.RUNNER_SANDBOX_IMAGE ?? 'node:24-bookworm-slim',
  cpus: env.RUNNER_CPUS ?? '1.5',
  memory: env.RUNNER_MEMORY ?? '2g',
  pidsLimit: Number(env.RUNNER_PIDS ?? 256),
  network: env.RUNNER_SANDBOX_NETWORK,
  holdSeconds: Number(env.RUNNER_SANDBOX_HOLD_SECONDS ?? 0),
});

const app = createRunnerApp({ store, executor, apiToken });

serve({ fetch: app.fetch, hostname: host, port }, () => {
  console.log(JSON.stringify({ level: 'info', event: 'uprava_runner_started', host, port, workRoot, authEnabled: Boolean(apiToken) }));
});
