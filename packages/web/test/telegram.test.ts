import { describe, expect, it } from 'vitest';
import { canRegisterWebhook, telegramMissing, type TelegramStatus } from '../src/telegram';

const ready: TelegramStatus = {
  configured: true, botTokenSet: true, webhookSecretSet: true, ownerTelegramBound: true, ownerChatBound: true,
  publicUrl: 'https://uprava.example.ru', webhookPath: '/api/v1/telegram/webhook', notifyCards: true,
  outbox: { counts: { pending: 0, sent: 1, failed: 0, closed: 3 }, lastError: null, lastErrorAt: null },
};

describe('web telegram helpers', () => {
  it('is ready when everything is set', () => {
    expect(telegramMissing(ready)).toEqual([]);
    expect(canRegisterWebhook(ready)).toBe(true);
  });
  it('lists missing steps in setup order and needs HTTPS for the webhook', () => {
    const s = { ...ready, configured: false, botTokenSet: false, webhookSecretSet: false, ownerChatBound: false, publicUrl: 'http://192.168.33.210', notifyCards: false };
    expect(telegramMissing(s)).toEqual(['token', 'secret', 'owner_tg', 'public_url', 'notify']);
    expect(canRegisterWebhook(s)).toBe(false);
    expect(canRegisterWebhook({ ...ready, publicUrl: null })).toBe(false);
    expect(canRegisterWebhook({ ...ready, publicUrl: 'http://uprava.example.ru' })).toBe(false);
  });
});
