---
status: partial
phase: 06-channels-shop-intake-m5
source: [06-VERIFICATION.md]
started: 2026-09-24T16:10:00Z
updated: 2026-09-24T20:15:00Z
---

## Current Test

Ожидает: (0) токен бота в secrets → redeploy + setWebhook; затем live TG + Owner UI.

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

## Tests

### 1. Live Telegram bot round-trip через EDGE
expected: Карточка Approval / wizard / alert в чате; webhook 2xx
result: [pending]

Шаги:
1. Открыть бота в TG → `/start` (bind peer в allowlist).
2. Owner UI → Approvals: создать PENDING (или дождаться R2) → в чат должна прийти карточка с Approve/Reject.
3. Нажать Approve в TG → карточка в Web UI переходит в approved; deep-link в сообщении открывает `/ui/approvals.html?id=…`.
4. Race: Approve в TG и Reject в Web почти одновременно → один победитель, второй видит «уже решено…».
5. В чате `/new` → wizard OWNER_DIRECTED → confirm → Initiative в UI.
6. CLIENT_DELIVERY: выбрать client_source (3 кнопки); `autonomous_pipeline` недоступен/reject.

### 2. Owner UI «Каналы» + «CEO Chat» в браузере
expected: i18n RU, Gateway-only, Approvals Web на месте
result: [pending]

URL:
- https://uprava-dev.mp.aaa0.ru/ → 302 → `/ui/`
- https://uprava-dev.mp.aaa0.ru/ui/channels.html
- https://uprava-dev.mp.aaa0.ru/ui/ceo-chat.html
- https://uprava-dev.mp.aaa0.ru/ui/approvals.html

Шаги:
1. Вставить Owner Bearer (`owner_api_token` из secrets.yml) в UI.
2. «Каналы»: статус TG, allowlist peers, brief schedule (defaults 09:00/18:00 Europe/Moscow).
3. «CEO Chat»: история + отправка (без сырого HTML/XSS).
4. Nav: 7 пунктов (вкл. Каналы, CEO Chat, Approvals, Задания).
5. Approvals Web Approve/Reject по-прежнему работают без бота.

## Summary

total: 2
passed: 0
issues: 0
pending: 2
skipped: 0
blocked: 0

## Gaps

- TELEGRAM_BOT_TOKEN ещё не в deploy `.env` (пустой в secrets) — messenger send/webhook bind ждут токен + redeploy.
