/** Bank routes: accounts, statement sync, file imports, outgoing payments (approval-gated), invoices. */
import type { Hono } from 'hono';
import { parseStatementFile, ImportError, type CsvMapping, type FileEncoding, type ImportFormat } from '@uprava/bank-import';
import * as D from '@uprava/db';
import { DomainError, type Queryable } from '@uprava/db';
import type { Actor, Deps, Env } from './context';
import { canRead, opaActorKind, requireCompanyScope, seesAll, type Helpers } from './routes';
import { metricsFor } from './metrics';
import { BankReconciliationScheduler } from './reconciliation';

export function registerBankRoutes(app: Hono<Env>, deps: Deps, now: () => Date, h: Helpers): void {
  const { db } = deps;
  const { body, str, optStr, optInt, requireOwner, audit, authzInput } = h;
  const dispatchDeps = async (actor?: Actor) => ({
    bank: await deps.bank.get(), holdingId: deps.holdingId,
    actor: actor ? { kind: actor.kind === 'agent' ? ('agent' as const) : ('owner' as const), id: actor.id } : undefined,
    reauthorize: async (p: D.BankPaymentRow, q: Queryable) => {
      const input = await authzInput(q, { kind: 'system', id: 'bank' }, { class: 'payment.outgoing', companyId: p.company_id, amountMinor: Number(p.amount_minor), extra: { portfolio: 'commercial', external: true } });
      return (await deps.opa.evaluate('uprava/authz/decision', input)).allow;
    },
  });

  app.get('/api/v1/bank/config', async (c) => {
    requireOwner(c.get('actor'));
    const cfg = await deps.bank.config();
    const present = await deps.bank.secretsPresent();
    return c.json({ adapter: cfg.adapter, environment: cfg.environment, paymentMode: cfg.paymentMode, baseUrl: cfg.environment === 'production' ? cfg.baseUrl : cfg.sandboxUrl,
      securedBaseUrl: cfg.environment === 'production' ? cfg.securedBaseUrl : cfg.sandboxSecuredUrl, tokenRef: cfg.tokenRef, secretsResolve: present });
  });

  app.get('/api/v1/bank/accounts', async (c) => {
    requireOwner(c.get('actor'));
    return c.json({ items: await (await deps.bank.get()).listAccounts() });
  });

  /** Pulls the statement through the active adapter and reconciles. Page by page; each page is its own transaction. */
  app.post('/api/v1/bank/statement/sync', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const accountNumber = str(b.accountNumber, 'accountNumber');
    const from = b.from ? new Date(str(b.from, 'from')) : new Date(now().getTime() - 35 * 86_400_000);
    const to = b.to ? new Date(str(b.to, 'to')) : undefined;
    if (Number.isNaN(from.getTime()) || (to && Number.isNaN(to.getTime()))) throw new DomainError('validation', 422, { field: 'from' });
    const bank = await deps.bank.get();
    const metrics = metricsFor(db);
    const total = { total: 0, inserted: 0, duplicates: 0, matched: 0, unmatched: 0 };
    let cursor: string | undefined; let pages = 0;
    do {
      const page = await bank.getStatement({ accountNumber, from, to, cursor });
      const r = await db.tx((q) => D.ingestBankOperations(q, deps.holdingId, page.operations));
      for (const k of Object.keys(total) as Array<keyof typeof total>) total[k] += r[k];
      cursor = page.nextCursor; pages++;
    } while (cursor && pages < 50);
    metrics.bankOps.inc({ kind: 'sync', result: cursor ? 'truncated' : 'done' });
    await audit(db, a, 'bank.statement.sync', 'bank_account', accountNumber, { decision: 'executed', payload: { ...total, pages, adapter: bank.kind } });
    return c.json({ ...total, pages, truncated: !!cursor });
  });

  /** «Загрузки»: statement files (1C ClientBankExchange / CSV), bank-agnostic. JSON body with base64 content. */
  app.post('/api/v1/bank/imports', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const content = str(b.contentBase64, 'contentBase64');
    const maxBytes = await D.getSetting<number>(db, 'bank.import.max_bytes');
    let parsed;
    try {
      parsed = parseStatementFile(Buffer.from(content, 'base64'), {
        maxBytes, format: optStr(b.format) as ImportFormat | undefined, accountNumber: optStr(b.accountNumber), encoding: optStr(b.encoding) as FileEncoding | undefined,
        csvMapping: (b.csvMapping && typeof b.csvMapping === 'object' ? b.csvMapping : undefined) as Partial<CsvMapping> | undefined,
      });
    } catch (e) {
      metricsFor(db).bankOps.inc({ kind: 'import', result: 'rejected' });
      if (e instanceof ImportError) throw new DomainError(e.code, 422, { line: e.line, message: e.message });
      throw e;
    }
    const r = await db.tx(async (q) => {
      const x = await D.recordImportAndIngest(q, deps.holdingId, { fileSha256: parsed.fileSha256, format: parsed.format, filename: optStr(b.filename), encoding: parsed.encoding, accounts: parsed.accounts, skipped: parsed.skipped, importedBy: a.personId }, parsed.operations);
      await audit(q, a, 'bank.import', 'bank_import', x.importId, { decision: 'executed', payload: { format: parsed.format, sha256: parsed.fileSha256, duplicateFile: x.duplicateFile, ...x.result } });
      return x;
    });
    metricsFor(db).bankOps.inc({ kind: 'import', result: r.duplicateFile ? 'duplicate' : 'imported' });
    return c.json({ format: parsed.format, encoding: parsed.encoding, accounts: parsed.accounts, skipped: parsed.skipped, fileSha256: parsed.fileSha256, ...r }, r.duplicateFile ? 200 : 201);
  });

  app.get('/api/v1/bank/operations', async (c) => {
    requireOwner(c.get('actor'));
    return c.json({ items: await D.listBankOperations(db, { status: c.req.query('status'), accountNumber: c.req.query('accountNumber') }) });
  });

  // ── outgoing payments: request → (OPA allow | owner card) → re-check → bank ──
  app.post('/api/v1/bank/payments', async (c) => {
    const a = c.get('actor');
    if (a.kind === 'observer' && !a.delegated) throw new DomainError('auth.read_only', 403);
    const b = await body(c);
    const companyId = a.kind === 'agent' ? a.companyId! : str(b.companyId, 'companyId');
    requireCompanyScope(a, companyId);
    const amountMinor = optInt(b.amountMinor, 'amountMinor');
    const rcp = (b.recipient ?? {}) as Record<string, unknown>;
    const out = await db.tx(async (q: Queryable) => {
      const { payment, duplicate } = await D.createBankPayment(q, {
        companyId, initiativeId: optStr(b.initiativeId), idempotencyKey: str(b.idempotencyKey, 'idempotencyKey'), fromAccount: str(b.fromAccount, 'fromAccount'),
        recipient: { name: str(rcp.name, 'recipient.name'), inn: str(rcp.inn, 'recipient.inn'), kpp: optStr(rcp.kpp), bik: str(rcp.bik, 'recipient.bik'), account: str(rcp.account, 'recipient.account'), corrAccount: optStr(rcp.corrAccount), bankName: optStr(rcp.bankName) },
        purpose: str(b.purpose, 'purpose'), amountMinor: amountMinor ?? 0, createdBy: a.id,
      });
      if (duplicate && payment.status !== 'requested') return { payment, decision: 'existing' as const, card: payment.card_id ? await D.getCard(q, payment.card_id) : null };
      if (!duplicate) await audit(q, a, 'bank.payment.request', 'bank_payment', payment.id, { companyId, decision: 'card', payload: { amountMinor, idempotencyKey: payment.idempotency_key } });
      const input = await authzInput(q, { kind: opaActorKind(a), id: a.id }, { class: 'payment.outgoing', companyId, amountMinor, extra: { portfolio: 'commercial', external: true } });
      const d = await deps.opa.evaluate('uprava/authz/decision', input);
      if (d.allow) {
        const p = await D.approveBankPayment(q, payment.id, { kind: 'opa_allow', decisionId: d.decisionId });
        await audit(q, a, 'bank.payment.approve', 'bank_payment', payment.id, { companyId, decision: 'allow', opaDecisionId: d.decisionId });
        return { payment: p, decision: 'allow' as const, card: null };
      }
      if (d.require_card) {
        const params = { class: 'payment.outgoing', companyId, amountMinor, portfolio: 'commercial', bankPaymentId: payment.id, requestHash: payment.request_hash,
          recipient: { name: payment.recipient.name, inn: payment.recipient.inn, account: payment.recipient.account }, purpose: payment.purpose, fromAccount: payment.from_account };
        const { card } = await D.createCard(q, { cardType: 'action', actionClass: 'payment.outgoing', companyId, initiativeId: optStr(b.initiativeId), amountMinor, params, createdBy: { kind: a.kind === 'agent' ? 'agent' : 'owner', id: a.id }, now: now() });
        await D.markAwaitingCard(q, payment.id, card.id);
        await audit(q, a, 'card.create', 'decision_card', card.id, { companyId, decision: 'card', opaDecisionId: d.decisionId, payload: { code: card.code, class: 'payment.outgoing', amountMinor } });
        return { payment: await D.getBankPayment(q, payment.id), decision: 'card' as const, card };
      }
      await D.rejectBankPayment(q, payment.id);
      await audit(q, a, 'bank.payment.deny', 'bank_payment', payment.id, { companyId, decision: 'deny', opaDecisionId: d.decisionId, payload: { reasons: d.reasons } });
      return { payment: await D.getBankPayment(q, payment.id), decision: 'deny' as const, card: null, reasons: d.reasons, opaDecisionId: d.decisionId };
    });
    metricsFor(db).bankOps.inc({ kind: 'payment', result: out.decision });
    if (out.decision === 'deny') throw new DomainError('opa.denied', 403, { reasons: out.reasons, opaDecisionId: out.opaDecisionId });
    if (out.decision === 'allow') {
      const r = await D.dispatchBankPayment(db, await dispatchDeps(a), out.payment.id);
      metricsFor(db).bankOps.inc({ kind: 'payment_send', result: r.sent ? 'sent' : 'not_sent' });
      return c.json({ decision: 'allow', payment: r.payment, sent: r.sent }, 201);
    }
    return c.json({ decision: out.decision, payment: out.payment, card: out.card }, out.decision === 'card' ? 202 : 200);
  });

  app.get('/api/v1/bank/payments', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const companyId = c.req.query('companyId');
    if (companyId) canRead(a, companyId);
    const items = await D.listBankPayments(db, { companyId, status: c.req.query('status') });
    return c.json({ items: seesAll(a) ? items : items.filter((p) => (a.readable ?? [a.companyId]).includes(p.company_id)) });
  });
  app.get('/api/v1/bank/payments/:id', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const p = await D.getBankPayment(db, c.req.param('id'));
    canRead(a, p.company_id);
    return c.json(p);
  });

  /** Retry of the send step for an approved payment (e.g. after a failure before the call). Approval is re-verified. */
  app.post('/api/v1/bank/payments/:id/send', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const cur = await D.getBankPayment(db, c.req.param('id'));
    requireCompanyScope(a, cur.company_id);
    const r = await D.dispatchBankPayment(db, await dispatchDeps(a), cur.id);
    metricsFor(db).bankOps.inc({ kind: 'payment_send', result: r.sent ? 'sent' : 'not_sent' });
    return c.json({ payment: r.payment, sent: r.sent });
  });
  app.post('/api/v1/bank/payments/:id/refresh', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const cur = await D.getBankPayment(db, c.req.param('id'));
    requireCompanyScope(a, cur.company_id);
    return c.json(await D.refreshBankPayment(db, { bank: await deps.bank.get(), holdingId: deps.holdingId }, cur.id));
  });

  // ── invoices (incoming money; owner-only like /treasury/invoices) ──
  app.post('/api/v1/bank/invoices', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const b = await body(c);
    const companyId = str(b.companyId, 'companyId');
    requireCompanyScope(a, companyId);
    const payer = (b.payer && typeof b.payer === 'object' ? b.payer : undefined) as { name?: string; inn?: string; kpp?: string } | undefined;
    const r = await D.issueBankInvoice(db, { bank: await deps.bank.get() }, {
      companyId, initiativeId: optStr(b.initiativeId), idempotencyKey: str(b.idempotencyKey, 'idempotencyKey'),
      amountMinor: optInt(b.amountMinor, 'amountMinor') ?? 0, description: str(b.description, 'description'), payer, dueDate: optStr(b.dueDate), accountNumber: optStr(b.accountNumber),
      emails: Array.isArray(b.emails) ? b.emails.filter((x): x is string => typeof x === 'string') : undefined,
    });
    if (!r.duplicate) await audit(db, a, 'bank.invoice.create', 'bank_invoice', r.invoice.id, { companyId: r.invoice.company_id, decision: 'executed', payload: { amountMinor: Number(r.invoice.amount_minor), invoiceNumber: r.invoice.invoice_number } });
    return c.json(r, r.duplicate ? 200 : 201);
  });
  app.get('/api/v1/bank/invoices', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const companyId = c.req.query('companyId');
    if (companyId) canRead(a, companyId);
    const items = await D.listBankInvoices(db, { companyId });
    return c.json({ items: seesAll(a) ? items : items.filter((inv) => (a.readable ?? [a.companyId]).includes(inv.company_id)) });
  });
  app.post('/api/v1/bank/invoices/:id/refresh', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const invId = c.req.param('id');
    if (!seesAll(a)) {
      const cur = await D.one<{ company_id: string }>(db, 'SELECT company_id FROM bank_invoices WHERE id::text = $1', [invId]);
      if (!cur) throw new DomainError('not_found', 404);
      requireCompanyScope(a, cur.company_id);
    }
    return c.json(await D.refreshBankInvoice(db, { bank: await deps.bank.get(), holdingId: deps.holdingId }, invId));
  });

  // ── automatic reconciliation & budget control (ROADMAP 4.4) ──
  const reconciler = deps.reconciliation ?? new BankReconciliationScheduler({ db, bank: deps.bank, holdingId: deps.holdingId }, now, { intervalMs: 0 });
  app.get('/api/v1/bank/reconciliation/status', async (c) => {
    requireOwner(c.get('actor'));
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? 10) || 10));
    const items = await D.listReconciliationRuns(db, deps.holdingId, limit);
    return c.json({
      scheduler: { active: reconciler.isActive(), ...reconciler.config },
      latest: items[0] ?? null,
      items,
    });
  });
  app.post('/api/v1/bank/reconciliation/run', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const run = await reconciler.runOnce('manual', a);
    return c.json({ run });
  });
}
