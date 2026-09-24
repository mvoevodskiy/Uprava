# Channels M5 — Telegram / VK secrets & kills (CHAT-01/03, SPEC-10)

**Updated:** 2026-09-24 (plan 06-02)  
**Host:** Core (`uprava-core`) — bot plaintext only in runtime env from SOPS, never in Git.

## Kill flags (Settings)

| Settings field | Env | Default | Notes |
|----------------|-----|---------|-------|
| `disable_telegram` | `DISABLE_TELEGRAM` | `true` | Safe-off until Owner enables; PolicyService wiring in plan **06-04** |
| `disable_vk` | `DISABLE_VK` | `true` | Same as telegram |

CI / local adapter tests: set `DISABLE_TELEGRAM=false` / `DISABLE_VK=false` when exercising send paths.

## SOPS / secrets.yml keys (values never in Git)

Store under gitignored `secrets/variant-a/secrets.yml` (same pattern as `gitlab_bot_token`).  
Confirm ignore: `git check-ignore -v secrets/variant-a/secrets.yml`

| secrets.yml key | Settings / env | Purpose |
|-----------------|----------------|---------|
| `telegram_bot_token` | `TELEGRAM_BOT_TOKEN` | Telegram Bot API token |
| `vk_bot_token` | `VK_BOT_TOKEN` | VK community bot token |
| `telegram_webhook_secret` | `TELEGRAM_WEBHOOK_SECRET` | Telegram webhook path/header secret |
| `vk_callback_secret` | `VK_CALLBACK_SECRET` | VK Callback API secret |
| `vk_confirmation_code` | `VK_CONFIRMATION_CODE` | VK server confirmation string |
| `channel_callback_hmac_key` | `CHANNEL_CALLBACK_HMAC_KEY` | Opaque approval callback HMAC (not derived from bot token) |
| `telegram_bot_username` | `TELEGRAM_BOT_USERNAME` | Optional bind-link username |
| `vk_group_id` | `VK_GROUP_ID` | Optional bind-link group id |

**Never** commit plaintext bot tokens, paste them into chat, or put them in Alembic/DB columns.

## secret_store:// URI contract (SPEC-10)

Postgres `core.channel_settings` stores **URI refs only** (seeded in Alembic `0006_channels_m5`):

| URI | Resolves to |
|-----|-------------|
| `secret_store://telegram/prod/bot_token` | `Settings.telegram_bot_token` |
| `secret_store://vk/prod/bot_token` | `Settings.vk_bot_token` |

Resolver: `domain.secrets.store.resolve_channel_secret_uri(uri, settings)`.  
Job-scoped `SecretReference` is **not** extended for long-lived bot tokens (RESEARCH A2).

## EDGE webhook URLs (plan 06-05 / D-02)

Public ingress on Core FastAPI via EDGE hostname — **no Owner Bearer**; platform secrets only.

| Channel | URL | Auth |
|---------|-----|------|
| Telegram | `https://uprava-dev.mp.aaa0.ru/v1/webhooks/telegram` | Header `X-Telegram-Bot-Api-Secret-Token` = `TELEGRAM_WEBHOOK_SECRET` |
| VK | `https://uprava-dev.mp.aaa0.ru/v1/webhooks/vk` | Body `secret` = `VK_CALLBACK_SECRET`; `type=confirmation` → plain `VK_CONFIRMATION_CODE`; events → plain `ok` |

setWebhook / VK Callback server URL must point at the EDGE host above (not LAN Core directly).

## Daily brief (SPEC-11 / D-11..D-12)

- Schedule: Gateway `settings.brief.get` / `settings.brief.update` → `channel_settings.brief_schedule`
  JSON `{timezone, slots[]}` (1–4 `HH:MM`). Defaults: `Europe/Moscow` + `09:00` / `18:00`.
- **SoT for firing:** Core lifespan asyncio tick (`domain.channels.brief` / `start_brief_tick_task`).
  Idempotency key `brief.daily:{YYYY-MM-DD}:{slot_index}` via Gateway idempotency store.
- **Not SoT:** systemd timers / external cron / Ansible curl to `/ops/outbox/dispatch` — backup only.
  Do not rely on host timers as the primary brief scheduler.

## Verify

```bash
make migrate
.venv/bin/python scripts/check_channels_tables.py
.venv/bin/pytest tests/unit/test_channel_secrets.py tests/unit/test_channel_callbacks.py -q
.venv/bin/pytest tests/integration/test_webhooks_channels.py tests/integration/test_channel_allowlist.py -q
.venv/bin/pytest tests/integration/test_channel_brief.py -q
# expect: no live bot-token shapes in tracked sources
rg -n 'BotToken' apps/ domain/ docs/ops/channels-m5.md || true
rg -n 'require_owner' apps/api/routes/webhooks.py || true
rg -n 'start_brief_tick_task|brief_tick' apps/api/main.py
```
