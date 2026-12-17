import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeHarness, type Harness } from './harness';
import { metricsAllowed, metricsAccessFromEnv } from '../src/metrics';

let h: Harness;
let owner: string;
const TOKEN = 'metrics-test-token-0123456789';

beforeAll(async () => {
  process.env.UPRAVA_LOG_REQUESTS = '1'; // request logs are off under vitest by default
  process.env.UPRAVA_METRICS_TOKEN = TOKEN;
  h = await makeHarness();
  delete process.env.UPRAVA_METRICS_TOKEN;
  owner = await h.ownerWeb();
}, 60_000);
afterAll(() => { delete process.env.UPRAVA_METRICS_TOKEN; delete process.env.UPRAVA_LOG_REQUESTS; });

const scrape = (token?: string) => h.call('GET', '/metrics', { headers: token ? { authorization: 'Bearer ' + token } : {} });
const value = (text: string, line: string) => {
  const l = text.split('\n').find((x) => x.startsWith(line));
  return l ? Number(l.slice(line.length).trim()) : 0;
};

describe('/metrics', () => {
  it('is protected by UPRAVA_METRICS_TOKEN and does not accept a user session instead', async () => {
    expect((await scrape()).status).toBe(401);
    expect((await scrape('wrong-token')).status).toBe(401);
    expect((await h.call('GET', '/metrics', { token: owner })).status).toBe(401);
    const r = await scrape(TOKEN);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/plain; version=0.0.4');
  });

  it('exposes Prometheus text format with all Uprava metric families', async () => {
    const t = (await scrape(TOKEN)).text;
    for (const name of ['uprava_http_requests_total', 'uprava_http_request_duration_seconds', 'uprava_opa_decisions_total', 'uprava_decision_cards_total',
      'uprava_bank_operations_total', 'uprava_forge_events_total', 'uprava_db_ready', 'process_uptime_seconds', 'process_resident_memory_bytes', 'uprava_build_info']) {
      expect(t).toContain('# TYPE ' + name + ' ');
    }
    expect(t).toMatch(/uprava_db_ready 1\n/);
    expect(t).toMatch(/uprava_decision_cards_total\{status="PENDING"\} \d+/);
    expect(t.endsWith('\n')).toBe(true);
    for (const l of t.trim().split('\n')) expect(l).toMatch(/^(# (HELP|TYPE) \S+ .*|[a-zA-Z_:][a-zA-Z0-9_:]*(\{.*\})? -?[0-9.eE+]+|\S+ \+Inf)$/);
  });

  it('counts requests by route template and status, OPA decisions and decision cards', async () => {
    const before = (await scrape(TOKEN)).text;
    const n0 = value(before, 'uprava_http_requests_total{method="GET",route="/api/v1/companies",status="200"}');
    expect((await h.call('GET', '/api/v1/companies', { token: owner })).status).toBe(200);
    expect((await h.call('GET', '/api/v1/companies', { token: owner })).status).toBe(200);
    expect((await h.call('GET', '/api/v1/cards/no-such-card')).status).toBe(401);
    const companyId = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'metrics-co', name: 'Метрики', role: 'operating', monthlyBudgetMinor: 100_000_00 } })).json.id;
    const deny = await h.call('POST', '/api/v1/actions', { token: owner, body: { class: 'no.such.class', companyId } });
    expect(deny.status).toBeGreaterThanOrEqual(400);
    const t = (await scrape(TOKEN)).text;
    expect(value(t, 'uprava_http_requests_total{method="GET",route="/api/v1/companies",status="200"}')).toBe(n0 + 2);
    expect(t).toContain('uprava_http_request_duration_seconds_bucket{method="GET",route="/api/v1/companies",le="+Inf"}');
    expect(t).toMatch(/uprava_http_requests_total\{method="GET",route="\/api\/v1\/cards\/:id",status="401"\} 1/);
    expect(t).toMatch(/uprava_opa_decisions_total\{action="[^"]+",decision="deny"\} [1-9]/);
    // scrapes themselves are not counted as API traffic
    expect(t).not.toContain('route="/metrics"');
  });

  it('counts bank imports and rejected forge webhooks', async () => {
    const bad = await h.call('POST', '/api/v1/bank/imports', { token: owner, body: { contentBase64: Buffer.from('hello').toString('base64') } });
    expect(bad.status).toBe(422);
    const wh = await h.call('POST', '/api/v1/forge/webhooks/not-a-uuid', { body: {} });
    expect(wh.status).toBe(404);
    const t = (await scrape(TOKEN)).text;
    expect(t).toContain('uprava_bank_operations_total{kind="import",result="rejected"} 1');
  });

  it('writes one structured JSON log line per request without secrets', async () => {
    const lines: string[] = [];
    const orig = process.stdout.write.bind(process.stdout);
    (process.stdout as any).write = (chunk: any, ...rest: any[]) => { lines.push(String(chunk)); return orig(chunk, ...rest); };
    try {
      const r = await h.call('GET', '/api/v1/auth/me?x=secret-query', { token: owner, headers: { 'x-request-id': 'req-test-1' } });
      expect(r.headers.get('x-request-id')).toBe('req-test-1');
    } finally { (process.stdout as any).write = orig; }
    const rec = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((x) => x?.request_id === 'req-test-1');
    expect(rec).toMatchObject({ level: 'info', msg: 'http_request', method: 'GET', route: '/api/v1/auth/me', path: '/api/v1/auth/me', status: 200 });
    expect(typeof rec.duration_ms).toBe('number');
    expect(new Date(rec.timestamp).toISOString()).toBe(rec.timestamp);
    const all = lines.join('');
    expect(all).not.toContain(owner);
    expect(all).not.toContain('secret-query');
  });
});

describe('metrics access rules', () => {
  it('open when nothing is configured; token and IP allowlist are enforced when set', () => {
    expect(metricsAllowed({}, undefined, null)).toBe(true);
    expect(metricsAllowed({ token: 'a' }, 'Bearer a', null)).toBe(true);
    expect(metricsAllowed({ token: 'a' }, 'Bearer b', null)).toBe(false);
    expect(metricsAllowed({ allow: ['192.168.33.214'] }, undefined, '::ffff:192.168.33.214')).toBe(true);
    expect(metricsAllowed({ allow: ['192.168.33.214'] }, undefined, '192.168.33.10')).toBe(false);
    expect(metricsAllowed({ allow: ['192.168.33.0/24'] }, undefined, '192.168.33.99')).toBe(true);
    expect(metricsAllowed({ allow: ['192.168.33.0/24'] }, undefined, '10.0.0.1')).toBe(false);
    expect(metricsAllowed({ token: 'a', allow: ['192.168.33.214'] }, 'Bearer a', '10.0.0.1')).toBe(false);
    expect(metricsAccessFromEnv({ UPRAVA_METRICS_TOKEN: ' x ', UPRAVA_METRICS_ALLOW: '192.168.33.214, 172.18.0.0/16' })).toEqual({ token: 'x', allow: ['192.168.33.214', '172.18.0.0/16'] });
  });
});
