import http from 'node:http';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { beforeAll, describe, expect, it } from 'vitest';
import * as D from '@uprava/db';
import { makeHarness, type Harness } from './harness';

let h: Harness;
let owner: string;
let companyId: string;
let initiativeId: string;
const OUR = '40702810000000000001';
const RCP = { name: 'ООО Ромашка', inn: '7707083893', kpp: '770701001', bik: '044525225', account: '40702810400000000002' };
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const cardUrl = (id: string, op: string) => '/api/v1/cards/' + id + '/' + op;
const payUrl = (id: string, op = '') => '/api/v1/bank/payments/' + id + (op ? '/' + op : '');

async function approve(card: any, extra: Record<string, unknown> = {}) {
  await h.call('POST', cardUrl(card.id, 'confirm'), { token: owner });
  return h.call('POST', cardUrl(card.id, 'decide'), { token: owner, body: { decision: 'approve', paramsHash: card.params_hash, ...extra } });
}
const payBody = (key: string, amountMinor: number, extra: Record<string, unknown> = {}) => ({ companyId, initiativeId, idempotencyKey: key, fromAccount: OUR, recipient: RCP, purpose: 'Оплата по договору ' + key, amountMinor, ...extra });
const subBalance = async () => (await h.call('GET', '/api/v1/treasury/balances', { token: owner })).json.items.find((x: any) => x.company_id === companyId).balance_minor as number;

beforeAll(async () => {
  h = await makeHarness();
  owner = await h.ownerWeb();
  companyId = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'sever', name: 'Северный код', role: 'operating', monthlyBudgetMinor: 600_000_00 } })).json.id;
  initiativeId = (await h.call('POST', '/api/v1/initiatives', { token: owner, body: { companyId, type: 'CLIENT_DELIVERY', title: 'Модуль СБП' } })).json.id;
}, 60_000);

describe('bank settings', () => {
  it('mock/sandbox/draft by default; secrets only as references; URLs must be https without credentials; changes raise risk (card)', async () => {
    const cfg = (await h.call('GET', '/api/v1/bank/config', { token: owner })).json;
    expect(cfg).toMatchObject({ adapter: 'mock', environment: 'sandbox', paymentMode: 'draft', tokenRef: 'vault://tbank/business-token', secretsResolve: { token: false, mtls: false, ca: false } });
    expect((await h.call('GET', '/api/v1/settings', { token: owner })).json.items.find((s: any) => s.key === 'bank.payment.autolimit').value).toBe(0);
    const raw = await h.call('PUT', '/api/v1/settings/bank.tbank.token_ref', { token: owner, body: { value: 't.ABCDEF1234567890' } });
    expect(raw.status).toBe(422);
    expect((await h.call('PUT', '/api/v1/settings/bank.tbank.base_url', { token: owner, body: { value: 'http://business.tbank.ru/openapi' } })).status).toBe(422);
    expect((await h.call('PUT', '/api/v1/settings/bank.tbank.base_url', { token: owner, body: { value: 'https://u:p@business.tbank.ru/openapi' } })).status).toBe(422);
    const sw = await h.call('PUT', '/api/v1/settings/bank.adapter', { token: owner, body: { value: 'tbank_business' } });
    expect(sw.status).toBe(202);
    expect(sw.json.card).toBeTruthy();
    expect((await h.call('GET', '/api/v1/bank/config', { token: owner })).json.adapter).toBe('mock'); // not applied until the owner approves
    const en = JSON.parse(readFileSync(new URL('../../core/locales/en.json', import.meta.url), 'utf8'));
    expect(en['settings.label.bank.adapter']).toContain('Bank adapter');
  });
});

describe('outgoing payments need an approval', () => {
  it('while the finance/payments/external switches block, the payment is denied and the bank is never called', async () => {
    const r = await h.call('POST', '/api/v1/bank/payments', { token: owner, body: payBody('p-blocked', 100_000_00) });
    expect(r.status).toBe(403);
    expect(r.json.error.code).toBe('opa.denied');
    expect(r.json.error.details.reasons).toEqual(expect.arrayContaining(['switch_payments', 'switch_finance', 'switch_external_writes']));
    expect(h.bankMock.payments.size).toBe(0);
    expect((await h.call('GET', '/api/v1/bank/payments?status=rejected', { token: owner })).json.items).toHaveLength(1);
  });

  it('unlock switches (cards), fund the company through a bank invoice + imported statement, reconcile', async () => {
    for (const k of ['finance', 'payments', 'external_writes']) {
      const card = (await h.call('PUT', '/api/v1/switches/' + k, { token: owner, body: { blocking: false } })).json.card;
      expect((await approve(card)).status).toBe(200);
    }
    const inv = await h.call('POST', '/api/v1/bank/invoices', { token: owner, body: { companyId, initiativeId, idempotencyKey: 'bi-1', amountMinor: 500_000_00, description: 'Разработка модуля', payer: { name: 'ООО Клиент', inn: '7707083893' } } });
    expect(inv.status).toBe(201);
    expect(inv.json.invoice).toMatchObject({ status: 'submitted', amount_minor: 500_000_00, adapter: 'mock' });
    const n = inv.json.invoice.invoice_number;
    expect((await h.call('POST', '/api/v1/bank/invoices', { token: owner, body: { companyId, initiativeId, idempotencyKey: 'bi-1', amountMinor: 500_000_00, description: 'x' } })).status).toBe(200);
    expect((await h.call('POST', '/api/v1/bank/invoices', { token: owner, body: { companyId, initiativeId, idempotencyKey: 'bi-1', amountMinor: 1, description: 'x' } })).json.error.code).toBe('bank.idempotency_conflict');

    const csv = [
      'Дата операции;Сумма;Назначение платежа;Номер документа;Счет контрагента;Контрагент',
      '14.12.2026;500000,00;Оплата по счету № ' + n + '. Без НДС;77;40702810400000000002;ООО Клиент',
      '14.12.2026;12,00;Прочее поступление;78;40702810400000000002;ООО Клиент', '',
    ].join('\n');
    const up = await h.call('POST', '/api/v1/bank/imports', { token: owner, body: { filename: 'stmt.csv', contentBase64: b64(csv), accountNumber: OUR } });
    expect(up.status).toBe(201);
    expect(up.json).toMatchObject({ format: 'csv', duplicateFile: false, result: { total: 2, inserted: 2, matched: 1, unmatched: 1 } });
    expect(await subBalance()).toBe(500_000_00);
    expect((await h.call('GET', '/api/v1/bank/invoices', { token: owner })).json.items[0].status).toBe('executed');
    // the same file again: no-op; the same operation in a 1C file: deduped across formats
    const again = await h.call('POST', '/api/v1/bank/imports', { token: owner, body: { contentBase64: b64(csv), accountNumber: OUR } });
    expect([again.status, again.json.duplicateFile]).toEqual([200, true]);
    const onec = ['1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'РасчСчет=' + OUR, 'СекцияДокумент=Платежное поручение', 'Номер=77', 'Дата=14.12.2026', 'Сумма=500000,00',
      'ПлательщикСчет=40702810400000000002', 'ПолучательСчет=' + OUR, 'ДатаПоступило=14.12.2026', 'НазначениеПлатежа=Оплата по счету', 'КонецДокумента', 'КонецФайла', ''].join('\n');
    const x = await h.call('POST', '/api/v1/bank/imports', { token: owner, body: { filename: 'stmt.txt', contentBase64: b64(onec) } });
    expect(x.json).toMatchObject({ format: '1c', result: { total: 1, inserted: 0, duplicates: 1 } });
    expect(await subBalance()).toBe(500_000_00); // no second credit
    const bad = await h.call('POST', '/api/v1/bank/imports', { token: owner, body: { contentBase64: b64('hello') } });
    expect([bad.status, bad.json.error.code]).toEqual([422, 'import.unknown_format']);
    expect((await h.call('GET', '/api/v1/treasury/balances', { token: owner })).json.balanced).toBe(true);
  });

  let payId: string;
  it('autolimit 0 → owner card; nothing is sent before approval; approval re-checked and sent after commit (draft mode)', async () => {
    const r = await h.call('POST', '/api/v1/bank/payments', { token: owner, body: payBody('p-1', 120_000_00) });
    expect(r.status).toBe(202);
    expect(r.json).toMatchObject({ decision: 'card', payment: { status: 'awaiting_card', amount_minor: 120_000_00 }, card: { action_class: 'payment.outgoing', amount_minor: 120_000_00 } });
    payId = r.json.payment.id;
    expect(h.bankMock.payments.size).toBe(0);
    const dup = await h.call('POST', '/api/v1/bank/payments', { token: owner, body: payBody('p-1', 120_000_00) });
    expect([dup.status, dup.json.payment.id, dup.json.card.id]).toEqual([200, payId, r.json.card.id]);
    expect((await h.call('POST', '/api/v1/bank/payments', { token: owner, body: payBody('p-1', 120_001_00) })).json.error.code).toBe('bank.idempotency_conflict');
    const early = await h.call('POST', payUrl(payId, 'send'), { token: owner });
    expect(early.json).toMatchObject({ sent: false, payment: { status: 'awaiting_card' } });
    expect(h.bankMock.payments.size).toBe(0);
    const ok = await approve(r.json.card);
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ sent: true, bankPayment: { status: 'sent', mode: 'draft', adapter: 'mock', approval_kind: 'card' }, card: { status: 'EXECUTED' } });
    expect(h.bankMock.payments.size).toBe(1);
    expect(h.bankMock.payments.get(payId)).toMatchObject({ status: 'draft' });
    const twice = await h.call('POST', payUrl(payId, 'send'), { token: owner });
    expect(twice.json.sent).toBe(false);
    expect(h.bankMock.payments.size).toBe(1);
    expect(await subBalance()).toBe(500_000_00); // not booked until the bank executed it
  });

  it('bank executes → refresh books the ledger once; the statement debit then reconciles to the same payment without a second booking', async () => {
    h.bankMock.execute(payId);
    const rf = await h.call('POST', payUrl(payId, 'refresh'), { token: owner });
    expect(rf.json).toMatchObject({ status: 'executed' });
    expect(rf.json.transaction_id).toBeTruthy();
    expect(await subBalance()).toBe(380_000_00);
    const sync = await h.call('POST', '/api/v1/bank/statement/sync', { token: owner, body: { accountNumber: OUR } });
    expect(sync.json).toMatchObject({ inserted: 1, matched: 1 });
    expect(await subBalance()).toBe(380_000_00);
    const ops = (await h.call('GET', '/api/v1/bank/operations?status=matched', { token: owner })).json.items;
    expect(ops.find((o: any) => o.direction === 'debit')).toMatchObject({ bank_payment_id: payId, transaction_id: rf.json.transaction_id });
    expect((await h.call('POST', '/api/v1/bank/statement/sync', { token: owner, body: { accountNumber: OUR } })).json).toMatchObject({ inserted: 0, duplicates: 1 });
    expect((await h.call('GET', '/api/v1/treasury/balances', { token: owner })).json.balanced).toBe(true);
  });

  it('rejecting the card rejects the payment; insufficient funds stop the send; the bank is not called', async () => {
    const r = await h.call('POST', '/api/v1/bank/payments', { token: owner, body: payBody('p-2', 10_000_00) });
    const rej = await h.call('POST', cardUrl(r.json.card.id, 'decide'), { token: owner, body: { decision: 'reject' } });
    expect(rej.status).toBe(200);
    expect((await h.call('GET', payUrl(r.json.payment.id), { token: owner })).json.status).toBe('rejected');
    const big = await h.call('POST', '/api/v1/bank/payments', { token: owner, body: payBody('p-big', 900_000_00) });
    const ok = await approve(big.json.card);
    expect(ok.json).toMatchObject({ sent: false, dispatchError: { code: 'treasury.insufficient_funds' }, bankPayment: { status: 'approved' } });
    expect(h.bankMock.payments.size).toBe(1);
  });

  it('send re-verifies the approval from the database: a card for another payment / amount never releases the money', async () => {
    const other = await h.call('POST', '/api/v1/bank/payments', { token: owner, body: payBody('p-other', 5_000_00) });
    const mine = await D.createBankPayment(h.db, { companyId, idempotencyKey: 'p-forged', fromAccount: OUR, recipient: RCP, purpose: 'forged', amountMinor: 5_000_00, createdBy: 'test' });
    await D.approveBankPayment(h.db, mine.payment.id, { kind: 'card', cardId: other.json.card.id }); // card was issued for another payment and is still PENDING
    const deps = async () => ({ bank: await h.bankProvider.get(), holdingId: h.holdingId });
    await expect(D.dispatchBankPayment(h.db, await deps(), mine.payment.id)).rejects.toMatchObject({ code: 'bank.not_approved', details: { reason: 'card_not_approved' } });
    const ok = await approve(other.json.card);
    expect(ok.json.sent).toBe(true); // the genuine one goes through
    const mine2 = await D.createBankPayment(h.db, { companyId, idempotencyKey: 'p-forged2', fromAccount: OUR, recipient: RCP, purpose: 'forged2', amountMinor: 5_000_00, createdBy: 'test' });
    await D.approveBankPayment(h.db, mine2.payment.id, { kind: 'card', cardId: other.json.card.id }); // now an EXECUTED card, but for p-other
    await expect(D.dispatchBankPayment(h.db, await deps(), mine2.payment.id)).rejects.toMatchObject({ code: 'bank.not_approved', details: { reason: 'card_params_mismatch' } });
    const viaPolicy = await D.createBankPayment(h.db, { companyId, idempotencyKey: 'p-policy', fromAccount: OUR, recipient: RCP, purpose: 'policy', amountMinor: 1_000_00, createdBy: 'test' });
    await D.approveBankPayment(h.db, viaPolicy.payment.id, { kind: 'opa_allow', decisionId: 'd1' });
    await expect(D.dispatchBankPayment(h.db, { ...(await deps()), reauthorize: async () => false }, viaPolicy.payment.id)).rejects.toMatchObject({ code: 'bank.not_approved' });
    expect(h.bankMock.payments.size).toBe(2); // p-1 and p-other only
  });

  it('every bank call is in the audit log without secrets; the chain stays intact; observers cannot touch the bank', async () => {
    const audit = (await h.call('GET', '/api/v1/audit?limit=1000', { token: owner })).json.items as any[];
    const calls = audit.filter((x) => x.action === 'bank.call');
    expect(calls.length).toBeGreaterThanOrEqual(6);
    expect(calls[0].payload).toMatchObject({ adapter: 'mock', ok: true });
    expect(JSON.stringify(audit)).not.toMatch(/Bearer|TBankSandboxToken/);
    expect(audit.map((x) => x.action)).toEqual(expect.arrayContaining(['bank.payment.send', 'bank.payment.sent', 'bank.import', 'bank.reconcile.invoice', 'bank.reconcile.payment']));
    expect((await h.call('GET', '/api/v1/audit/verify', { token: owner })).json.ok).toBe(true);
    const obs = await h.observer([companyId]);
    expect((await h.call('POST', '/api/v1/bank/payments', { token: obs, body: payBody('p-obs', 1) })).status).toBe(403);
    expect((await h.call('GET', '/api/v1/bank/payments', { token: obs })).status).toBe(403);
    expect((await h.call('POST', '/api/v1/bank/imports', { token: obs, body: { contentBase64: b64('x') } })).status).toBe(403);
  });
});

describe('policy-allowed payments (agent, L2, within the company autolimit)', () => {
  it('goes straight to the bank only within the limit; the limit itself is a risky setting behind a card', async () => {
    const agentId = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId, roleKey: 'commercial_director', displayName: 'Коммерческий директор' } })).json.id;
    const agent = (await h.call('POST', '/api/v1/agents/' + agentId + '/token', { token: owner })).json.token;
    const lv = await h.call('POST', '/api/v1/autonomy/level', { token: owner, body: { companyId, actionClass: 'payment.outgoing', level: 'L2' } });
    expect((await approve(lv.json.card)).status).toBe(200);
    const body = (key: string, amt: number) => ({ ...payBody(key, amt), companyId: undefined });
    expect((await h.call('POST', '/api/v1/bank/payments', { token: agent, body: body('a-0', 1_000_00) })).status).toBe(202); // limit 0 → card
    const set = await h.call('PUT', '/api/v1/settings/bank.payment.autolimit', { token: owner, body: { scope: 'company', companyId, value: 3_000_00 } });
    expect(set.status).toBe(202);
    expect((await approve(set.json.card)).status).toBe(200);
    const small = await h.call('POST', '/api/v1/bank/payments', { token: agent, body: body('a-1', 2_000_00) });
    expect(small.status).toBe(201);
    expect(small.json).toMatchObject({ decision: 'allow', sent: true, payment: { status: 'sent', approval_kind: 'opa_allow' } });
    const over = await h.call('POST', '/api/v1/bank/payments', { token: agent, body: body('a-2', 3_000_01) });
    expect(over.status).toBe(202);
    expect(over.json.payment.status).toBe('awaiting_card');
  });
});

describe('T-Bank adapter through the API (mock HTTP server, sandbox)', () => {
  it('adapter=tbank_business via env: accounts and statement sync go to the T-API paths with the sandbox token', async () => {
    const seen: string[] = [];
    const srv = http.createServer((req, res) => {
      seen.push(req.method + ' ' + req.url + ' ' + req.headers.authorization);
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url!.includes('/api/v1/statement')) res.end(JSON.stringify({ operations: [{ operationId: 'x1', typeOfOperation: 'Credit', accountAmount: 77.7, operationDate: '2026-12-13T10:00:00Z', payPurpose: 'Поступление', documentNumber: '9', accountCurrencyDigitalCode: '643', counterParty: { account: '40702810400000000002' } }] }));
      else res.end(JSON.stringify([
        { accountNumber: OUR, name: 'Основной', status: 'NORM', currency: '643', mainFlag: 'Y', bankBik: '044525974', accountType: 'Current', balance: { balance: 1663.48, realOtb: 1663.48, otb: 11663.48 } },
        { accountNumber: '40802810700009713374', name: 'Налог УСН', status: 'NORM', currency: '643', mainFlag: 'N', bankBik: '044525974', accountType: 'Cashbox', balance: { balance: 17270.75, realOtb: 17270.75, otb: 17270.75 } },
      ]));
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
    const url = 'http://127.0.0.1:' + (srv.address() as AddressInfo).port;
    const t = await makeHarness();
    try {
      Object.assign(t.bankEnv, { UPRAVA_BANK_ADAPTER: 'tbank_business', TBANK_SANDBOX_URL: url + '/openapi/sandbox' });
      const tok = await t.ownerWeb();
      const accs = (await t.call('GET', '/api/v1/bank/accounts', { token: tok })).json.items;
      expect(accs[0]).toMatchObject({ accountNumber: OUR, balanceMinor: 166_348, availableMinor: 166_348, overdraftMinor: 1_000_000, availableWithOverdraftMinor: 1_166_348 });
      expect(accs[1]).toMatchObject({ accountNumber: '40802810700009713374', balanceMinor: 1_727_075, availableMinor: 1_727_075, overdraftMinor: 0 });
      expect(accs.reduce((sum: number, x: any) => sum + Number(x.balanceMinor), 0)).toBe(1_893_423);
      const sync = await t.call('POST', '/api/v1/bank/statement/sync', { token: tok, body: { accountNumber: OUR } });
      expect(sync.json).toMatchObject({ inserted: 1, unmatched: 1 });
      expect(seen[0]).toBe('GET /openapi/sandbox/api/v4/bank-accounts Bearer TBankSandboxToken');
      expect(seen[1]).toMatch(/^GET \/openapi\/sandbox\/api\/v1\/statement\?accountNumber=\d{20}&from=.*Bearer TBankSandboxToken$/);
      const down = http.createServer((_q, s) => { s.writeHead(500); s.end('{}'); });
      await new Promise<void>((ok) => down.listen(0, '127.0.0.1', ok));
      t.bankEnv.TBANK_SANDBOX_URL = 'http://127.0.0.1:' + (down.address() as AddressInfo).port + '/openapi/sandbox';
      const e = await t.call('GET', '/api/v1/bank/accounts', { token: tok });
      expect([e.status, e.json.error.code]).toEqual([502, 'bank.unavailable']);
      down.close();
    } finally { srv.close(); }
  }, 60_000);
});
