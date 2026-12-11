/** «Всегда разрешать» rules (Δ6.2): one action type, bounded area, created only by an owner card. */

export interface AlwaysAllowRule {
  id: string;
  companyId: string;
  initiativeId?: string;
  actionType: string;
  maxAmountMinor?: number;
  createdByCardId: string;
  createdAt: Date;
  expiresAt: Date;
  remindAt: Date;
  reminderSentAt?: Date;
  revokedAt?: Date;
}

export interface CreateRuleInput {
  id: string;
  companyId: string;
  initiativeId?: string;
  actionType: string;
  maxAmountMinor?: number;
  cardId: string;
  now: Date;
  /** settings rule.ttl / rule.remind / rule.max_active / rule.max_amount */
  ttlSeconds: number;
  remindSeconds: number;
  maxActive: number;
  maxAmountCeilingMinor: number;
  activeCount: number;
}

export function createRule(i: CreateRuleInput): AlwaysAllowRule {
  if (!i.companyId) throw new Error('rule needs a company: no global star');
  if (!i.actionType || /[*%]/.test(i.actionType)) throw new Error('rule needs one concrete action type');
  if (!i.cardId) throw new Error('rule is created only by an owner card');
  if (i.activeCount >= i.maxActive) throw new Error('too many active rules for this company');
  if (i.maxAmountMinor !== undefined && i.maxAmountMinor > i.maxAmountCeilingMinor) throw new Error('rule amount above rule.max_amount');
  const expiresAt = new Date(i.now.getTime() + i.ttlSeconds * 1000);
  const remindAt = new Date(Math.max(i.now.getTime(), expiresAt.getTime() - i.remindSeconds * 1000));
  return {
    id: i.id, companyId: i.companyId, initiativeId: i.initiativeId, actionType: i.actionType,
    maxAmountMinor: i.maxAmountMinor ?? i.maxAmountCeilingMinor, createdByCardId: i.cardId, createdAt: i.now, expiresAt, remindAt,
  };
}

export function isActive(r: AlwaysAllowRule, now: Date): boolean {
  return !r.revokedAt && now < r.expiresAt;
}

export function matchRule(
  rules: readonly AlwaysAllowRule[],
  a: { companyId: string; initiativeId?: string; actionType: string; amountMinor?: number },
  now: Date,
): AlwaysAllowRule | undefined {
  return rules.find((r) => isActive(r, now) && r.companyId === a.companyId && r.actionType === a.actionType
    && (!r.initiativeId || r.initiativeId === a.initiativeId)
    && (a.amountMinor === undefined || r.maxAmountMinor === undefined || a.amountMinor <= r.maxAmountMinor));
}

/** Rules that need the "expires soon" Telegram reminder now. */
export function dueReminders(rules: readonly AlwaysAllowRule[], now: Date): AlwaysAllowRule[] {
  return rules.filter((r) => isActive(r, now) && !r.reminderSentAt && now >= r.remindAt);
}
