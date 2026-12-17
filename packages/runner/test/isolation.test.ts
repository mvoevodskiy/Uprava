import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildDockerCliEnv,
  buildDockerRunArgs,
  COMPANY_UID_MIN,
  COMPANY_UID_SPAN,
  companyUidGid,
  createLlmExecutor,
  createRunnerApp,
  RunnerStore,
  type RunExecutor,
} from '../src';

describe('@uprava/runner per-company sandbox & secrets isolation (3.4)', () => {
  const temps: string[] = [];
  afterEach(() => {
    while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
  });

  function makeEnv(apiToken = 'runner-bearer-token') {
    const dir = mkdtempSync(join(tmpdir(), 'uprava-isolation-test-'));
    temps.push(dir);
    const workRoot = join(dir, 'work');
    const stateFile = join(dir, 'state', 'state.json');
    const secretsFile = join(dir, 'state', 'secrets.json');
    const store = new RunnerStore(workRoot, stateFile, { secretsFile });
    const noopExecutor: RunExecutor = {
      start(_run, cb) {
        cb.onStarted();
        cb.onFinished('done');
      },
      cancel() {
        return false;
      },
    };
    const app = createRunnerApp({ store, executor: noopExecutor, apiToken });
    return { dir, workRoot, stateFile, secretsFile, store, app, apiToken };
  }

  it('derives deterministic non-root UID/GID per company in [20000, 59999]', () => {
    const a1 = companyUidGid('cmp_alpha_001');
    const a2 = companyUidGid('cmp_alpha_001');
    const b = companyUidGid('cmp_beta_002');
    const c = companyUidGid('cmp_gamma_003');

    expect(a1).toEqual(a2);
    for (const pair of [a1, b, c]) {
      expect(pair.uid).toBeGreaterThanOrEqual(COMPANY_UID_MIN);
      expect(pair.uid).toBeLessThan(COMPANY_UID_MIN + COMPANY_UID_SPAN);
      expect(pair.gid).toBe(pair.uid);
      expect(pair.uid).not.toBe(0);
    }
    expect(a1.uid).not.toBe(b.uid);
    expect(b.uid).not.toBe(c.uid);
  });

  it('builds hardened docker run args with --network none, per-company --user, resource caps and strict /workspace mount', () => {
    const { workRoot, store } = makeEnv();
    const cmpA = store.createCompany('Alpha', '');
    const cmpB = store.createCompany('Beta', '');
    const agA = store.hireAgent({ companyId: cmpA.id, name: 'A', role: 'cto', title: 'CTO', reportsTo: null, capabilities: '' });
    const runA = store.createRun(cmpA.id, agA.id, {});

    const spec = buildDockerRunArgs(
      runA,
      { image: 'node:24-bookworm-slim', cpus: '1.0', memory: '1g', pidsLimit: 128 },
      ['COMPANY_A_TOKEN', 'API_ENDPOINT'],
    );

    const expectedId = companyUidGid(cmpA.id);
    expect(spec.uid).toBe(expectedId.uid);
    expect(spec.gid).toBe(expectedId.gid);
    expect(spec.network).toBe('none');

    // Verify all hardening and resource flags
    const userIdx = spec.args.indexOf('--user');
    expect(userIdx).toBeGreaterThan(-1);
    expect(spec.args[userIdx + 1]).toBe(`${expectedId.uid}:${expectedId.gid}`);

    const netIdx = spec.args.indexOf('--network');
    expect(netIdx).toBeGreaterThan(-1);
    expect(spec.args[netIdx + 1]).toBe('none');

    expect(spec.args).toContain('--read-only');
    expect(spec.args).toContain('--cap-drop=ALL');
    expect(spec.args).toContain('--security-opt=no-new-privileges:true');

    const pidsIdx = spec.args.indexOf('--pids-limit');
    expect(spec.args[pidsIdx + 1]).toBe('128');
    const memIdx = spec.args.indexOf('--memory');
    expect(spec.args[memIdx + 1]).toBe('1g');
    const cpuIdx = spec.args.indexOf('--cpus');
    expect(spec.args[cpuIdx + 1]).toBe('1.0');

    // Strictly mounts ONLY <workRoot>/<companyId>/<runId>:/workspace
    const volIdx = spec.args.indexOf('-v');
    expect(volIdx).toBeGreaterThan(-1);
    const mount = spec.args[volIdx + 1];
    expect(mount).toBe(`${runA.workDir}:/workspace`);
    expect(mount).toContain(`/${cmpA.id}/${runA.id}:/workspace`);
    expect(mount).not.toBe(`${workRoot}:/workspace`);
    expect(mount).not.toContain(cmpB.id);

    const wdIdx = spec.args.indexOf('-w');
    expect(spec.args[wdIdx + 1]).toBe('/workspace');

    // Secret keys passed by name only (-e KEY), never values in argv
    expect(spec.args).toContain('API_ENDPOINT');
    expect(spec.args).toContain('COMPANY_A_TOKEN');

    // Company and run directories are strictly 0700
    const companyDirMode = statSync(join(workRoot, cmpA.id)).mode & 0o777;
    const runDirMode = statSync(runA.workDir).mode & 0o777;
    expect(companyDirMode).toBe(0o700);
    expect(runDirMode).toBe(0o700);

    // Path traversal is rejected
    expect(() => store.ensureRunWorkDir('../escape', 'run_1')).toThrow();
  });

  it('scopes secrets strictly per company, persists secrets.json as 0600, never exposes values via API, and blocks host env leakage', async () => {
    const { app, store, stateFile, secretsFile, apiToken } = makeEnv();
    const cmpA = store.createCompany('Alpha', '');
    const cmpB = store.createCompany('Beta', '');
    const authHeader = { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' };

    // Unauthenticated access denied
    const unauth = await app.request(`/api/companies/${cmpA.id}/secrets`);
    expect(unauth.status).toBe(401);

    // Put secrets for company A and company B
    const putA = await app.request(`/api/companies/${cmpA.id}/secrets`, {
      method: 'PUT',
      headers: authHeader,
      body: JSON.stringify({ secrets: { ALPHA_SECRET: 'secret-value-alpha', SHARED_NAME: 'from-alpha' } }),
    });
    expect(putA.status).toBe(200);
    const putABody = await putA.json();
    expect(putABody).toEqual({ companyId: cmpA.id, keys: ['ALPHA_SECRET', 'SHARED_NAME'] });
    expect(JSON.stringify(putABody)).not.toContain('secret-value-alpha');

    const putB = await app.request(`/api/companies/${cmpB.id}/secrets`, {
      method: 'PUT',
      headers: authHeader,
      body: JSON.stringify({ secrets: { BETA_SECRET: 'secret-value-beta', SHARED_NAME: 'from-beta' } }),
    });
    expect(putB.status).toBe(200);

    // GET returns key names only, never values
    const getA = await app.request(`/api/companies/${cmpA.id}/secrets`, { headers: authHeader });
    expect(getA.status).toBe(200);
    const getABody = await getA.json();
    expect(getABody).toEqual({ companyId: cmpA.id, keys: ['ALPHA_SECRET', 'SHARED_NAME'] });
    expect(JSON.stringify(getABody)).not.toContain('secret-value-alpha');
    expect(JSON.stringify(getABody)).not.toContain('secret-value-beta');

    // Reserved or invalid keys are rejected with 400
    const badReserved = await app.request(`/api/companies/${cmpA.id}/secrets`, {
      method: 'PUT',
      headers: authHeader,
      body: JSON.stringify({ key: 'RUNNER_API_TOKEN', value: 'hijack' }),
    });
    expect(badReserved.status).toBe(400);

    const badLower = await app.request(`/api/companies/${cmpA.id}/secrets`, {
      method: 'PUT',
      headers: authHeader,
      body: JSON.stringify({ key: 'bad-key', value: 'v' }),
    });
    expect(badLower.status).toBe(400);

    // secrets.json has 0600 permissions and state.json contains zero secret values
    expect(statSync(secretsFile).mode & 0o777).toBe(0o600);
    const rawState = readFileSync(stateFile, 'utf8');
    expect(rawState).not.toContain('secret-value-alpha');
    expect(rawState).not.toContain('secret-value-beta');

    // Company A receives ONLY Company A secrets; Company B receives ONLY Company B secrets; host env does not leak
    const fakeHostEnv: NodeJS.ProcessEnv = {
      PATH: '/usr/bin:/bin',
      RUNNER_API_TOKEN: 'host-super-secret-token',
      HOST_PRIVATE_KEY: 'host-private-key-value',
    };
    const envA = buildDockerCliEnv(store.getCompanySecrets(cmpA.id), fakeHostEnv);
    const envB = buildDockerCliEnv(store.getCompanySecrets(cmpB.id), fakeHostEnv);

    expect(envA.ALPHA_SECRET).toBe('secret-value-alpha');
    expect(envA.SHARED_NAME).toBe('from-alpha');
    expect(envA.BETA_SECRET).toBeUndefined();
    expect(envA.RUNNER_API_TOKEN).toBeUndefined();
    expect(envA.HOST_PRIVATE_KEY).toBeUndefined();

    expect(envB.BETA_SECRET).toBe('secret-value-beta');
    expect(envB.SHARED_NAME).toBe('from-beta');
    expect(envB.ALPHA_SECRET).toBeUndefined();
    expect(envB.RUNNER_API_TOKEN).toBeUndefined();
    expect(envB.HOST_PRIVATE_KEY).toBeUndefined();

    // DELETE removes only the targeted key of the targeted company
    const delA = await app.request(`/api/companies/${cmpA.id}/secrets/ALPHA_SECRET`, {
      method: 'DELETE',
      headers: authHeader,
    });
    expect(delA.status).toBe(200);
    expect(await delA.json()).toEqual({ companyId: cmpA.id, deleted: true, keys: ['SHARED_NAME'] });
    expect(store.listCompanySecretKeys(cmpB.id)).toEqual(['BETA_SECRET', 'SHARED_NAME']);
  });

  it('isolates per-company LLM_API_KEY in createLlmExecutor without cross-company bleed', async () => {
    const { store } = makeEnv();
    const cmpA = store.createCompany('Alpha', '');
    const cmpB = store.createCompany('Beta', '');
    store.setCompanySecrets(cmpA.id, { LLM_API_KEY: 'sk-company-alpha-only' });

    const agA = store.hireAgent({ companyId: cmpA.id, name: 'A', role: 'cto', title: 'CTO', reportsTo: null, capabilities: '' });
    const agB = store.hireAgent({ companyId: cmpB.id, name: 'B', role: 'cto', title: 'CTO', reportsTo: null, capabilities: '' });
    const runA = store.createRun(cmpA.id, agA.id, { prompt: 'hello A' });
    const runB = store.createRun(cmpB.id, agB.id, { prompt: 'hello B' });

    const seenAuthHeaders: string[] = [];
    const fallbackRuns: string[] = [];

    const mockFetch: typeof fetch = async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenAuthHeaders.push(headers.authorization ?? '');
      return new Response(
        JSON.stringify({
          model: 'gpt-4o-mini',
          choices: [{ message: { role: 'assistant', content: 'alpha reply' } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const fallback: RunExecutor = {
      start(run, cb) {
        fallbackRuns.push(run.id);
        cb.onStarted();
        cb.onFinished('sandbox-fallback');
      },
      cancel() {
        return false;
      },
    };

    const llmExec = createLlmExecutor(
      { baseUrl: 'http://llm.local/v1', model: 'gpt-4o-mini', fetch: mockFetch },
      { fallback, getCompanySecrets: (cid) => store.getCompanySecrets(cid) },
    );

    await new Promise<void>((resolve, reject) => {
      llmExec.start(runA, {
        onStarted: () => {},
        onEvent: () => {},
        onFinished: () => resolve(),
        onFailed: (r) => reject(new Error(r)),
        onCancelled: () => reject(new Error('cancelled')),
      });
    });

    await new Promise<void>((resolve, reject) => {
      llmExec.start(runB, {
        onStarted: () => {},
        onEvent: () => {},
        onFinished: () => resolve(),
        onFailed: (r) => reject(new Error(r)),
        onCancelled: () => reject(new Error('cancelled')),
      });
    });

    // Company A used its own scoped key; Company B had no key and fell back cleanly without seeing A's key
    expect(seenAuthHeaders).toEqual(['Bearer sk-company-alpha-only']);
    expect(fallbackRuns).toEqual([runB.id]);
  });
});
