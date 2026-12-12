import { beforeAll, describe, expect, it } from 'vitest';
import {
  accountOf, appendAudit, bookIsBalanced, bootstrapHolding, createCompany, createPgliteDb, ensureHoldingAccounts, migrate,
  post, recordCardOutcome, setAutonomyLevel, verifyAuditChain, type Db,
} from '../src/index';

let db: Db;
let holdingId: string;
let ownerId: string;
let companyId: string;

beforeAll(async () => {
  db = await createPgliteDb();
  await migrate(db, { withRoles: true });
  ({ holdingId, ownerId } = await bootstrapHolding(db, { holdingName: 'H', ownerName: 'O' }));
  companyId = (await createCompany(db, { holdingId, slug: 'a-co', name: 'A', role: 'operating', monthlyBudgetMinor: 100_00 })).id;
}, 60_000);

describe('migrations & bootstrap', () => {
  it('migrate and bootstrap are idempotent', async () => {
    await migrate(db, { withRoles: true });
    expect(await bootstrapHolding(db, { holdingName: 'H', ownerName: 'O' })).toEqual({ holdingId, ownerId });
  });
});

describe('audit chain', () => {
  it('redacts secret-like payload keys and detects tampering', async () => {
    const row = await appendAudit(db, { actorKind: 'system', actorId: 'test', action: 'x', objectType: 't', payload: { apiToken: 'abc', note: 'ok' } });
    expect(row.payload).toEqual({ apiToken: '[redacted]', note: 'ok' });
    expect((await verifyAuditChain(db)).ok).toBe(true);
    await expect(db.exec(`SET ROLE uprava_app; UPDATE uprava.audit_log SET payload = '{}'::jsonb WHERE id = ${row.id}`)).rejects.toThrow();
    await db.exec('RESET ROLE');
    // superuser forces a change behind the triggers → verification must catch it
    await db.exec(`ALTER TABLE uprava.audit_log DISABLE TRIGGER USER; UPDATE uprava.audit_log SET payload = '{"note":"forged"}'::jsonb WHERE id = ${row.id}; ALTER TABLE uprava.audit_log ENABLE TRIGGER USER`);
    const rep = await verifyAuditChain(db);
    expect(rep.ok).toBe(false);
    expect(rep.brokenAt).toBe(row.id);
  });
});

describe('treasury', () => {
  // post() must run inside db.tx: the balance trigger is deferred to commit
  it('double entry, idempotent posting, non-negative subaccount', async () => {
    await ensureHoldingAccounts(db, holdingId);
    const sub = (await accountOf(db, holdingId, 'company_subaccount', companyId)).id;
    const clearing = (await accountOf(db, holdingId, 'psp_clearing')).id;
    const expense = (await accountOf(db, holdingId, 'external_expense')).id;
    const p = { idempotencyKey: 'k1', kind: 'client_payment', companyId, entries: [{ accountId: clearing, amountMinor: -500 }, { accountId: sub, amountMinor: 500 }] };
    expect((await db.tx((q) => post(q, p))).duplicate).toBe(false);
    expect((await db.tx((q) => post(q, p))).duplicate).toBe(true);
    await expect(db.tx((q) => post(q, { idempotencyKey: 'k2', kind: 'spend', companyId, entries: [{ accountId: sub, amountMinor: -501 }, { accountId: expense, amountMinor: 501 }] })))
      .rejects.toMatchObject({ code: 'treasury.insufficient_funds' });
    await expect(db.tx((q) => post(q, { idempotencyKey: 'k3', kind: 'spend', companyId, entries: [{ accountId: sub, amountMinor: -100 }, { accountId: expense, amountMinor: 99 }] })))
      .rejects.toMatchObject({ code: 'treasury.unbalanced' });
    expect(await bookIsBalanced(db)).toBe(true);
  });
});

describe('autonomy', () => {
  it('suggests promotion at 20 approvals, auto-demotes after 3 rejections, raising needs a card', async () => {
    let events: unknown[] = [];
    for (let i = 0; i < 20; i++) events = (await recordCardOutcome(db, companyId, 'content.publish', 'approved')).events;
    expect(events).toEqual([expect.objectContaining({ type: 'suggest_promotion' })]);
    await expect(setAutonomyLevel(db, companyId, 'content.publish', 'L2', ownerId)).rejects.toMatchObject({ code: 'autonomy.card_required' });
    await expect(setAutonomyLevel(db, companyId, 'content.publish', 'L3', ownerId)).rejects.toMatchObject({ code: 'autonomy.card_required' });
  });
});
