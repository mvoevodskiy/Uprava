import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { CliOpaEvaluator, DenyAllEvaluator, HttpOpaEvaluator, resolveOpaBin } from '../src/index';

const agentSpend = (level: string, amount: number) => ({
  actor: { kind: 'agent', id: 'a1' }, now_ns: 1,
  action: { class: 'spend', level, amount_minor: amount, company_id: 'a', portfolio: 'commercial' },
  settings: { spend_single_minor: 3_000_000 }, switches: { finance_blocked: false, payments_blocked: false, external_writes_blocked: false },
  metrics: { ratio_state: 'ok' }, rules: [],
});

describe('OPA evaluator (real opa binary)', () => {
  const opa = new CliOpaEvaluator();
  it('finds the binary', () => expect(resolveOpaBin()).toBeTruthy());

  it('allows inside limit at L2, requires card at L1', async () => {
    expect(await opa.evaluate('uprava/authz/decision', agentSpend('L2', 100))).toMatchObject({ allow: true, require_card: false, backend: 'cli' });
    expect(await opa.evaluate('uprava/authz/decision', agentSpend('L1', 100))).toMatchObject({ allow: false, require_card: true });
  });

  it('default deny: unknown path, bad binary, timeout, empty input', async () => {
    expect((await opa.evaluate('uprava/nope/decision', {})).allow).toBe(false);
    expect(await new CliOpaEvaluator('/nonexistent/opa').evaluate('uprava/authz/decision', agentSpend('L2', 1))).toMatchObject({ allow: false, reasons: ['opa_unavailable'] });
    expect(await new CliOpaEvaluator(undefined, undefined, 1).evaluate('uprava/authz/decision', agentSpend('L2', 1))).toMatchObject({ allow: false });
    expect((await opa.evaluate('uprava/authz/decision', {})).allow).toBe(false);
    expect((await opa.evaluate('../../etc', {})).allow).toBe(false);
    expect((await new DenyAllEvaluator().evaluate()).allow).toBe(false);
  });

  it('HTTP backend: parses result; errors and timeouts deny', async () => {
    const srv = createServer((req, res) => {
      if (req.url?.includes('slow')) return; // never answers
      if (req.url?.includes('broken')) { res.writeHead(500).end(); return; }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ result: { allow: true, require_card: false, reasons: [] }, decision_id: 'd1' }));
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as { port: number }).port;
    try {
      const http = new HttpOpaEvaluator(`http://127.0.0.1:${port}`, 300);
      expect(await http.evaluate('uprava/authz/decision', {})).toMatchObject({ allow: true, decisionId: 'd1', backend: 'http' });
      expect((await http.evaluate('uprava/broken/decision', {})).allow).toBe(false);
      expect(await http.evaluate('uprava/slow/decision', {})).toMatchObject({ allow: false, reasons: ['opa_timeout'] });
      expect((await new HttpOpaEvaluator('http://127.0.0.1:1', 300).evaluate('uprava/authz/decision', {})).allow).toBe(false);
    } finally {
      srv.close();
    }
  });
});
