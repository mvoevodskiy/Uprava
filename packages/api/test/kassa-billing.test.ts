import { describe, expect, it } from 'vitest';
import * as D from '@uprava/db';
import { makeHarness } from './harness';

describe('T-29 Kassa billing, per-call tracking, tariffs, reconciliation & limits', () => {
  it('audit scrub preserves numeric LLM token counters while still redacting secrets', () => {
    const cleaned = D.scrub({
      inputTokens: 12345,
      cachedTokens: 4000,
      outputTokens: 678,
      reasoningTokens: 200,
      accessToken: 'secret-jwt-value',
      apiKey: 'sk-live-secret',
    }) as Record<string, unknown>;
    expect(cleaned.inputTokens).toBe(12345);
    expect(cleaned.cachedTokens).toBe(4000);
    expect(cleaned.outputTokens).toBe(678);
    expect(cleaned.reasoningTokens).toBe(200);
    expect(cleaned.accessToken).toBe('[redacted]');
    expect(cleaned.apiKey).toBe('[redacted]');
  });

  it('computes per-call cost with cached/reasoning tokens, tracks failed 502 attempts, and avoids double-counting', async () => {
    const h = await makeHarness();
    const token = await h.ownerWeb();
    const co1 = await D.createCompany(h.db, { holdingId: h.holdingId, name: 'Альфа', slug: 'alpha-kassa', role: 'operating', monthlyBudgetMinor: 100_000_00 });
    const companyId = co1.id;

    // Record a successful call with cached & reasoning tokens for grok-4.7 (8.34 in / 4.17 cache / 25.01 out RUB per 1M)
    const ev1 = await D.recordLlmCallEvent(h.db, {
      companyId,
      runId: 'run_kassa_1',
      model: 'grok-4.7',
      inputTokens: 1_000_000,
      cachedTokens: 500_000,
      outputTokens: 200_000,
      reasoningTokens: 50_000,
      status: 'success',
      httpStatus: 200,
      durationMs: 4200,
    });
    // Non-cached 0.5M * 8.34 = 4.17 RUB; cached 0.5M * 4.17 = 2.085 RUB; output 0.2M * 25.01 = 5.002 RUB -> total 11.257 RUB = 1126 kopecks
    expect(Number(ev1.rub_minor)).toBe(1126);

    // Record a failed 502 timeout call on the same run
    const ev2 = await D.recordLlmCallEvent(h.db, {
      companyId,
      runId: 'run_kassa_1',
      model: 'grok-4.7',
      inputTokens: 100_000,
      outputTokens: 0,
      status: 'failed',
      httpStatus: 502,
      durationMs: 150_200,
      errorDetail: 'upstream gateway timeout',
      estimatedFromTimeout: true,
    });
    expect(ev2.status).toBe('failed');
    expect(Number(ev2.rub_minor)).toBe(83); // 0.1M * 8.34 = 0.834 RUB = 83 kopecks

    // Also insert a run-level cost_attribution for run_kassa_1 (must NOT be double-counted!)
    await D.insertCostAttribution(h.db, {
      companyId,
      runId: 'run_kassa_1',
      model: 'grok-4.7',
      inputTokens: 1_000_000,
      outputTokens: 200_000,
    });

    // And insert a legacy run without llm_call_events (MUST be included!)
    await D.insertCostAttribution(h.db, {
      companyId,
      runId: 'run_legacy_only',
      model: 'grok-4.7',
      inputTokens: 100_000,
      outputTokens: 0,
    });

    const ov = await h.call('GET', '/api/v1/kassa/overview', { token });
    expect(ov.status).toBe(200);
    // 1126 + 83 (from run_kassa_1 calls) + 83 (from run_legacy_only) = 1292 kopecks
    expect(ov.json.kpi.spendAllTimeMinor).toBe(1292);
    expect(ov.json.kpi.callsAllTime).toBe(3);
    expect(ov.json.kpi.failedCallsAllTime).toBe(1);
    expect(ov.json.byCompany[0].rubMinor).toBe(1292);
    expect(ov.json.byModel.some((m: any) => m.model === 'grok-4.7')).toBe(true);

    // Filter operations by status=failed
    const failedOps = await h.call('GET', '/api/v1/kassa/operations?status=failed', { token });
    expect(failedOps.status).toBe(200);
    expect(failedOps.json.total).toBe(1);
    expect(failedOps.json.items[0].httpStatus).toBe(502);

    // CSV export returns UTF-8 BOM and headers
    const csvRes = await h.app.request('/api/v1/kassa/operations.csv', {
      headers: { authorization: 'Bearer ' + token },
    });
    expect(csvRes.status).toBe(200);
    const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
    expect(Array.from(csvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = new TextDecoder('utf-8').decode(csvBytes);
    expect(csvText).toContain('timestamp,source,status,http_status,duration_ms');
    expect(csvText).toContain('upstream gateway timeout');
  });

  it('supports provider balance top-ups, reconciliation, configurable tariffs & FX, and spending limits', async () => {
    const h = await makeHarness();
    const token = await h.ownerWeb();
    const co1 = await D.createCompany(h.db, { holdingId: h.holdingId, name: 'Бета', slug: 'beta-kassa', role: 'operating', monthlyBudgetMinor: 50_000_00 });
    const companyId = co1.id;

    // 1. Record 500 RUB top-up
    const topup = await h.call('POST', '/api/v1/kassa/ledger', {
      token,
      body: {
        entryType: 'topup',
        amountMinor: 500_00,
        note: 'Стартовое пополнение LowRouter',
      },
    });
    expect(topup.status).toBe(201);
    expect(topup.json.balanceMinor).toBe(500_00);

    // 2. Spend 100.04 RUB
    await D.recordLlmCallEvent(h.db, {
      companyId,
      model: 'grok-4.7',
      inputTokens: 0,
      outputTokens: 4_000_000,
      status: 'success',
      httpStatus: 200,
    });

    // 3. Reconcile against actual provider balance = 380.00 RUB (should create -19.96 RUB reconciliation entry)
    const rec = await h.call('POST', '/api/v1/kassa/ledger', {
      token,
      body: {
        entryType: 'reconciliation',
        actualBalanceMinor: 380_00,
        note: 'Сверка по кабинету провайдера',
      },
    });
    expect(rec.status).toBe(201);
    expect(rec.json.balanceMinor).toBe(380_00);
    expect(rec.json.entry.amountMinor).toBe(-19_96);

    // 4. Update USD tariff & FX rate (owner only)
    const tf = await h.call('PUT', '/api/v1/kassa/tariffs', {
      token,
      body: {
        modelPattern: 'custom-usd-model',
        displayName: 'Custom USD',
        currency: 'USD',
        inputPer1M: 2,
        cachedInputPer1M: 1,
        outputPer1M: 10,
        reasoningPer1M: 10,
        usdToRub: 100,
      },
    });
    expect(tf.status).toBe(200);
    expect(tf.json.fx.usdToRub).toBe(100);

    const usdEv = await D.recordLlmCallEvent(h.db, {
      companyId,
      model: 'custom-usd-model',
      inputTokens: 1_000_000,
      outputTokens: 0,
      status: 'success',
    });
    // 1M * $2 * 100 RUB/USD = 200 RUB = 20000 kopecks
    expect(Number(usdEv.rub_minor)).toBe(200_00);

    // 5. Spending limits: set daily limit on company (soft 150 RUB, hard 250 RUB; spent is 300.04 RUB -> exceeded!)
    const lim = await h.call('PUT', '/api/v1/kassa/limits', {
      token,
      body: {
        scopeType: 'company',
        scopeId: companyId,
        period: 'daily',
        softLimitMinor: 150_00,
        hardLimitMinor: 250_00,
      },
    });
    expect(lim.status).toBe(200);

    const ov = await h.call('GET', '/api/v1/kassa/overview', { token });
    expect(ov.status).toBe(200);
    expect(ov.json.limits.length).toBe(1);
    expect(ov.json.limits[0].state).toBe('exceeded');
    expect(ov.json.limits[0].spentMinor).toBe(300_04);

    const del = await h.call('DELETE', '/api/v1/kassa/limits/' + lim.json.limit.id, { token });
    expect(del.status).toBe(200);
    expect(del.json.deleted).toBe(true);
  });
});
