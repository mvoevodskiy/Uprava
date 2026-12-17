import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BankError, MockBankAdapter, TBANK_SANDBOX_TOKEN, TBankBusinessAdapter, bankConfigFrom, createBankPort, minorToRub, operationFingerprint, rubToMinor, type BankCallEvent } from '../src/index';

interface Seen { method: string; url: string; headers: http.IncomingHttpHeaders; body: any }
let server: http.Server;
let base: string;
let seen: Seen[] = [];
let handler: (req: Seen) => { status: number; json?: unknown; delayMs?: number } = () => ({ status: 200, json: {} });

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const s: Seen = { method: req.method!, url: req.url!, headers: req.headers, body: raw ? JSON.parse(raw) : undefined };
      seen.push(s);
      const r = handler(s);
      setTimeout(() => { res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(r.json === undefined ? '' : JSON.stringify(r.json)); }, r.delayMs ?? 0);
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((ok) => server.close(() => ok())));
beforeEach(() => { seen = []; handler = () => ({ status: 200, json: {} }); });

const SECRET = 'prod-token-SECRET-123';
const make = (o: Partial<ConstructorParameters<typeof TBankBusinessAdapter>[0]> = {}, events: BankCallEvent[] = []) => new TBankBusinessAdapter({
  environment: 'sandbox', baseUrl: base + '/openapi/sandbox', securedBaseUrl: base + '/openapi/sandbox/secured', token: () => undefined, paymentMode: 'draft',
  timeoutMs: 2000, onCall: (e) => { events.push(e); }, ...o,
});
const RCP = { name: 'ООО Ромашка', inn: '7707083893', kpp: '770701001', bik: '044525225', account: '40702810400000000002', corrAccount: '30101810400000000225' };
const PAY = { id: 'pay-1', documentNumber: 17, fromAccount: '40702810000000000001', recipient: RCP, purpose: 'Оплата по договору 5', amountMinor: 1_234_567 };

describe('money helpers', () => {
  it('rubles ↔ kopecks without float drift', () => {
    expect(rubToMinor(0.1 + 0.2)).toBe(30);
    expect(rubToMinor('1 234,50')).toBe(123_450);
    expect(rubToMinor(19.99)).toBe(1999);
    expect(minorToRub(1_234_567)).toBe(12345.67);
    expect(() => minorToRub(1.5)).toThrow(BankError);
  });
});

describe('T-Bank Business adapter (mock HTTP server)', () => {
  it('accounts: GET /api/v4/bank-accounts, sandbox token, request id, balances in kopecks', async () => {
    handler = () => ({ status: 200, json: [{ accountNumber: '40702810000000000001', name: 'Основной', status: 'NORM', tariffName: 'T', tariffCode: 'T1', currency: '643', createdOn: '2024-01-01', mainFlag: 'Y', bankBik: '044525974', accountType: 'Current', balance: { balance: 1000.5, realOtb: 900.25, otb: 900.25, authorized: 0, pendingPayments: 0, pendingRequisitions: 0 } }] });
    const events: BankCallEvent[] = [];
    const a = await make({}, events).listAccounts();
    expect(a).toEqual([expect.objectContaining({ accountNumber: '40702810000000000001', main: true, balanceMinor: 100_050, availableMinor: 90_025, overdraftMinor: 0, availableWithOverdraftMinor: 90_025, currency: '643' })]);
    expect(seen[0]).toMatchObject({ method: 'GET', url: '/openapi/sandbox/api/v4/bank-accounts' });
    expect(seen[0]!.headers.authorization).toBe('Bearer ' + TBANK_SANDBOX_TOKEN);
    expect(seen[0]!.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ adapter: 'tbank_business', operation: 'accounts', method: 'GET', path: '/api/v4/bank-accounts', status: 200, ok: true });
  });

  it('accounts: own funds come from realOtb, overdraft (otb - realOtb) is a separate field and never part of own funds', async () => {
    handler = () => ({ status: 200, json: [
      { accountNumber: '40802810200009677279', name: 'Рублевый счет', status: 'NORM', currency: '643', mainFlag: 'Y', bankBik: '044525974', accountType: 'Current', balance: { balance: 1663.48, realOtb: 1663.48, otb: 11663.48, authorized: 0, pendingPayments: 0, pendingRequisitions: 0 } },
      { accountNumber: '40802810700009713374', name: 'Налог УСН', status: 'NORM', currency: '643', mainFlag: 'N', bankBik: '044525974', accountType: 'Cashbox', balance: { balance: 17270.75, realOtb: 17270.75, otb: 17270.75, authorized: 0, pendingPayments: 0, pendingRequisitions: 0 } },
      { accountNumber: '40802810000000000003', name: 'Без realOtb', status: 'NORM', currency: '643', mainFlag: 'N', bankBik: '044525974', accountType: 'Current', balance: { balance: 50, otb: 5050 } },
    ] });
    const [main, tax, legacy] = await make().listAccounts();
    expect(main).toMatchObject({ balanceMinor: 166_348, availableMinor: 166_348, overdraftMinor: 1_000_000, availableWithOverdraftMinor: 1_166_348 });
    expect(tax).toMatchObject({ balanceMinor: 1_727_075, availableMinor: 1_727_075, overdraftMinor: 0, availableWithOverdraftMinor: 1_727_075 });
    expect(legacy).toMatchObject({ balanceMinor: 5_000, availableMinor: 5_000, overdraftMinor: 500_000 });
    expect(main!.availableMinor + tax!.availableMinor).toBe(1_893_423);
    expect(main!.balanceMinor + tax!.balanceMinor).not.toBe(2_893_423);
  });

  it('statement: query params, cursor paging, Credit/Debit normalization, balances only on the first page', async () => {
    const op = (id: string, t: string, amt: number, extra: object = {}) => ({ operationId: id, typeOfOperation: t, accountAmount: amt, operationDate: '2026-12-10T09:00:00Z', payPurpose: 'Оплата по счету № 5', documentNumber: '000012', counterParty: { name: 'ООО Клиент', inn: '7707083893', account: '40702810400000000002', bankBic: '044525225' }, accountCurrencyDigitalCode: '643', ...extra });
    handler = (r) => r.url.includes('cursor=c1')
      ? { status: 200, json: { operations: [op('o3', 'Debit', 10.01)] } }
      : { status: 200, json: { balances: { balanceBegin: 100, balanceEnd: 250.5 }, nextCursor: 'c1', operations: [op('o1', 'Credit', 500), op('o2', 'Debit', 349.5)] } };
    const bank = make({ statementPageLimit: 2 });
    const p1 = await bank.getStatement({ accountNumber: '40702810000000000001', from: new Date('2026-12-01T00:00:00Z'), to: new Date('2026-12-14T00:00:00Z') });
    const u = new URL('http://x' + seen[0]!.url);
    expect(u.pathname).toBe('/openapi/sandbox/api/v1/statement');
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ accountNumber: '40702810000000000001', from: '2026-12-01T00:00:00.000Z', to: '2026-12-14T00:00:00.000Z', limit: '2', operationStatus: 'Transaction', withBalances: 'true' });
    expect(p1.nextCursor).toBe('c1');
    expect([p1.openingBalanceMinor, p1.closingBalanceMinor]).toEqual([10_000, 25_050]);
    expect(p1.operations.map((o) => [o.direction, o.amountMinor, o.operationDate, o.documentNumber])).toEqual([['credit', 50_000, '2026-12-10', '000012'], ['debit', 34_950, '2026-12-10', '000012']]);
    expect(p1.operations[0]).toMatchObject({ source: 'api', sourceFormat: 'tbank_business', operationId: 'o1', counterparty: { inn: '7707083893', bik: '044525225' } });
    const p2 = await bank.getStatement({ accountNumber: '40702810000000000001', from: new Date('2026-12-01T00:00:00Z'), cursor: p1.nextCursor });
    expect(new URL('http://x' + seen[1]!.url).searchParams.get('withBalances')).toBeNull();
    expect(p2.operations).toHaveLength(1);
    expect(p2.nextCursor).toBeUndefined();
    await expect(bank.getStatement({ accountNumber: '123', from: new Date() })).rejects.toMatchObject({ code: 'bank.invalid_request' });
  });

  it('draft mode (default): POST /api/v1/payment/create with all required tax fields = "0", then POST /api/v1/payment/status', async () => {
    handler = (r) => r.url.endsWith('/payment/create') ? { status: 200, json: { documentId: '9f1c1c5e-0000-4000-8000-000000000001' } }
      : { status: 200, json: { result: [{ documentId: '9f1c1c5e-0000-4000-8000-000000000001', status: 'UNSIGNED' }], resultError: [] } };
    const bank = make();
    const s = await bank.submitPayment(PAY);
    expect(s).toEqual({ mode: 'draft', bankRef: '9f1c1c5e-0000-4000-8000-000000000001', status: 'draft' });
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/openapi/sandbox/api/v1/payment/create' });
    expect(seen[0]!.body).toMatchObject({ documentNumber: '17', amount: 12345.67, recipientName: 'ООО Ромашка', inn: '7707083893', kpp: '770701001', bankAcnt: '40702810400000000002', bankBik: '044525225',
      accountNumber: '40702810000000000001', paymentPurpose: 'Оплата по договору 5', taxPayerStatus: '0', kbk: '0', oktmo: '0', taxEvidence: '0', taxPeriod: '0', uin: '0', taxDocNumber: '0', taxDocDate: '0' });
    expect(await bank.getPaymentStatus(s.bankRef)).toEqual({ status: 'unsigned', message: undefined });
    expect(seen[1]).toMatchObject({ method: 'POST', url: '/openapi/sandbox/api/v1/payment/status', body: { documentIds: [s.bankRef] } });
  });

  it('pay mode: secured host POST /api/v1/payment/ruble-transfer/pay with our id as the bank dedupe key; status via GET /api/v1/payment/{id}', async () => {
    handler = (r) => r.method === 'POST' ? { status: 201 } : { status: 200, json: { status: 'EXECUTED' } };
    const bank = make({ paymentMode: 'pay' });
    const s = await bank.submitPayment(PAY);
    expect(s).toEqual({ mode: 'pay', bankRef: 'pay-1', status: 'in_progress' });
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/openapi/sandbox/secured/api/v1/payment/ruble-transfer/pay' });
    expect(seen[0]!.body).toMatchObject({ id: 'pay-1', from: { accountNumber: PAY.fromAccount }, to: { name: 'ООО Ромашка', inn: '7707083893', bik: '044525225', accountNumber: '40702810400000000002' }, amount: 12345.67, purpose: 'Оплата по договору 5', documentNumber: 17 });
    expect((await bank.getPaymentStatus('pay-1')).status).toBe('executed');
    expect(seen[1]).toMatchObject({ method: 'GET', url: '/openapi/sandbox/secured/api/v1/payment/pay-1' });
  });

  it('invoices: POST /api/v1/invoice/send and GET /api/v1/openapi/invoice/{id}/info', async () => {
    handler = (r) => r.method === 'POST' ? { status: 200, json: { invoiceId: 'inv-uuid', pdfUrl: 'https://pdf/1', incomingInvoiceUrl: 'https://pay/1' } } : { status: 200, json: { status: 'EXECUTED' } };
    const bank = make();
    const r = await bank.sendInvoice({ invoiceNumber: '42', items: [{ name: 'Услуга', priceMinor: 150_000, quantity: 2, unit: 'шт', vat: 'None' }], emails: ['a@b.ru'], payer: { inn: '7707083893' } });
    expect(r).toEqual({ invoiceId: 'inv-uuid', pdfUrl: 'https://pdf/1', paymentUrl: 'https://pay/1' });
    expect(seen[0]!.body).toMatchObject({ invoiceNumber: '42', items: [{ name: 'Услуга', price: 1500, amount: 2, unit: 'шт', vat: 'None' }], contacts: [{ email: 'a@b.ru' }] });
    expect(await bank.getInvoiceStatus('inv-uuid')).toBe('executed');
    expect(seen[1]!.url).toBe('/openapi/sandbox/api/v1/openapi/invoice/inv-uuid/info');
    await expect(bank.sendInvoice({ invoiceNumber: 'AB', items: [] })).rejects.toMatchObject({ code: 'bank.invalid_request' });
  });

  it('errors: 401/403/422/429 are definitive; 5xx and timeouts are not (the bank may have acted); errorId is kept', async () => {
    const bank = make();
    const codeOf = async (status: number) => { handler = () => ({ status, json: { errorId: 'e' + status, errorCode: 'X', errorMessage: 'm' } }); return bank.listAccounts().catch((e) => e as BankError); };
    expect(await codeOf(401)).toMatchObject({ code: 'bank.auth', opts: { definitive: true, bankErrorId: 'e401' } });
    expect(await codeOf(403)).toMatchObject({ code: 'bank.forbidden', opts: { definitive: true } });
    expect(await codeOf(422)).toMatchObject({ code: 'bank.validation', opts: { definitive: true, bankErrorCode: 'X' } });
    expect(await codeOf(429)).toMatchObject({ code: 'bank.rate_limited', opts: { definitive: true } });
    expect(await codeOf(500)).toMatchObject({ code: 'bank.unavailable', opts: { definitive: false } });
    handler = () => ({ status: 201, delayMs: 400 });
    const slow = make({ timeoutMs: 100, paymentMode: 'pay' });
    expect(await slow.submitPayment(PAY).catch((e) => e)).toMatchObject({ code: 'bank.timeout', opts: { definitive: false } });
  });

  it('production: token reference must resolve, secured methods need mTLS, and the token never reaches audit events', async () => {
    const events: BankCallEvent[] = [];
    const noToken = make({ environment: 'production', baseUrl: base + '/openapi', securedBaseUrl: base + '/secured' }, events);
    await expect(noToken.listAccounts()).rejects.toMatchObject({ code: 'bank.not_configured' });
    const prod = make({ environment: 'production', baseUrl: base + '/openapi', securedBaseUrl: base + '/secured', token: () => SECRET, paymentMode: 'pay' }, events);
    handler = () => ({ status: 200, json: [] });
    await prod.listAccounts();
    expect(seen[0]!.headers.authorization).toBe('Bearer ' + SECRET);
    await expect(prod.submitPayment(PAY)).rejects.toMatchObject({ code: 'bank.not_configured' }); // no client certificate
    expect(seen).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(SECRET);
    expect(() => make({ baseUrl: 'https://user:pw@host/openapi' })).toThrow(BankError);
  });

  it('validation before any network call', async () => {
    const bank = make({ paymentMode: 'pay' });
    await expect(bank.submitPayment({ ...PAY, amountMinor: 0 })).rejects.toMatchObject({ code: 'bank.invalid_request' });
    await expect(bank.submitPayment({ ...PAY, id: 'x'.repeat(65) })).rejects.toMatchObject({ code: 'bank.invalid_request' });
    await expect(bank.submitPayment({ ...PAY, purpose: 'x'.repeat(211) })).rejects.toMatchObject({ code: 'bank.invalid_request' });
    expect(seen).toHaveLength(0);
  });
});

describe('config & mock', () => {
  it('mock is the default; env beats settings; secrets are references only', () => {
    const get = (k: string) => ({ 'bank.adapter': 'tbank_business', 'bank.tbank.token_ref': 'vault://tbank/t', 'bank.http.timeout': 5 } as Record<string, unknown>)[k];
    expect(bankConfigFrom(() => undefined).adapter).toBe('mock');
    const c = bankConfigFrom(get, { UPRAVA_BANK_ADAPTER: 'mock', TBANK_TOKEN_REF: 'env:T' });
    expect(c).toMatchObject({ adapter: 'mock', environment: 'sandbox', paymentMode: 'draft', tokenRef: 'env:T', timeoutMs: 5000, baseUrl: 'https://business.tbank.ru/openapi', sandboxUrl: 'https://business.tbank.ru/openapi/sandbox' });
    expect(() => createBankPort({ ...bankConfigFrom(get), environment: 'production', tokenRef: null }, { resolveSecret: () => undefined })).toThrow(/token_ref/);
    const real = createBankPort(bankConfigFrom(get), { resolveSecret: () => undefined });
    expect(real.kind).toBe('tbank_business');
    expect(real.environment).toBe('sandbox');
  });

  it('mock bank: payment id dedupe, statement paging, fingerprint is stable across sources', async () => {
    const m = new MockBankAdapter('pay');
    const a = await m.submitPayment(PAY);
    expect(await m.submitPayment(PAY)).toEqual(a);
    await expect(m.submitPayment({ ...PAY, amountMinor: 1 })).rejects.toMatchObject({ code: 'bank.validation' });
    m.execute('pay-1', '2026-12-10');
    const page = await m.getStatement({ accountNumber: PAY.fromAccount, from: new Date('2026-12-01') });
    expect(page.operations).toHaveLength(1);
    const imported = { ...page.operations[0]!, source: 'import' as const, sourceFormat: '1c', operationId: undefined, documentNumber: '000017', counterparty: { account: RCP.account } };
    expect(operationFingerprint(imported)).toBe(operationFingerprint({ ...page.operations[0]!, counterparty: { account: RCP.account } }));
  });
});
