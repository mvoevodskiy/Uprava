---
status: complete
phase: 06-channels-shop-intake-m5
source: [06-VERIFICATION.md]
started: 2026-09-24T16:10:00Z
updated: 2026-09-24T21:11:00Z
---

## Current Test

Нет — Owner принял UAT (`Принял`, 2026-09-25).

## Prerequisites (один раз)

1. В `secrets/variant-a/secrets.yml` (gitignored) задать:
   - `telegram_bot_token: "<токен от BotFather>"`
   - опционально `telegram_bot_username: "YourBot"` (без @)
2. Redeploy core: `cd infra/ansible && ../../.venv-ansible-wave0/bin/ansible-playbook playbooks/site.yml --tags core`
3. setWebhook (на машине с токеном в env, **не коммитить**):
   ```bash
   curl -sS "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
     -d "url=https://uprava-dev.mp.aaa0.ru/v1/webhooks/telegram" \
     -d "secret_token=${TELEGRAM_WEBHOOK_SECRET}" \
     -d 'allowed_updates=["message","callback_query"]'
   ```
   `TELEGRAM_WEBHOOK_SECRET` уже в `infra/compose/.env` на `uprava-core` (после deploy).

**Ops note (UAT):** Telegram DC → EDGE иногда `Connection timed out`; на UAT использован long-poll bridge `scripts/telegram_longpoll_bridge.py` на core (getUpdates → local webhook). Восстановить setWebhook после сетевого фикса EDGE.

## Tests

### 1. Live Telegram bot round-trip через EDGE
expected: Карточка Approval / wizard / alert в чате; webhook 2xx
result: [passed]

Owner: bind peer + бот «привязан»; live path подтверждён (с bridge при timeout EDGE). VK в UAT выключен (`DISABLE_VK=true`).

### 2. Owner UI «Каналы» + «CEO Chat» в браузере
expected: i18n RU, Gateway-only, Approvals Web на месте
result: [passed]

Owner: CEO Chat send после credential + enable_coding=false fix; Channels UI / EDGE `/ui/` OK.

## Summary

total: 2
passed: 2
issues: 0
pending: 0
skipped: 0
blocked: 0

## Gaps

Нет блокирующих. Follow-up ops (не phase gap): починить inbound Telegram→EDGE и вернуть webhook вместо long-poll bridge.
