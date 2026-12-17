/** Decision cards (frozen params, expiry, two-tap, TOTP) and «Всегда разрешать» rules. */
import { createHash, randomBytes } from 'node:crypto';
import { createRule, paramsHash, type ActorKind, type CardStatus, type DecisionChannel } from '@uprava/core';
import { json, one, type Queryable } from './client';
import { DomainError, guarded } from './errors';
import { getSetting } from './settings';

export interface CardRow {
  id: string; code: string; card_type: string; company_id: string | null; initiative_id: string | null; action_class: string;
  amount_minor: number | null; params: Record<string, unknown>; params_hash: string; status: CardStatus; requires_totp: boolean;
  expires_at: Date; first_tap_at: Date | null; second_tap_deadline: Date | null; decided_by: string | null;
  decided_via: DecisionChannel | null; decided_at: Date | null; totp_verified_at: Date | null; created_by_kind: ActorKind; created_by_id: string; created_at: Date;
}

const TTL_KEY: Record<string, string> = { money: 'decision.ttl.money', code: 'decision.ttl.code', constitution: 'decision.ttl.constitution' };
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface NewCard {
  cardType: string;
  actionClass: string;
  companyId?: string | null;
  initiativeId?: string | null;
  amountMinor?: number | null;
  params: Record<string, unknown>;
  createdBy: { kind: ActorKind; id: string };
  ttlGroup?: 'money' | 'code' | 'constitution';
  now?: Date;
}

/** Creates a card; returns the opaque button token once (only its hash is stored). */
export async function createCard(q: Queryable, c: NewCard): Promise<{ card: CardRow; token: string }> {
  const ctx = { companyId: c.companyId ?? null };
  const ttl = await getSetting<number>(q, TTL_KEY[c.ttlGroup ?? 'money']!, ctx);
  const threshold = await getSetting<number>(q, 'confirm.totp.threshold', ctx);
  const now = c.now ?? new Date();
  const seq = (await one<{ n: number }>(q, `SELECT nextval('decision_card_seq')::int AS n`))!.n;
  const token = randomBytes(24).toString('base64url');
  const card = await guarded(one<CardRow>(q, `
    INSERT INTO decision_cards(code, card_type, company_id, initiative_id, action_class, amount_minor, params, params_hash,
                               opaque_token_hash, requires_totp, expires_at, created_by_kind, created_by_id, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
  [`D-${String(seq).padStart(4, '0')}`, c.cardType, c.companyId ?? null, c.initiativeId ?? null, c.actionClass, c.amountMinor ?? null,
    json(c.params), paramsHash(c.params), sha256(token), c.amountMinor != null && c.amountMinor > threshold,
    new Date(now.getTime() + ttl * 1000), c.createdBy.kind, c.createdBy.id, now]));
  return { card: card!, token };
}

export async function getCard(q: Queryable, id: string): Promise<CardRow> {
  const r = await one<CardRow>(q, 'SELECT * FROM decision_cards WHERE id::text = $1 OR code = $1', [id]);
  if (!r) throw new DomainError('card.not_found', 404, { id });
  return r;
}

export async function getCardByToken(q: Queryable, token: string): Promise<CardRow> {
  const r = await one<CardRow>(q, 'SELECT * FROM decision_cards WHERE opaque_token_hash = $1', [sha256(token)]);
  if (!r) throw new DomainError('card.not_found', 404, {});
  return r;
}

export const listCards = (q: Queryable, f: { status?: string; companyId?: string } = {}) =>
  q.query<CardRow>(`SELECT * FROM decision_cards WHERE ($1::card_status IS NULL OR status = $1) AND ($2::uuid IS NULL OR company_id = $2)
    ORDER BY created_at DESC LIMIT 500`, [f.status ?? null, f.companyId ?? null]);

const OPEN: CardStatus[] = ['PENDING', 'AWAITING_SECOND_TAP'];

/** Marks an overdue card EXPIRED (effect never executes) and throws. */
async function ensureOpen(q: Queryable, c: CardRow, now: Date): Promise<void> {
  if (!OPEN.includes(c.status)) throw new DomainError('card.final', 409, { code: c.code, status: c.status });
  if (now >= new Date(c.expires_at)) {
    await q.query(`UPDATE decision_cards SET status = 'EXPIRED' WHERE id = $1`, [c.id]);
    throw new DomainError('card.expired', 409, { code: c.code });
  }
  if (paramsHash(c.params) !== c.params_hash) throw new DomainError('card.params_changed', 409, { code: c.code });
}

/** Two-tap, step 1: opens the confirmation window (`confirm.two_tap.window`, default 60 s). */
export async function confirmFirstTap(q: Queryable, id: string, now = new Date()): Promise<CardRow> {
  const c = await getCard(q, id);
  await ensureOpen(q, c, now);
  const windowS = await getSetting<number>(q, 'confirm.two_tap.window');
  return (await one<CardRow>(q, `UPDATE decision_cards SET status = 'AWAITING_SECOND_TAP', first_tap_at = $2, second_tap_deadline = $3 WHERE id = $1 RETURNING *`,
    [c.id, now, new Date(now.getTime() + windowS * 1000)]))!;
}

export interface Decide {
  decision: 'approve' | 'reject' | 'return';
  by: string;
  via: DecisionChannel;
  /** params hash the decider saw (protects against substitution). */
  shownParamsHash?: string;
  totpVerified?: boolean;
  now?: Date;
}

/** Channels where irreversible decisions need two taps (Δ6.1). */
export const TWO_TAP_CHANNELS: DecisionChannel[] = ['telegram_bot', 'telegram_miniapp'];

export async function decideCard(q: Queryable, id: string, d: Decide): Promise<CardRow> {
  const now = d.now ?? new Date();
  const c = await getCard(q, id);
  await ensureOpen(q, c, now);
  if (d.decision === 'approve') {
    if (d.shownParamsHash !== c.params_hash) throw new DomainError('card.params_changed', 409, { code: c.code });
    if (TWO_TAP_CHANNELS.includes(d.via)) {
      if (c.status !== 'AWAITING_SECOND_TAP' || !c.second_tap_deadline) throw new DomainError('card.first_tap_required', 409, { code: c.code });
      if (now > new Date(c.second_tap_deadline)) {
        await q.query(`UPDATE decision_cards SET status = 'PENDING', first_tap_at = NULL, second_tap_deadline = NULL WHERE id = $1`, [c.id]);
        throw new DomainError('card.window_passed', 409, { code: c.code });
      }
    }
    // the bot cannot take a TOTP code: such cards are approved only in the Mini App (with TOTP) or the web cabinet
    if (c.requires_totp && d.via === 'telegram_bot') throw new DomainError('card.totp_required', 403, { code: c.code, channel: 'telegram_bot' });
    if (c.requires_totp && d.via === 'telegram_miniapp' && !d.totpVerified) throw new DomainError('card.totp_required', 403, { code: c.code });
  }
  const status: CardStatus = d.decision === 'approve' ? 'APPROVED' : d.decision === 'reject' ? 'REJECTED' : 'RETURNED';
  return (await guarded(one<CardRow>(q, `UPDATE decision_cards SET status = $2, decided_by = $3, decided_via = $4, decided_at = $5,
      totp_verified_at = CASE WHEN $6 THEN $5::timestamptz ELSE totp_verified_at END WHERE id = $1 RETURNING *`,
  [c.id, status, d.by, d.via, now, d.totpVerified === true])))!;
}

export async function markExecuted(q: Queryable, id: string): Promise<CardRow> {
  return (await guarded(one<CardRow>(q, `UPDATE decision_cards SET status = 'EXECUTED' WHERE id = $1 AND status = 'APPROVED' RETURNING *`, [id])))!;
}

export async function expireDueCards(q: Queryable, now = new Date()): Promise<number> {
  const r = await q.query(`UPDATE decision_cards SET status = 'EXPIRED' WHERE status IN ('PENDING','AWAITING_SECOND_TAP') AND expires_at <= $1 RETURNING id`, [now]);
  return r.length;
}

// ── «Всегда разрешать» (Δ6.2) ──

export interface RuleRow {
  id: string; company_id: string; initiative_id: string | null; action_type: string; max_amount_minor: number | null;
  created_by_card_id: string; created_at: Date; expires_at: Date; remind_at: Date; reminder_sent_at: Date | null; revoked_at: Date | null;
}

/** Only from an owner-approved card; 90 days (rule.ttl), reminder 7 days before (rule.remind). */
export async function createAlwaysAllowRule(q: Queryable, cardId: string, ownerId: string, p: { initiativeId?: string; maxAmountMinor?: number; now?: Date } = {}): Promise<RuleRow> {
  const card = await getCard(q, cardId);
  if (!['APPROVED', 'EXECUTED'].includes(card.status) || card.decided_by !== ownerId) throw new DomainError('rule.owner_card_required', 409, { code: card.code });
  if (!card.company_id) throw new DomainError('rule.company_required', 422, { code: card.code });
  const ctx = { companyId: card.company_id };
  const active = (await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM always_allow_rules WHERE company_id = $1 AND revoked_at IS NULL AND expires_at > now()`, [card.company_id]))!.n;
  const now = p.now ?? new Date();
  let rule;
  try {
    rule = createRule({
      id: 'new', companyId: card.company_id, initiativeId: p.initiativeId ?? card.initiative_id ?? undefined, actionType: card.action_class,
      maxAmountMinor: p.maxAmountMinor, cardId: card.id, now,
      ttlSeconds: await getSetting<number>(q, 'rule.ttl'), remindSeconds: await getSetting<number>(q, 'rule.remind'),
      maxActive: await getSetting<number>(q, 'rule.max_active', ctx), maxAmountCeilingMinor: await getSetting<number>(q, 'rule.max_amount', ctx), activeCount: active,
    });
  } catch (e) {
    throw new DomainError('rule.invalid', 422, { message: (e as Error).message });
  }
  return (await guarded(one<RuleRow>(q, `INSERT INTO always_allow_rules(company_id, initiative_id, action_type, max_amount_minor, created_by_card_id, created_at, expires_at, remind_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
  [rule.companyId, rule.initiativeId ?? null, rule.actionType, rule.maxAmountMinor ?? null, rule.createdByCardId, rule.createdAt, rule.expiresAt, rule.remindAt])))!;
}

export const listRules = (q: Queryable, f: { companyId?: string; activeOnly?: boolean } = {}) =>
  q.query<RuleRow>(`SELECT * FROM always_allow_rules WHERE ($1::uuid IS NULL OR company_id = $1)
    AND (NOT $2 OR (revoked_at IS NULL AND expires_at > now())) ORDER BY created_at DESC`, [f.companyId ?? null, f.activeOnly ?? false]);

export async function revokeRule(q: Queryable, id: string): Promise<RuleRow> {
  const r = await one<RuleRow>(q, 'UPDATE always_allow_rules SET revoked_at = coalesce(revoked_at, now()) WHERE id = $1 RETURNING *', [id]).catch(() => undefined);
  if (!r) throw new DomainError('rule.not_found', 404, { id });
  return r;
}

export async function dueRuleReminders(q: Queryable, now = new Date()): Promise<RuleRow[]> {
  return q.query<RuleRow>(`SELECT * FROM always_allow_rules WHERE revoked_at IS NULL AND reminder_sent_at IS NULL AND remind_at <= $1 AND expires_at > $1`, [now]);
}

export async function markRuleReminded(q: Queryable, id: string, now = new Date()): Promise<void> {
  await q.query('UPDATE always_allow_rules SET reminder_sent_at = $2 WHERE id = $1', [id, now]);
}
