/** Telegram bot channel (Settings → Telegram): what is still missing before cards reach the owner's chat. */
export interface TelegramStatus {
  configured: boolean; botTokenSet: boolean; webhookSecretSet: boolean; ownerTelegramBound: boolean; ownerChatBound: boolean;
  publicUrl: string | null; webhookPath: string; notifyCards: boolean;
  outbox: { counts: { pending: number; sent: number; failed: number; closed: number }; lastError: string | null; lastErrorAt: string | null };
}
export type TelegramStep = 'token' | 'secret' | 'owner_tg' | 'public_url' | 'notify';
const isHttps = (u: string | null) => !!u && u.startsWith('https://');

/** Missing setup steps in the order the owner should do them; empty = ready. */
export function telegramMissing(s: TelegramStatus): TelegramStep[] {
  const out: TelegramStep[] = [];
  if (!s.botTokenSet) out.push('token');
  if (!s.webhookSecretSet) out.push('secret');
  if (!s.ownerTelegramBound || !s.ownerChatBound) out.push('owner_tg');
  if (!isHttps(s.publicUrl)) out.push('public_url');
  if (!s.notifyCards) out.push('notify');
  return out;
}

/** Webhook can be registered only with a configured bot and a public HTTPS address. */
export const canRegisterWebhook = (s: TelegramStatus) => s.configured && isHttps(s.publicUrl);
