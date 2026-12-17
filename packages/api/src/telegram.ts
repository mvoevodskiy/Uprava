/**
 * Telegram bot channel for decision cards (Δ5, Δ6.1).
 *
 * - Outbox dispatcher: every open card gets one message in the owner's chat with inline buttons; when the card is decided
 *   anywhere (web, Mini App, bot) or expires, the message is rewritten with the outcome and the buttons disappear.
 * - Webhook: POST /api/v1/telegram/webhook, authenticated by X-Telegram-Bot-Api-Secret-Token (constant-time compare).
 *   Button presses are accepted only from the owner's Telegram user id in the owner's chat; retries are deduped by update_id.
 * - Approval in the bot is two-tap (confirm.two_tap.window) and pinned to the parameters fingerprint shown in the message;
 *   cards above the TOTP threshold cannot be approved in the bot (OPA + cards.ts), only rejected or returned.
 * The bot token is used only in the Bot API URL and never appears in errors, logs or responses.
 */
import { timingSafeEqual } from 'node:crypto';
import type { Hono } from 'hono';
import * as D from '@uprava/db';
import { DomainError } from '@uprava/db';
import type { Actor, Deps, Env } from './context';
import type { Helpers } from './routes';
import { logEvent } from './metrics';

// ── Bot API client ──

export type TelegramFetch = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

export class TelegramApiError extends Error {
  constructor(readonly method: string, readonly errorCode: number, readonly description: string) {
    super(`telegram ${method}: ${errorCode} ${description}`);
    this.name = 'TelegramApiError';
  }
}

export class TelegramClient {
  private readonly base: string;
  constructor(token: string, private readonly opts: { fetch?: TelegramFetch; apiBase?: string; timeoutMs?: number } = {}) {
    if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) throw new Error('TELEGRAM_BOT_TOKEN has an unexpected format');
    this.base = `${(opts.apiBase ?? 'https://api.telegram.org').replace(/\/+$/, '')}/bot${token}`;
  }

  async call<T = unknown>(method: string, payload: Record<string, unknown>): Promise<T> {
    const f: TelegramFetch = this.opts.fetch ?? ((url, init) => fetch(url, init));
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.opts.timeoutMs ?? 10_000);
    let status: number; let text: string;
    try {
      const res = await f(`${this.base}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: ctl.signal });
      status = res.status; text = await res.text();
    } catch (e) {
      // network errors may echo the URL (with the token): keep only the error class
      throw new TelegramApiError(method, 0, e instanceof Error && e.name === 'AbortError' ? 'timeout' : 'network error');
    } finally { clearTimeout(timer); }
    let body: { ok?: boolean; result?: T; error_code?: number; description?: string } = {};
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    if (!body.ok) throw new TelegramApiError(method, body.error_code ?? status, (body.description ?? 'unexpected response').slice(0, 200));
    return body.result as T;
  }
}

export interface TelegramConfig {
  client: TelegramClient;
  /** X-Telegram-Bot-Api-Secret-Token value registered with setWebhook (1–256 chars of A-Z a-z 0-9 _ -). */
  webhookSecret: string;
  /** Owner's private chat with the bot; defaults to the owner's telegram_user_id. */
  ownerChatId?: number;
  /** Public HTTPS address of Uprava (for the «Открыть в Управе» button and setWebhook). */
  publicUrl?: string;
}

export const WEBHOOK_SECRET_RE = /^[A-Za-z0-9_-]{16,256}$/;

/** Builds the bot config from the environment; undefined when the bot is not configured (feature off). */
export function telegramConfigFromEnv(env: Record<string, string | undefined>, fetchImpl?: TelegramFetch): TelegramConfig | undefined {
  const token = env.TELEGRAM_BOT_TOKEN; const secret = env.TELEGRAM_WEBHOOK_SECRET;
  if (!token || !secret) return undefined;
  if (!WEBHOOK_SECRET_RE.test(secret)) throw new Error('TELEGRAM_WEBHOOK_SECRET must be 16-256 characters of A-Z a-z 0-9 _ -');
  const chat = env.UPRAVA_OWNER_TG_CHAT_ID ? Number(env.UPRAVA_OWNER_TG_CHAT_ID) : undefined;
  if (chat !== undefined && !Number.isSafeInteger(chat)) throw new Error('UPRAVA_OWNER_TG_CHAT_ID must be an integer');
  return {
    client: new TelegramClient(token, { fetch: fetchImpl, apiBase: env.TELEGRAM_API_BASE, timeoutMs: env.TELEGRAM_TIMEOUT_MS ? Number(env.TELEGRAM_TIMEOUT_MS) : undefined }),
    webhookSecret: secret, ownerChatId: chat, publicUrl: env.UPRAVA_PUBLIC_URL?.replace(/\/+$/, '') || undefined,
  };
}

// ── rendering ──

type T = (key: string, values?: Record<string, string | number>) => string;
type Op = 'a' | 'c' | 'r' | 't';
export const FINGERPRINT_LEN = 8;
const fp = (c: Pick<D.CardRow, 'params_hash'>) => c.params_hash.slice(0, FINGERPRINT_LEN);
export const callbackData = (op: Op, c: Pick<D.CardRow, 'code' | 'params_hash'>) => `u:${op}:${c.code}:${fp(c)}`;
export function parseCallback(data: string): { op: Op; code: string; fingerprint: string } | undefined {
  const m = /^u:([acrt]):(D-\d{1,10}):([0-9a-f]{8})$/.exec(data);
  return m ? { op: m[1] as Op, code: m[2]!, fingerprint: m[3]! } : undefined;
}

const OPEN = ['PENDING', 'AWAITING_SECOND_TAP'];
interface RenderCtx { t: T; money: (minor: number) => string; locale: string; timeZone: string; publicUrl?: string; now: Date }

export function renderCardMessage(card: D.CardRow, ctx: RenderCtx, mode: 'open' | 'confirm' = 'open'): { text: string; reply_markup: { inline_keyboard: Array<Array<Record<string, string>>> } } {
  const { t } = ctx;
  const typeLabel = t(`ui.card_type.${card.card_type}`);
  const lines = [t('telegram.card.title', { code: card.code })];
  lines.push(t('telegram.card.type', { type: typeLabel.startsWith('ui.') ? card.card_type : typeLabel, action: card.action_class }));
  if (card.amount_minor != null) lines.push(t('telegram.card.amount', { amount: ctx.money(Number(card.amount_minor)) }));
  const expires = new Intl.DateTimeFormat(ctx.locale, { timeZone: ctx.timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(new Date(card.expires_at));
  const expired = new Date(card.expires_at) <= ctx.now;
  const final = !OPEN.includes(card.status) || expired;
  lines.push(t('telegram.card.fingerprint', { fingerprint: fp(card) }));
  if (!final) {
    lines.push(t('telegram.card.expires', { time: expires }));
    if (card.requires_totp) lines.push(t('telegram.card.totp_elsewhere'));
    if (mode === 'confirm') lines.push(t('telegram.card.confirm_hint'));
  } else {
    lines.push(t('telegram.status.' + (expired && OPEN.includes(card.status) ? 'EXPIRED' : card.status).toLowerCase()));
  }
  const kb: Array<Array<Record<string, string>>> = [];
  if (!final) {
    const row: Array<Record<string, string>> = [];
    if (!card.requires_totp) row.push(mode === 'confirm'
      ? { text: t('telegram.btn.confirm'), callback_data: callbackData('c', card) }
      : { text: t('telegram.btn.approve'), callback_data: callbackData('a', card) });
    row.push({ text: t('telegram.btn.reject'), callback_data: callbackData('r', card) });
    kb.push(row);
    kb.push([{ text: t('telegram.btn.return'), callback_data: callbackData('t', card) }]);
  }
  if (ctx.publicUrl && /^https:\/\//.test(ctx.publicUrl)) kb.push([{ text: t('telegram.btn.open'), url: `${ctx.publicUrl}/#/decisions/${encodeURIComponent(card.code)}` }]);
  return { text: lines.join('\n'), reply_markup: { inline_keyboard: kb } };
}

// ── service: dispatcher + webhook handling ──

export interface TelegramFlows {
  /** Same path as POST /cards/:id/confirm (two-tap step 1). */
  firstTap(a: Actor, cardId: string): Promise<D.CardRow>;
  /** Same path as POST /cards/:id/decide (OPA, effects, audit, autonomy, post-commit bank / forge dispatch). */
  decide(a: Actor, cardId: string, b: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export interface DispatchResult { enabled: boolean; reason?: 'not_configured' | 'disabled' | 'no_chat'; sent: number; failed: number; closed: number }

export function createTelegramService(deps: Deps, now: () => Date) {
  const { db } = deps;
  const cfg = () => deps.telegram;

  async function owner() { return D.getPerson(db, deps.ownerId); }
  async function ownerChatId(): Promise<number | undefined> {
    const c = cfg(); if (!c) return undefined;
    if (c.ownerChatId !== undefined) return c.ownerChatId;
    const p = await owner();
    return p.telegram_user_id == null ? undefined : Number(p.telegram_user_id);
  }
  async function renderCtx(): Promise<RenderCtx> {
    const p = await owner();
    const tr = deps.i18n.translator(p.locale ?? undefined);
    const tz = await D.resolveTimezone(db, p.id);
    return { t: tr.t, money: tr.money, locale: tr.locale, timeZone: tz.effectiveTimezone, publicUrl: cfg()?.publicUrl, now: now() };
  }
  const errText = (e: unknown) => (e instanceof TelegramApiError ? `${e.method}: ${e.errorCode} ${e.description}` : e instanceof Error ? e.name : 'error');

  /** Sends messages for new open cards and closes messages of decided / expired cards. Safe to run concurrently. */
  async function dispatch(): Promise<DispatchResult> {
    const c = cfg();
    const res: DispatchResult = { enabled: false, sent: 0, failed: 0, closed: 0 };
    if (!c) return { ...res, reason: 'not_configured' };
    if (!(await D.getSetting<boolean>(db, 'telegram.notify.cards'))) return { ...res, reason: 'disabled' };
    const chatId = await ownerChatId();
    if (chatId === undefined) return { ...res, reason: 'no_chat' };
    res.enabled = true;
    const ctx = await renderCtx();
    for (const card of await D.cardsToNotify(db, ctx.now)) {
      if (!(await D.claimTelegramCard(db, card.id, chatId))) continue;
      try {
        const m = renderCardMessage(card, ctx, card.status === 'AWAITING_SECOND_TAP' ? 'confirm' : 'open');
        const sent = await c.client.call<{ message_id: number }>('sendMessage', { chat_id: chatId, text: m.text, reply_markup: m.reply_markup, link_preview_options: { is_disabled: true } });
        await D.markTelegramSent(db, card.id, Number(sent.message_id), card.status);
        res.sent++;
      } catch (e) {
        await D.markTelegramFailed(db, card.id, errText(e));
        res.failed++;
        logEvent('warn', 'telegram_send_failed', { card: card.code, error: errText(e) });
      }
    }
    for (const m of await D.telegramMessagesToClose(db, ctx.now)) {
      const card = await D.getCard(db, m.card_id);
      if (await closeMessage(m.chat_id, m.message_id!, card, ctx)) res.closed++;
    }
    return res;
  }

  async function closeMessage(chatId: number, messageId: number, card: D.CardRow, ctx: RenderCtx): Promise<boolean> {
    const c = cfg()!;
    const m = renderCardMessage(card, ctx);
    try {
      await c.client.call('editMessageText', { chat_id: chatId, message_id: messageId, text: m.text, reply_markup: m.reply_markup, link_preview_options: { is_disabled: true } });
    } catch (e) {
      // "message is not modified" / "message to edit not found": nothing left to update
      if (!(e instanceof TelegramApiError && e.errorCode === 400 && /not modified|not found|can't be edited/i.test(e.description))) {
        await D.markTelegramFailed(db, card.id, errText(e));
        return false;
      }
    }
    await D.markTelegramShown(db, card.id, card.status, true);
    return true;
  }

  async function updateOpenMessage(chatId: number, messageId: number, card: D.CardRow, mode: 'open' | 'confirm'): Promise<void> {
    const ctx = await renderCtx();
    const m = renderCardMessage(card, ctx, mode);
    try {
      await cfg()!.client.call('editMessageText', { chat_id: chatId, message_id: messageId, text: m.text, reply_markup: m.reply_markup, link_preview_options: { is_disabled: true } });
      await D.markTelegramShown(db, card.id, card.status, false);
    } catch (e) { logEvent('warn', 'telegram_edit_failed', { card: card.code, error: errText(e) }); }
  }

  function secretMatches(header: string | undefined): boolean {
    const c = cfg(); if (!c || !header) return false;
    const a = Buffer.from(header); const b = Buffer.from(c.webhookSecret);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  return { dispatch, ownerChatId, closeMessage, updateOpenMessage, renderCtx, secretMatches };
}
export type TelegramService = ReturnType<typeof createTelegramService>;

// ── routes ──

interface TgUser { id?: number }
interface TgUpdate {
  update_id?: number;
  callback_query?: { id?: string; from?: TgUser; data?: string; message?: { message_id?: number; chat?: { id?: number } } };
  message?: { message_id?: number; from?: TgUser; chat?: { id?: number; type?: string }; text?: string };
}

export function registerTelegramRoutes(app: Hono<Env>, deps: Deps, now: () => Date, h: Pick<Helpers, 'requireOwner' | 'audit'>, flows: TelegramFlows): TelegramService {
  const { db } = deps;
  const svc = createTelegramService(deps, now);
  const { requireOwner, audit } = h;

  const botActor = (locale: string): Actor => ({ kind: 'owner', id: deps.ownerId, personId: deps.ownerId, channel: 'telegram_bot', locale, token: '' });

  /** Telegram → Uprava. Always 200 for authenticated deliveries (Telegram retries anything else); 401 on a wrong secret. */
  app.post('/api/v1/telegram/webhook', async (c) => {
    const cfg = deps.telegram;
    if (!cfg) throw new DomainError('not_found', 404);
    if (!svc.secretMatches(c.req.header('x-telegram-bot-api-secret-token'))) throw new DomainError('telegram.bad_secret', 401);
    const raw = await c.req.text();
    if (raw.length > 64 * 1024) return c.json({ ok: true, ignored: 'too_large' });
    let u: TgUpdate;
    try { u = JSON.parse(raw) as TgUpdate; } catch { return c.json({ ok: true, ignored: 'bad_json' }); }
    if (!Number.isSafeInteger(u.update_id)) return c.json({ ok: true, ignored: 'no_update_id' });
    const updateId = u.update_id!;
    const kind = u.callback_query ? 'callback_query' : u.message ? 'message' : 'other';
    if (!(await D.recordTelegramUpdate(db, updateId, kind))) return c.json({ ok: true, duplicate: true });
    try {
      const outcome = u.callback_query ? await onCallback(u.callback_query) : u.message ? await onMessage(u.message) : 'ignored';
      await D.setTelegramUpdateOutcome(db, updateId, outcome);
      return c.json({ ok: true, outcome });
    } catch (e) {
      await D.forgetTelegramUpdate(db, updateId).catch(() => undefined); // let Telegram's retry run it again
      throw e;
    }
  });

  async function isOwnerChat(fromId: number | undefined, chatId: number | undefined): Promise<boolean> {
    const p = await D.getPerson(db, deps.ownerId);
    const ownerTg = p.telegram_user_id == null ? undefined : Number(p.telegram_user_id);
    const chat = await svc.ownerChatId();
    return ownerTg !== undefined && chat !== undefined && fromId === ownerTg && chatId === chat;
  }

  async function answer(id: string, text: string, alert = false) {
    try { await deps.telegram!.client.call('answerCallbackQuery', { callback_query_id: id, text: text.slice(0, 200), show_alert: alert }); }
    catch (e) { logEvent('warn', 'telegram_answer_failed', { error: e instanceof TelegramApiError ? e.description : 'error' }); }
  }

  async function onCallback(q: NonNullable<TgUpdate['callback_query']>): Promise<string> {
    const ctx = await svc.renderCtx();
    const { t } = ctx;
    const fromId = q.from?.id; const chatId = q.message?.chat?.id; const messageId = q.message?.message_id;
    if (!q.id) return 'ignored';
    if (!(await isOwnerChat(fromId, chatId))) {
      await D.appendAudit(db, { actorKind: 'system', actorId: 'telegram', action: 'telegram.callback_rejected', objectType: 'telegram', objectId: null, channel: 'telegram_bot', decision: 'deny', payload: { fromId: fromId ?? null, chatId: chatId ?? null } });
      await answer(q.id, t('telegram.answer.forbidden'), true);
      return 'forbidden';
    }
    const cb = parseCallback(q.data ?? '');
    if (!cb || !Number.isSafeInteger(messageId)) { await answer(q.id, t('telegram.answer.stale'), true); return 'bad_data'; }
    const actor = botActor(ctx.locale);
    let card: D.CardRow;
    try { card = await D.getCard(db, cb.code); } catch { await answer(q.id, t('telegram.answer.stale'), true); return 'unknown_card'; }
    // buttons belong to the message that was sent for this card; a forwarded / foreign message id is refused
    const msg = await D.getTelegramCardMessage(db, card.id);
    if (!msg || msg.message_id !== messageId || msg.chat_id !== chatId) { await answer(q.id, t('telegram.answer.stale'), true); return 'foreign_message'; }
    const shownHash = card.params_hash.startsWith(cb.fingerprint) ? card.params_hash : 'fingerprint-mismatch';
    try {
      if (cb.op === 'a') {
        if (shownHash !== card.params_hash) throw new DomainError('card.params_changed', 409, { code: card.code });
        if (card.requires_totp) throw new DomainError('card.totp_required', 403, { code: card.code, channel: 'telegram_bot' });
        const x = await flows.firstTap(actor, card.id);
        const windowS = Math.max(1, Math.round((new Date(x.second_tap_deadline!).getTime() - now().getTime()) / 1000));
        await svc.updateOpenMessage(chatId!, messageId!, x, 'confirm');
        await answer(q.id, t('telegram.answer.confirm_window', { seconds: windowS }));
        return 'first_tap';
      }
      const decision = cb.op === 'c' ? 'approve' : cb.op === 'r' ? 'reject' : 'return';
      const r = await flows.decide(actor, card.id, { decision, paramsHash: shownHash });
      const after = await D.getCard(db, card.id);
      await svc.closeMessage(chatId!, messageId!, after, await svc.renderCtx());
      const failed = r.dispatchError || r.merged === false || r.sent === false;
      await answer(q.id, t(`telegram.answer.done_${decision}`) + (failed ? ' ' + t('telegram.answer.effect_pending') : ''));
      return decision;
    } catch (e) {
      if (e instanceof DomainError) {
        const key = `errors.${e.code}`;
        let text = t(key); if (text === key) text = t('errors.generic', { code: e.code });
        if (e.code === 'card.totp_required') text = t('telegram.card.totp_elsewhere');
        await answer(q.id, text, true);
        const fresh = await D.getCard(db, card.id);
        if (!OPEN.includes(fresh.status) || new Date(fresh.expires_at) <= now()) await svc.closeMessage(chatId!, messageId!, fresh, await svc.renderCtx());
        else if (e.code === 'card.window_passed') await svc.updateOpenMessage(chatId!, messageId!, fresh, 'open');
        return `error:${e.code}`;
      }
      throw e;
    }
  }

  async function onMessage(m: NonNullable<TgUpdate['message']>): Promise<string> {
    // only the owner's own chat gets answers; anyone else is ignored silently (no spam vector)
    if (!(await isOwnerChat(m.from?.id, m.chat?.id))) return 'ignored_foreign';
    const cmd = (m.text ?? '').trim().split(/\s|@/)[0];
    if (cmd !== '/start' && cmd !== '/pending') return 'ignored';
    const ctx = await svc.renderCtx();
    const pending = (await D.listCards(db, { status: 'PENDING' })).length + (await D.listCards(db, { status: 'AWAITING_SECOND_TAP' })).length;
    await deps.telegram!.client.call('sendMessage', { chat_id: m.chat!.id, text: ctx.t(cmd === '/start' ? 'telegram.cmd.start' : 'telegram.cmd.pending', { count: pending }) });
    return cmd.slice(1);
  }

  // ── owner endpoints ──
  app.get('/api/v1/telegram/status', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const cfg = deps.telegram;
    const p = await D.getPerson(db, deps.ownerId);
    return c.json({
      configured: !!cfg, botTokenSet: !!deps.telegramBotToken, webhookSecretSet: !!cfg?.webhookSecret,
      ownerTelegramBound: p.telegram_user_id != null, ownerChatBound: (await svc.ownerChatId()) !== undefined,
      publicUrl: cfg?.publicUrl ?? null, webhookPath: '/api/v1/telegram/webhook',
      notifyCards: await D.getSetting<boolean>(db, 'telegram.notify.cards'),
      outbox: await D.telegramOutboxStats(db),
    });
  });
  app.post('/api/v1/telegram/dispatch', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const r = await svc.dispatch();
    await audit(db, a, 'telegram.dispatch', 'telegram', null, { payload: { ...r } });
    return c.json(r);
  });
  /** Registers the webhook at <UPRAVA_PUBLIC_URL>/api/v1/telegram/webhook with the secret token (owner, audited). */
  app.post('/api/v1/telegram/webhook/setup', async (c) => {
    const a = c.get('actor'); requireOwner(a);
    const cfg = deps.telegram;
    if (!cfg) throw new DomainError('telegram.not_configured', 503);
    if (!cfg.publicUrl || !/^https:\/\//.test(cfg.publicUrl)) throw new DomainError('telegram.public_url_required', 422);
    const url = `${cfg.publicUrl}/api/v1/telegram/webhook`;
    try {
      await cfg.client.call('setWebhook', { url, secret_token: cfg.webhookSecret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: false, max_connections: 5 });
    } catch (e) {
      throw new DomainError('telegram.api_error', 502, { method: 'setWebhook', description: e instanceof TelegramApiError ? e.description : 'error' });
    }
    await audit(db, a, 'telegram.webhook_setup', 'telegram', null, { payload: { url } });
    return c.json({ url, registered: true });
  });

  return svc;
}
