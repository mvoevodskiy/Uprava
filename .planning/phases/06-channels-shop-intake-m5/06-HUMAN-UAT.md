---
status: partial
phase: 06-channels-shop-intake-m5
source: [06-VERIFICATION.md]
started: 2026-09-24T16:10:00Z
updated: 2026-09-24T16:10:00Z
---

## Current Test

[awaiting human testing]

## Tests

### 1. Live Telegram/VK bot round-trip через EDGE
expected: Карточка Approval / wizard / alert видны в чате; webhook 2xx на https://uprava-dev.mp.aaa0.ru/v1/webhooks/{telegram|vk}
result: [pending]

### 2. Owner UI «Каналы» + «CEO Chat» в браузере
expected: i18n RU, status/allowlist/brief работают через Gateway; CEO Chat history+composer без raw HTML XSS; Approvals Web UI по-прежнему доступен
result: [pending]

## Summary

total: 2
passed: 0
issues: 0
pending: 2
skipped: 0
blocked: 0

## Gaps
