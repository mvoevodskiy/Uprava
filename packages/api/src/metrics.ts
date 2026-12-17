/**
 * Observability: Prometheus text exposition (/metrics) and structured JSON logs for Grafana Alloy → Loki.
 * No external metrics library: counters / gauges / histograms are kept in memory and rendered on scrape.
 * Labels are low-cardinality and never contain ids, tokens, query strings or request bodies.
 */
import { timingSafeEqual, createHash } from 'node:crypto';
import type { Context, Hono, Next } from 'hono';
import { routePath } from 'hono/route';
import type { OpaEvaluator, OpaDecision } from '@uprava/opa';
import type { Db } from '@uprava/db';
import type { Env } from './context';

type Labels = Record<string, string>;
const keyOf = (names: readonly string[], l: Labels) => names.map((n) => l[n] ?? '').join('\u0000');
const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
const fmtLabels = (names: readonly string[], key: string, extra?: [string, string]) => {
  const vals = key === '' && names.length === 0 ? [] : key.split('\u0000');
  const parts = names.map((n, i) => n + '="' + esc(vals[i] ?? '') + '"');
  if (extra) parts.push(extra[0] + '="' + esc(extra[1]) + '"');
  return parts.length ? '{' + parts.join(',') + '}' : '';
};
const num = (v: number) => (Number.isFinite(v) ? String(v) : 'NaN');

class Counter {
  readonly values = new Map<string, number>();
  constructor(readonly name: string, readonly help: string, readonly labels: readonly string[]) {}
  inc(l: Labels = {}, by = 1) { const k = keyOf(this.labels, l); this.values.set(k, (this.values.get(k) ?? 0) + by); }
  render(): string {
    const out = ['# HELP ' + this.name + ' ' + this.help, '# TYPE ' + this.name + ' counter'];
    for (const [k, v] of [...this.values].sort()) out.push(this.name + fmtLabels(this.labels, k) + ' ' + num(v));
    return out.join('\n');
  }
}

class Gauge {
  values = new Map<string, number>();
  constructor(readonly name: string, readonly help: string, readonly labels: readonly string[], ) {}
  set(l: Labels, v: number) { this.values.set(keyOf(this.labels, l), v); }
  render(): string {
    const vals = this.values;
    const out = ['# HELP ' + this.name + ' ' + this.help, '# TYPE ' + this.name + ' gauge'];
    for (const [k, v] of [...vals].sort()) out.push(this.name + fmtLabels(this.labels, k) + ' ' + num(v));
    return out.join('\n');
  }
}

export const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
class Histogram {
  readonly values = new Map<string, { buckets: number[]; sum: number; count: number }>();
  constructor(readonly name: string, readonly help: string, readonly labels: readonly string[], readonly buckets = DURATION_BUCKETS) {}
  observe(l: Labels, v: number) {
    const k = keyOf(this.labels, l);
    let h = this.values.get(k);
    if (!h) { h = { buckets: this.buckets.map(() => 0), sum: 0, count: 0 }; this.values.set(k, h); }
    this.buckets.forEach((b, i) => { if (v <= b) h!.buckets[i]!++; });
    h.sum += v; h.count++;
  }
  render(): string {
    const out = ['# HELP ' + this.name + ' ' + this.help, '# TYPE ' + this.name + ' histogram'];
    for (const [k, h] of [...this.values].sort()) {
      this.buckets.forEach((b, i) => out.push(this.name + '_bucket' + fmtLabels(this.labels, k, ['le', String(b)]) + ' ' + h.buckets[i]));
      out.push(this.name + '_bucket' + fmtLabels(this.labels, k, ['le', '+Inf']) + ' ' + h.count);
      out.push(this.name + '_sum' + fmtLabels(this.labels, k) + ' ' + num(h.sum));
      out.push(this.name + '_count' + fmtLabels(this.labels, k) + ' ' + h.count);
    }
    return out.join('\n');
  }
}

export const CARD_STATUSES = ['PENDING', 'AWAITING_SECOND_TAP', 'APPROVED', 'REJECTED', 'RETURNED', 'EXPIRED', 'CANCELLED', 'EXECUTED'];

export class Metrics {
  readonly startedAt = Date.now();
  readonly httpRequests = new Counter('uprava_http_requests_total', 'HTTP requests handled by the API.', ['method', 'route', 'status']);
  readonly httpDuration = new Histogram('uprava_http_request_duration_seconds', 'HTTP request duration in seconds.', ['method', 'route']);
  readonly opaDecisions = new Counter('uprava_opa_decisions_total', 'OPA authorization decisions by action class and outcome (allow / card / deny).', ['action', 'decision']);
  readonly cards = new Gauge('uprava_decision_cards_total', 'Decision cards by status (live count from the database).', ['status']);
  readonly bankOps = new Counter('uprava_bank_operations_total', 'Bank layer operations (statement sync, file import, payment create / send) by result.', ['kind', 'result']);
  readonly forgeEvents = new Counter('uprava_forge_events_total', 'Forge events (webhook, gate_check, merge) by provider and result.', ['provider', 'kind', 'result']);
  readonly bankReconcileRuns = new Counter('uprava_bank_reconcile_runs_total', 'Bank statement reconciliation runs by trigger and result.', ['trigger', 'result']);
  readonly bankReconcileAnomalies = new Gauge('uprava_bank_reconcile_anomalies', 'Active bank reconciliation and budget anomalies from the latest run.', []);
  readonly bankOwnBalanceMinor = new Gauge('uprava_bank_own_balance_minor', 'Total own RUB bank balance in minor units (excluding overdraft).', []);
  readonly bankReconcileLastSuccess = new Gauge('uprava_bank_reconcile_last_success_timestamp_seconds', 'Unix timestamp of the latest completed bank reconciliation run.', []);
  dbReady = 0;
  cardsLive = false;
  private cardsCache: { at: number; rows: Array<[string, number]> } | undefined;

  /** Live decision-card counts; cached 10 s so frequent scrapes do not load the database. On DB error the last values stay and uprava_db_ready goes to 0. */
  async refreshFromDb(db: Db, nowMs = Date.now()): Promise<void> {
    if (this.cardsCache && nowMs - this.cardsCache.at < 10_000) { this.applyCards(); return; }
    try {
      await db.query('SELECT 1');
      this.dbReady = 1;
      const r = await db.query<{ status: string; n: string | number }>('SELECT status::text AS status, count(*) AS n FROM decision_cards GROUP BY status');
      this.cardsCache = { at: nowMs, rows: r.map((x) => [x.status, Number(x.n)]) };
      this.cardsLive = true;
    } catch { this.dbReady = 0; }
    this.applyCards();
  }
  private applyCards() {
    if (!this.cardsCache) return;
    const m = new Map(this.cardsCache.rows);
    for (const s of new Set([...CARD_STATUSES, ...m.keys()])) this.cards.set({ status: s }, m.get(s) ?? 0);
  }

  render(version = '0.5.0'): string {
    const mem = process.memoryUsage();
    const cpu = process.cpuUsage();
    const proc = [
      '# HELP uprava_build_info Build information.', '# TYPE uprava_build_info gauge', 'uprava_build_info{version="' + esc(version) + '",node="' + esc(process.version) + '"} 1',
      '# HELP uprava_db_ready 1 if the database answered the last /metrics or /ready check.', '# TYPE uprava_db_ready gauge', 'uprava_db_ready ' + this.dbReady,
      '# HELP process_start_time_seconds Start time of the process since unix epoch in seconds.', '# TYPE process_start_time_seconds gauge', 'process_start_time_seconds ' + (this.startedAt / 1000).toFixed(3),
      '# HELP process_uptime_seconds Seconds since the API started.', '# TYPE process_uptime_seconds gauge', 'process_uptime_seconds ' + ((Date.now() - this.startedAt) / 1000).toFixed(3),
      '# HELP process_resident_memory_bytes Resident memory size in bytes.', '# TYPE process_resident_memory_bytes gauge', 'process_resident_memory_bytes ' + mem.rss,
      '# HELP nodejs_heap_used_bytes Node.js heap used in bytes.', '# TYPE nodejs_heap_used_bytes gauge', 'nodejs_heap_used_bytes ' + mem.heapUsed,
      '# HELP process_cpu_seconds_total Total user and system CPU time spent in seconds.', '# TYPE process_cpu_seconds_total counter', 'process_cpu_seconds_total ' + ((cpu.user + cpu.system) / 1e6).toFixed(6),
    ].join('\n');
    return [this.httpRequests, this.httpDuration, this.opaDecisions, this.cards, this.bankOps, this.forgeEvents, this.bankReconcileRuns, this.bankReconcileAnomalies, this.bankOwnBalanceMinor, this.bankReconcileLastSuccess].map((m) => m.render()).join('\n') + '\n' + proc + '\n';
  }
}

const registries = new WeakMap<Db, Metrics>();
/** One registry per database handle, so each app (each test harness) has its own counters. */
export function metricsFor(db: Db): Metrics {
  let m = registries.get(db);
  if (!m) { m = new Metrics(); registries.set(db, m); }
  return m;
}

const label = (v: unknown, fallback = 'unknown') => (typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(v) ? v : fallback);

/** Wraps an OPA evaluator so every decision is counted: decision = allow | card | deny (deny includes fail-closed errors). */
export function instrumentOpa(opa: OpaEvaluator, m: Metrics): OpaEvaluator {
  return {
    async evaluate(path: string, input: unknown): Promise<OpaDecision> {
      const d = await opa.evaluate(path, input);
      // /ready probes OPA with an empty input; that is a health check, not an authorization decision.
      if (input && typeof input === 'object' && Object.keys(input as object).length > 0) {
        const action = label((input as { action?: { class?: unknown } }).action?.class, path.startsWith('uprava/settings/') ? 'settings' : 'unknown');
        m.opaDecisions.inc({ action, decision: d.allow ? 'allow' : d.require_card ? 'card' : 'deny' });
      }
      return d;
    },
  };
}

// ── /metrics protection ──
export interface MetricsAccess { token?: string; allow?: string[] }

/** UPRAVA_METRICS_TOKEN (Bearer) and/or UPRAVA_METRICS_ALLOW (comma-separated client IPs / IPv4 CIDRs). */
export function metricsAccessFromEnv(env: NodeJS.ProcessEnv = process.env): MetricsAccess {
  const token = env.UPRAVA_METRICS_TOKEN?.trim() || undefined;
  const allow = env.UPRAVA_METRICS_ALLOW?.split(',').map((s) => s.trim()).filter(Boolean);
  return { token, allow: allow && allow.length ? allow : undefined };
}

const normIp = (ip: string) => ip.replace(/^::ffff:/i, '').toLowerCase();
function ipInCidr(ip: string, cidr: string): boolean {
  const [net, bitsRaw] = cidr.split('/');
  if (bitsRaw === undefined) return normIp(ip) === normIp(net!);
  const bits = Number(bitsRaw);
  const toInt = (s: string) => { const p = s.split('.').map(Number); return p.length === 4 && p.every((x) => Number.isInteger(x) && x >= 0 && x <= 255) ? ((p[0]! << 24) >>> 0) + (p[1]! << 16) + (p[2]! << 8) + p[3]! : undefined; };
  const a = toInt(normIp(ip)); const b = toInt(net!);
  if (a === undefined || b === undefined || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (a & mask) === (b & mask);
}
const tokenEq = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

export function metricsAllowed(access: MetricsAccess, authorization: string | undefined, remoteIp: string | null): boolean {
  if (access.token) {
    const got = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
    if (!got || !tokenEq(got, access.token)) return false;
  }
  if (access.allow) {
    if (!remoteIp || !access.allow.some((c) => ipInCidr(remoteIp, c))) return false;
  }
  return true;
}

function remoteIpOf(c: Context): string | null {
  return (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress ?? null;
}

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

/** Request metrics + one JSON log line per request. Must be registered first so it wraps auth and error handling. */
export function observabilityMiddleware(m: Metrics, opts: { log?: boolean; write?: (line: string) => void } = {}) {
  const write = opts.write ?? ((line: string) => process.stdout.write(line + '\n'));
  return async (c: Context<Env>, next: Next) => {
    const start = process.hrtime.bigint();
    const incoming = c.req.header('x-request-id');
    const requestId = incoming && /^[A-Za-z0-9._-]{1,128}$/.test(incoming) ? incoming : crypto.randomUUID();
    c.header('X-Request-Id', requestId);
    let thrown = false;
    try { await next(); } catch (e) { thrown = true; throw e; } finally {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      const status = thrown && c.res.status === 200 ? 500 : c.res.status;
      const matched = routePath(c, -1);
      const route = !matched || matched === '/*' || matched === '*' ? 'unmatched' : matched;
      const method = METHODS.has(c.req.method) ? c.req.method : 'OTHER';
      if (route !== '/metrics') {
        m.httpRequests.inc({ method, route, status: String(status) });
        m.httpDuration.observe({ method, route }, durationMs / 1000);
      }
      if (opts.log !== false && route !== '/metrics' && route !== '/health') {
        const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
        // path only (no query string), no headers, no bodies → no tokens or personal data in logs
        write(JSON.stringify({ timestamp: new Date().toISOString(), level, msg: 'http_request', request_id: requestId, method, route, path: c.req.path, status, duration_ms: Math.round(durationMs * 100) / 100 }));
      }
    }
  };
}

export function logEvent(level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown> = {}, write: (l: string) => void = (l) => process.stdout.write(l + '\n')) {
  write(JSON.stringify({ timestamp: new Date().toISOString(), level, msg, ...fields }));
}

export function registerMetricsRoute(app: Hono<Env>, db: Db, m: Metrics, access: MetricsAccess, version?: string) {
  app.get('/metrics', async (c) => {
    if (!metricsAllowed(access, c.req.header('authorization'), remoteIpOf(c))) {
      return c.text('metrics: unauthorized\n', 401, { 'WWW-Authenticate': 'Bearer realm="metrics"', 'Cache-Control': 'no-store' });
    }
    await m.refreshFromDb(db);
    return c.body(m.render(version), 200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' });
  });
}
