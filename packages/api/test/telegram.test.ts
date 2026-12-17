import { beforeAll, describe, expect, it } from 'vitest';
import { BOT, OBSERVER_TG, OWNER_TG, makeHarness, type Harness } from './harness';
import { TelegramClient, TelegramApiError, callbackData, parseCallback, telegramConfigFromEnv, type TelegramConfig, type TelegramFetch } from '../src/telegram';

const SECRET = 'tg-webhook-secret-0123456789';

/** Fake Bot API: records calls, answers like Telegram; a queued failure is returned once for the given method. */
function fakeBot() {
  const calls: Array<{ method: string; url: string; payload: any }> = [];
  const fail: Record<string, { error_code: number; description: string }> = {};
  let nextMessageId = 100;
  const f: TelegramFetch = async (url, init) => {
    const method = url.split('/').pop()!;
    const payload = JSON.parse(init.body);
    calls.push({ method, url, payload });
    const err = fail[method];
    if (err) { delete fail[method]; return { status: err.error_code, text: async () => JSON.stringify({ ok: false, ...err }) }; }
    const result = method === 'sendMessage' ? { message_id: nextMessageId++, chat: { id: payload.chat_id } } : true;
    return { status: 200, text: async () => JSON.stringify({ ok: true, result }) };
  };
  return { f, calls, fail, of: (m: string) => calls.filter((c) => c.method === m), clear: () => { calls.length = 0; } };
}

const buttons = (payload: any): Array<{ text: string; callback_data?: string; url?: string }> => (payload.reply_markup?.inline_keyboard ?? []).flat();

describe('telegram helpers', () => {
  it('callback data is short, strict and pinned to the parameters fingerprint', () => {
    const card = { code: 'D-0042', params_hash: 'abcdef0123456789'.repeat(4) };
    const d = callbackData('a', card);
    expect(d).toBe('u:a:D-0042:abcdef01');
    expect(Buffer.byteLength(d)).toBeLessThanOrEqual(64);
    expect(parseCallback(d)).toEqual({ op: 'a', code: 'D-0042', fingerprint: 'abcdef01' });
    for (const bad of ['', 'u:x:D-1:abcdef01', 'u:a:D-1:ABCDEF01', 'u:a:1:abcdef01', 'u:a:D-1:abcdef0', 'u:a:D-1:abcdef01:x']) expect(parseCallback(bad)).toBeUndefined();
  });

  it('config needs both the token and a strong webhook secret; the token never leaks into errors', async () => {
    expect(telegramConfigFromEnv({ TELEGRAM_BOT_TOKEN: BOT })).toBeUndefined();
    expect(() => telegramConfigFromEnv({ TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_WEBHOOK_SECRET: 'short' })).toThrow(/TELEGRAM_WEBHOOK_SECRET/);
    expect(() => telegramConfigFromEnv({ TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_WEBHOOK_SECRET: SECRET, UPRAVA_OWNER_TG_CHAT_ID: 'abc' })).toThrow(/CHAT_ID/);
    const cfg = telegramConfigFromEnv({ TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_WEBHOOK_SECRET: SECRET, UPRAVA_OWNER_TG_CHAT_ID: '-100500', UPRAVA_PUBLIC_URL: 'https://u.example/' })!;
    expect(cfg).toMatchObject({ ownerChatId: -100500, publicUrl: 'https://u.example', webhookSecret: SECRET });
    const boom = new TelegramClient(BOT, { fetch: async () => { throw new Error('connect ECONNREFUSED https://api.telegram.org/bot' + BOT); } });
    const e = await boom.call('getMe', {}).catch((x) => x);
    expect(e).toBeInstanceOf(TelegramApiError);
    expect(String((e as Error).message)).not.toContain(BOT.split(':')[1]);
    const refused = new TelegramClient(BOT, { fetch: async () => ({ status: 401, text: async () => '{"ok":false,"error_code":401,"description":"Unauthorized"}' }) });
    await expect(refused.call('getMe', {})).rejects.toMatchObject({ errorCode: 401, description: 'Unauthorized' });
  });
});

describe('telegram bot channel for decision cards', () => {
  let h: Harness;
  let owner: string;
  const bot = fakeBot();
  let updateId = 1000;
  const cfg = (): TelegramConfig => ({ client: new TelegramClient(BOT, { fetch: bot.f }), webhookSecret: SECRET, publicUrl: 'https://uprava.example.ru' });

  const hook = (update: unknown, secret: string | null = SECRET) =>
    h.call('POST', '/api/v1/telegram/webhook', { raw: JSON.stringify(update), headers: { 'content-type': 'application/json', ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}) } });
  const press = (data: string, messageId: number, from = OWNER_TG, chat = OWNER_TG, id = ++updateId) =>
    hook({ update_id: id, callback_query: { id: 'cq' + id, from: { id: from }, data, message: { message_id: messageId, chat: { id: chat } } } });
  const dispatch = async () => (await h.call('POST', '/api/v1/telegram/dispatch', { token: owner })).json;
  const sentFor = (code: string) => bot.of('sendMessage').find((c) => String(c.payload.text).includes(code));
  const msgId = async (cardId: string) => Number((await h.db.query<{ m: string }>('SELECT message_id::text AS m FROM telegram_card_messages WHERE card_id = $1', [cardId]))[0]!.m);
  const card = async (id: string) => (await h.call('GET', '/api/v1/cards/' + id, { token: owner })).json;
  const unlockCard = async (key: string) => (await h.call('PUT', '/api/v1/switches/' + key, { token: owner, body: { blocking: false } })).json.card;
  const lastAnswer = () => bot.of('answerCallbackQuery').at(-1)!.payload;

  beforeAll(async () => {
    h = await makeHarness({ telegram: cfg() });
    owner = await h.ownerWeb();
  }, 60_000);

  it('rejects webhooks without the exact secret token', async () => {
    expect((await hook({ update_id: 1 }, null)).status).toBe(401);
    expect((await hook({ update_id: 1 }, SECRET + 'x')).status).toBe(401);
    expect((await hook({ update_id: 1 }, SECRET.slice(0, -1) + 'X')).status).toBe(401);
  });

  it('sends one message per open card to the owner chat, with two-tap approve, reject, return and a link', async () => {
    const c = await unlockCard('payments');
    const r = await dispatch();
    expect(r).toMatchObject({ enabled: true, sent: 1, failed: 0 });
    const m = sentFor(c.code)!;
    expect(m.payload.chat_id).toBe(OWNER_TG);
    expect(m.payload.text).toContain(c.code);
    expect(m.payload.text).toContain(c.params_hash.slice(0, 8));
    const b = buttons(m.payload);
    expect(b.map((x) => x.callback_data ?? x.url)).toEqual([callbackData('a', c), callbackData('r', c), callbackData('t', c), 'https://uprava.example.ru/#/decisions/' + c.code]);
    expect(m.url).toContain('/sendMessage');
    // no second message for the same card
    expect((await dispatch()).sent).toBe(0);
  });

  it('ignores button presses from anyone but the owner in the owner chat, and audits them', async () => {
    const c = (await h.call('GET', '/api/v1/cards?status=PENDING', { token: owner })).json.items.find((x: any) => x.card_type === 'switch.unlock');
    const mid = await msgId(c.id);
    const r1 = await press(callbackData('a', c), mid, OBSERVER_TG, OBSERVER_TG);
    expect(r1.json).toMatchObject({ ok: true, outcome: 'forbidden' });
    expect(lastAnswer()).toMatchObject({ show_alert: true });
    const r2 = await press(callbackData('a', c), mid, OWNER_TG, OBSERVER_TG); // owner's id, foreign chat
    expect(r2.json.outcome).toBe('forbidden');
    expect((await card(c.id)).status).toBe('PENDING');
    const audit = (await h.call('GET', '/api/v1/audit?objectType=telegram', { token: owner })).json.items;
    expect(audit.filter((x: any) => x.action === 'telegram.callback_rejected').length).toBeGreaterThanOrEqual(2);
    // a press on some other message id with this card's buttons is refused
    expect((await press(callbackData('a', c), mid + 999)).json.outcome).toBe('foreign_message');
  });

  it('approves in two taps; the second tap executes the card and rewrites the message without buttons', async () => {
    const c = (await h.call('GET', '/api/v1/cards?status=PENDING', { token: owner })).json.items.find((x: any) => x.card_type === 'switch.unlock');
    const mid = await msgId(c.id);
    bot.clear();
    const id = ++updateId;
    const first = await press(callbackData('a', c), mid, OWNER_TG, OWNER_TG, id);
    expect(first.json.outcome).toBe('first_tap');
    expect((await card(c.id)).status).toBe('AWAITING_SECOND_TAP');
    const edit = bot.of('editMessageText').at(-1)!.payload;
    expect(edit.message_id).toBe(mid);
    expect(buttons(edit).map((x) => x.callback_data).filter(Boolean)).toEqual([callbackData('c', c), callbackData('r', c), callbackData('t', c)]);
    expect(lastAnswer().text).toMatch(/60/);
    // Telegram retry of the same update is deduped
    const n = bot.calls.length;
    expect((await press(callbackData('a', c), mid, OWNER_TG, OWNER_TG, id)).json).toEqual({ ok: true, duplicate: true });
    expect(bot.calls.length).toBe(n);
    // a fingerprint that does not match the frozen parameters is refused
    const wrong = await press('u:c:' + c.code + ':' + (c.params_hash.startsWith('0') ? '11111111' : '00000000'), mid);
    expect(wrong.json.outcome).toBe('error:card.params_changed');
    expect(lastAnswer().show_alert).toBe(true);
    const ok2 = await press(callbackData('c', c), mid);
    expect(ok2.json.outcome).toBe('approve');
    const after = await card(c.id);
    expect(after).toMatchObject({ status: 'EXECUTED', decided_via: 'telegram_bot' });
    expect((await h.call('GET', '/api/v1/switches', { token: owner })).json.items.find((x: any) => x.key === 'payments').blocking).toBe(false);
    const fin = bot.of('editMessageText').at(-1)!.payload;
    expect(fin.text).toContain('одобрено и выполнено');
    expect(buttons(fin).filter((x) => x.callback_data)).toEqual([]);
    const audit = (await h.call('GET', '/api/v1/audit?objectType=decision_card&objectId=' + c.id, { token: owner })).json.items;
    expect(audit.find((x: any) => x.action === 'card.approve')).toMatchObject({ channel: 'telegram_bot', decision: 'executed' });
    expect((await h.call('GET', '/api/v1/audit/verify', { token: owner })).json.ok).toBe(true);
    // buttons of a decided card only explain that it is final
    expect((await press(callbackData('r', c), mid)).json.outcome).toBe('error:card.final');
  });

  it('a late second tap resets the window; reject via the bot closes the card', async () => {
    const c = await unlockCard('external_writes');
    await dispatch();
    const mid = await msgId(c.id);
    await press(callbackData('a', c), mid);
    h.shift(61_000);
    expect((await press(callbackData('c', c), mid)).json.outcome).toBe('error:card.window_passed');
    expect((await card(c.id)).status).not.toBe('EXECUTED');
    expect(buttons(bot.of('editMessageText').at(-1)!.payload)[0]!.callback_data).toBe(callbackData('a', c));
    expect((await press(callbackData('r', c), mid)).json.outcome).toBe('reject');
    expect((await card(c.id))).toMatchObject({ status: 'REJECTED', decided_via: 'telegram_bot' });
    expect(bot.of('editMessageText').at(-1)!.payload.text).toContain('отклонено');
  });

  it('cards above the TOTP threshold cannot be approved in the bot; reject still works', async () => {
    const fin = await unlockCard('finance');
    await dispatch();
    // decided in the web cabinet: the next dispatch rewrites the Telegram message
    await h.call('POST', '/api/v1/cards/' + fin.id + '/decide', { token: owner, body: { decision: 'approve', paramsHash: fin.params_hash } });
    bot.clear();
    expect((await dispatch()).closed).toBe(1);
    expect(bot.of('editMessageText')[0]!.payload.text).toContain(fin.code);
    const companyId = (await h.call('POST', '/api/v1/companies', { token: owner, body: { slug: 'tg', name: 'ТГ', role: 'operating', monthlyBudgetMinor: 900_000_00 } })).json.id;
    const initiativeId = (await h.call('POST', '/api/v1/initiatives', { token: owner, body: { companyId, type: 'CLIENT_DELIVERY', title: 'Бот' } })).json.id;
    const agentId = (await h.call('POST', '/api/v1/agents', { token: owner, body: { companyId, roleKey: 'commercial_director', displayName: 'КД' } })).json.id;
    const agent = (await h.call('POST', '/api/v1/agents/' + agentId + '/token', { token: owner })).json.token;
    const act = await h.call('POST', '/api/v1/actions', { token: agent, body: { class: 'spend', amountMinor: 600_000_00, portfolio: 'commercial', initiativeId } });
    expect(act.status).toBe(202);
    const c = act.json.card;
    expect(c.requires_totp).toBe(true);
    bot.clear();
    await dispatch();
    const m = sentFor(c.code)!;
    expect(m.payload.text).toContain('TOTP');
    expect(buttons(m.payload).map((x) => x.callback_data).filter(Boolean)).toEqual([callbackData('r', c), callbackData('t', c)]);
    const mid = await msgId(c.id);
    // forged approve presses are refused by the bot, cards.ts and OPA alike
    expect((await press(callbackData('a', c), mid)).json.outcome).toBe('error:card.totp_required');
    expect((await press(callbackData('c', c), mid)).json.outcome).toMatch(/^error:card\.(totp_required|first_tap_required)$/);
    expect((await card(c.id)).status).toBe('PENDING');
    expect((await press(callbackData('t', c), mid)).json.outcome).toBe('return');
    expect((await card(c.id)).status).toBe('RETURNED');
  });

  it('a failed send is retried; the error is visible in status without the token', async () => {
    const c = await unlockCard('payments');
    bot.fail.sendMessage = { error_code: 403, description: 'Forbidden: bot was blocked by the user' };
    expect(await dispatch()).toMatchObject({ sent: 0, failed: 1 });
    const st = (await h.call('GET', '/api/v1/telegram/status', { token: owner })).json;
    expect(st).toMatchObject({ configured: true, ownerChatBound: true, notifyCards: true, webhookPath: '/api/v1/telegram/webhook' });
    expect(st.outbox.counts.failed).toBe(1);
    expect(st.outbox.lastError).toContain('bot was blocked');
    expect(JSON.stringify(st)).not.toContain(BOT.split(':')[1]);
    expect(await dispatch()).toMatchObject({ sent: 1, failed: 0 });
    expect(sentFor(c.code)).toBeTruthy();
  });

  it('expired cards get their message closed with the expiry note', async () => {
    const c = await unlockCard('payments');
    await dispatch();
    bot.clear();
    h.shift(13 * 3600_000);
    const r = await dispatch();
    expect(r.closed).toBeGreaterThanOrEqual(1);
    const ed = bot.of('editMessageText').find((x) => String(x.payload.text).includes(c.code))!;
    expect(ed.payload.text).toContain('истёк');
    expect(buttons(ed.payload).filter((x) => x.callback_data)).toEqual([]);
  });

  it('answers /start and /pending only in the owner chat', async () => {
    bot.clear();
    expect((await hook({ update_id: ++updateId, message: { message_id: 1, from: { id: OWNER_TG }, chat: { id: OWNER_TG, type: 'private' }, text: '/start' } })).json.outcome).toBe('start');
    expect(bot.of('sendMessage')[0]!.payload).toMatchObject({ chat_id: OWNER_TG });
    expect(bot.of('sendMessage')[0]!.payload.text).toMatch(/Ждут решения: \d+/);
    expect((await hook({ update_id: ++updateId, message: { message_id: 2, from: { id: 777 }, chat: { id: 777, type: 'private' }, text: '/pending' } })).json.outcome).toBe('ignored_foreign');
    expect(bot.of('sendMessage')).toHaveLength(1);
    expect((await hook({ update_id: ++updateId, edited_message: {} })).json.outcome).toBe('ignored');
  });

  it('registers the webhook with the secret token; owner only; the setting turns notifications off', async () => {
    bot.clear();
    const r = await h.call('POST', '/api/v1/telegram/webhook/setup', { token: owner });
    expect(r.json).toEqual({ url: 'https://uprava.example.ru/api/v1/telegram/webhook', registered: true });
    expect(bot.of('setWebhook')[0]!.payload).toMatchObject({ url: 'https://uprava.example.ru/api/v1/telegram/webhook', secret_token: SECRET, allowed_updates: ['message', 'callback_query'] });
    const obs = await h.observer([]);
    expect((await h.call('GET', '/api/v1/telegram/status', { token: obs })).status).toBe(403);
    expect((await h.call('POST', '/api/v1/telegram/dispatch', { token: obs })).status).toBe(403);
    const put = await h.call('PUT', '/api/v1/settings/telegram.notify.cards', { token: owner, body: { value: false } });
    expect(put.status).toBeLessThan(300);
    expect(await dispatch()).toMatchObject({ enabled: false, reason: 'disabled' });
  });
});

describe('telegram bot channel when not configured', () => {
  it('has no webhook and the dispatcher reports not_configured', async () => {
    const h = await makeHarness();
    const owner = await h.ownerWeb();
    expect((await h.call('POST', '/api/v1/telegram/webhook', { raw: '{}', headers: { 'x-telegram-bot-api-secret-token': SECRET } })).status).toBe(404);
    expect((await h.call('POST', '/api/v1/telegram/dispatch', { token: owner })).json).toMatchObject({ enabled: false, reason: 'not_configured' });
    expect((await h.call('POST', '/api/v1/telegram/webhook/setup', { token: owner })).json.error.code).toBe('telegram.not_configured');
    expect((await h.call('GET', '/api/v1/telegram/status', { token: owner })).json).toMatchObject({ configured: false, botTokenSet: true });
  }, 60_000);
});
