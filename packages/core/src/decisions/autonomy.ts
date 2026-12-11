/** Autonomy L1–L3 per company × action class (Δ7). Thresholds come from settings. */
import type { AutonomyLevel } from '../domain';

export interface AutonomyState {
  companyId: string;
  actionClass: string;
  level: AutonomyLevel;
  consecutiveApprovals: number;
  consecutiveRejections: number;
  promotedByCardId?: string;
}

export type AutonomyEvent =
  | { type: 'suggest_promotion'; from: AutonomyLevel; to: AutonomyLevel; approvals: number }
  | { type: 'auto_demoted'; from: AutonomyLevel; to: 'L1'; rejections: number; notify: 'telegram' };

export interface AutonomySettings { promoteAfterApprovals: number; demoteAfterRejections: number }

const next: Record<AutonomyLevel, AutonomyLevel | null> = { L1: 'L2', L2: 'L3', L3: null };

/** Card outcome for this class. A return (на доработку) breaks the approval streak. */
export function recordOutcome(s: AutonomyState, outcome: 'approved' | 'rejected' | 'returned', cfg: AutonomySettings) {
  const events: AutonomyEvent[] = [];
  let st = { ...s };
  if (outcome === 'approved') {
    st.consecutiveApprovals += 1;
    st.consecutiveRejections = 0;
    const to = next[st.level];
    // Suggest exactly when the streak reaches the threshold (and every further multiple).
    if (to && st.consecutiveApprovals % cfg.promoteAfterApprovals === 0) {
      events.push({ type: 'suggest_promotion', from: st.level, to, approvals: st.consecutiveApprovals });
    }
  } else {
    st.consecutiveApprovals = 0;
    if (outcome === 'rejected') {
      st.consecutiveRejections += 1;
      if (st.consecutiveRejections >= cfg.demoteAfterRejections && st.level !== 'L1') {
        events.push({ type: 'auto_demoted', from: st.level, to: 'L1', rejections: st.consecutiveRejections, notify: 'telegram' });
        st = { ...st, level: 'L1', promotedByCardId: undefined, consecutiveRejections: 0 };
      }
    }
  }
  return { state: st, events };
}

/** Raising is only by an owner card; lowering is immediate. L3 is never set without a card. */
export function setLevel(s: AutonomyState, to: AutonomyLevel, card?: { id: string; status: string; byOwner: boolean }): AutonomyState {
  const rank = { L1: 1, L2: 2, L3: 3 } as const;
  if (rank[to] > rank[s.level]) {
    if (!card || card.status !== 'APPROVED' || !card.byOwner) throw new Error(`raising to ${to} requires an approved owner card`);
    return { ...s, level: to, promotedByCardId: card.id, consecutiveApprovals: 0 };
  }
  return { ...s, level: to, promotedByCardId: to === 'L1' ? undefined : s.promotedByCardId };
}

/** UI label for L3 when not enabled (setting autonomy.l3.visible = by_rule). */
export const l3LabelKey = 'autonomy.l3.by_rule';
