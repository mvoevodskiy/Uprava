---
status: testing
phase: 04-runtime-gateway-m2-m3
source:
  - 04-08-SUMMARY.md
  - 04-05-SUMMARY.md
  - 04-10-SUMMARY.md
  - 04-VERIFICATION.md
  - 04-11-SUMMARY.md
  - 04-12-SUMMARY.md
started: 2026-09-21T23:59:00+03:00
updated: 2026-09-22T10:44:00+03:00
retest_note: |
  Gap closure 04-11/04-12 + live core redeploy + local OPA on :8181.
  Owner confirmed agents list loads (2026-09-22). Full UAT retest in progress.
---

## Current Test

### 2. Инициативы только через Gateway
expected: |
  На /ui/initiatives.html создать инициативу (name + тип). В DevTools → Network: запросы домена идут на POST /v1/gateway/execute; прямых REST /initiatives (POST/GET) нет (или 410, если попробовать вручную). Список/карточка обновляются после успеха.

## Tests

### 1. Cold Start — UI и health
expected: |
  API отвечает на /health/live или /version. /ui/ показывает nav с «Агенты». Нет 5xx на статике.
result: pass
notes: |
  /version и /health/live OK. Nav и переходы OK. Без авторизации domain через Gateway → RU deny «Действие запрещено политикой…» (ожидаемо); коды ошибок не показываются — by design.

### 2. Инициативы только через Gateway
expected: |
  На /ui/initiatives.html создать инициативу (name + тип). В DevTools → Network: запросы домена идут на POST /v1/gateway/execute; прямых REST /initiatives (POST/GET) нет (или 410, если попробовать вручную). Список/карточка обновляются после успеха.
result: pending

### 3. Gateway deny / approval_required (если сработает)
expected: |
  При ответе Gateway deny — RU-баннер из словаря (не сырой JSON). При approval_required — баннер со ссылкой на карточку согласования (/ui/approvals.html?id=…). Если в тесте deny не воспроизвели — напишите skip.
result: pass
notes: |
  Без токена: RU deny, сырой JSON нет. После gap 04-11 на deny есть «Сменить токен». approval_required не проверяли.

### 4. Агенты — выпуск токена
expected: |
  /ui/agents.html: список агентов (или empty state). Выбрать агента → CTA «Выпустить токен агента» → plaintext токена показан один раз с предупреждением сохранить; токен не в URL.
result: pending
notes: |
  Retest: список агентов подтверждён Owner (2026-09-22). Нужно допройти выпуск токена.

### 5. Агенты — отзыв токена
expected: |
  На той же карточке отозвать токен (confirm). Plaintext скрыт; статус revoked. Повторный issue даёт новый токен.
result: pending

### 6. Согласования через Gateway
expected: |
  /ui/approvals.html: список/карточка загружаются. Approve/Reject (если есть PENDING) уходят через Gateway execute, не через старый REST /approvals/*. Страница не ломается после 410 на старых API.
result: pending

## Summary

total: 6
passed: 2
issues: 0
pending: 4
skipped: 0
blocked: 0

## Gaps

(cleared for retest after gap_closure 04-11/04-12; prior diagnosis in DEBUG-04-owner-gateway-deny.md)
