/** Telegram bot channel: card notification outbox and processed-update dedupe (008_telegram.sql). */
import { one, type Queryable } from './client';
import type { CardRow } from './cards';

export type TelegramMessageState = 'pending' | 'sent' | 'failed' | 'closed';
export interface TelegramCardMessage {
  card_id: string; chat_id: number; message_id: number | null; state: TelegramMessageState; attempts: number;
  shown_status: string | null; last_error: string | null; created_at: Date; updated_at: Date;
}
const COLS = `card_id, chat_id::float8 AS chat_id, message_id::float8 AS message_id, state, attempts, shown_status, last_error, created_at, updated_at`;
const norm = (r: TelegramCardMessage | undefined) => r && { ...r, chat_id: Number(r.chat_id), message_id: r.message_id == null ? null : Number(r.message_id) };

/** Retries for a failed send / edit before the outbox gives up on that card. */
export const TELEGRAM_MAX_ATTEMPTS = 5;

/** Open, unexpired cards that have no message yet (or whose send failed and may be retried). */
export const cardsToNotify = (q: Queryable, now: Date, limit = 20) => q.query<CardRow>(`
  SELECT c.* FROM decision_cards c LEFT JOIN telegram_card_messages m ON m.card_id = c.id
   WHERE c.status IN ('PENDING','AWAITING_SECOND_TAP') AND c.expires_at > $1
     AND (m.card_id IS NULL OR (m.state = 'failed' AND m.message_id IS NULL AND m.attempts < $2))
   ORDER BY c.created_at LIMIT $3`, [now, TELEGRAM_MAX_ATTEMPTS, limit]);

/** Claims a card for sending; returns undefined when another dispatcher already holds it (no double message). */
export async function claimTelegramCard(q: Queryable, cardId: string, chatId: number): Promise<TelegramCardMessage | undefined> {
  return norm(await one<TelegramCardMessage>(q, `
    INSERT INTO telegram_card_messages(card_id, chat_id, state, attempts) VALUES ($1, $2, 'pending', 1)
    ON CONFLICT (card_id) DO UPDATE SET state = 'pending', attempts = telegram_card_messages.attempts + 1, chat_id = EXCLUDED.chat_id, updated_at = now()
      WHERE telegram_card_messages.state = 'failed' AND telegram_card_messages.message_id IS NULL
    RETURNING ${COLS}`, [cardId, chatId]));
}

export async function markTelegramSent(q: Queryable, cardId: string, messageId: number, shownStatus: string): Promise<void> {
  await q.query(`UPDATE telegram_card_messages SET state = 'sent', message_id = $2, shown_status = $3, last_error = NULL, attempts = 0, updated_at = now() WHERE card_id = $1`, [cardId, messageId, shownStatus]);
}
export async function markTelegramFailed(q: Queryable, cardId: string, error: string): Promise<void> {
  await q.query(`UPDATE telegram_card_messages SET state = CASE WHEN message_id IS NULL THEN 'failed' ELSE state END, last_error = $2,
    attempts = CASE WHEN message_id IS NULL THEN attempts ELSE attempts + 1 END, updated_at = now() WHERE card_id = $1`, [cardId, error.slice(0, 300)]);
}
export async function markTelegramShown(q: Queryable, cardId: string, shownStatus: string, close: boolean): Promise<void> {
  await q.query(`UPDATE telegram_card_messages SET shown_status = $2, state = CASE WHEN $3 THEN 'closed' ELSE state END, last_error = NULL, updated_at = now() WHERE card_id = $1`, [cardId, shownStatus, close]);
}

/** Sent messages whose card reached a final status (or expired) and still show buttons. */
export const telegramMessagesToClose = (q: Queryable, now: Date, limit = 20) => q.query<TelegramCardMessage & { card_status: string; card_expired: boolean }>(`
  SELECT m.card_id, m.chat_id::float8 AS chat_id, m.message_id::float8 AS message_id, m.state, m.attempts, m.shown_status, m.last_error, m.created_at, m.updated_at,
         c.status AS card_status, (c.expires_at <= $1) AS card_expired
    FROM telegram_card_messages m JOIN decision_cards c ON c.id = m.card_id
   WHERE m.state = 'sent' AND m.message_id IS NOT NULL AND m.attempts < $2
     AND (c.status NOT IN ('PENDING','AWAITING_SECOND_TAP') OR c.expires_at <= $1)
   ORDER BY m.updated_at LIMIT $3`, [now, TELEGRAM_MAX_ATTEMPTS, limit]).then((rows) => rows.map((r) => ({ ...r, chat_id: Number(r.chat_id), message_id: Number(r.message_id) })));

export const getTelegramCardMessage = async (q: Queryable, cardId: string) =>
  norm(await one<TelegramCardMessage>(q, `SELECT ${COLS} FROM telegram_card_messages WHERE card_id = $1`, [cardId]));

export async function telegramOutboxStats(q: Queryable): Promise<{ counts: Record<TelegramMessageState, number>; lastError: string | null; lastErrorAt: Date | null }> {
  const rows = await q.query<{ state: TelegramMessageState; n: number }>(`SELECT state, count(*)::int AS n FROM telegram_card_messages GROUP BY state`);
  const counts: Record<TelegramMessageState, number> = { pending: 0, sent: 0, failed: 0, closed: 0 };
  for (const r of rows) counts[r.state] = Number(r.n);
  const e = await one<{ last_error: string; updated_at: Date }>(q, `SELECT last_error, updated_at FROM telegram_card_messages WHERE last_error IS NOT NULL ORDER BY updated_at DESC LIMIT 1`);
  return { counts, lastError: e?.last_error ?? null, lastErrorAt: e?.updated_at ?? null };
}

/** Records a webhook update; false = already processed (Telegram retry). */
export async function recordTelegramUpdate(q: Queryable, updateId: number, kind: string): Promise<boolean> {
  const r = await one<{ update_id: string }>(q, `INSERT INTO telegram_updates(update_id, kind) VALUES ($1, $2) ON CONFLICT (update_id) DO NOTHING RETURNING update_id::text`, [updateId, kind]);
  return !!r;
}
export async function setTelegramUpdateOutcome(q: Queryable, updateId: number, outcome: string): Promise<void> {
  await q.query(`UPDATE telegram_updates SET outcome = $2 WHERE update_id = $1`, [updateId, outcome.slice(0, 120)]);
}
export async function forgetTelegramUpdate(q: Queryable, updateId: number): Promise<void> {
  await q.query(`DELETE FROM telegram_updates WHERE update_id = $1`, [updateId]);
}
