---
status: complete
phase: 04-runtime-gateway-m2-m3
source:
  - 04-08-SUMMARY.md
  - 04-05-SUMMARY.md
  - 04-10-SUMMARY.md
  - 04-VERIFICATION.md
started: 2026-09-21T23:59:00+03:00
updated: 2026-09-22T00:13:56+03:00
---

## Current Test

[testing complete]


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
result: issue
reported: "Страница авторизации отсутствует, негде входить в систему."
severity: major

### 3. Gateway deny / approval_required (если сработает)
expected: |
  При ответе Gateway deny — RU-баннер из словаря (не сырой JSON). При approval_required — баннер со ссылкой на карточку согласования (/ui/approvals.html?id=…). Если в тесте deny не воспроизвели — напишите skip.
result: pass
notes: |
  Без токена: RU deny, сырой JSON нет. После очистки storage форма входа найдена; approval_required не проверяли.
  После ввода токена на Agents: «Не удалось загрузить агентов…» — уйдёт в тест 4.

### 4. Агенты — выпуск токена
expected: |
  /ui/agents.html: список агентов (или empty state). Выбрать агента → CTA «Выпустить токен агента» → plaintext токена показан один раз с предупреждением сохранить; токен не в URL.
result: issue
reported: "Список не загружается, формы нет. Ошибка: Не удалось загрузить агентов. Проверьте токен и сеть, затем обновите. Обновить список"
severity: major

### 5. Агенты — отзыв токена
expected: |
  На той же карточке отозвать токен (confirm). Plaintext скрыт; статус revoked. Повторный issue даёт новый токен.
result: blocked
blocked_by: prior-phase
reason: "Blocked by test 4 — agents list does not load, cannot select agent / issue / revoke"

### 6. Согласования через Gateway
expected: |
  /ui/approvals.html: список/карточка загружаются. Approve/Reject (если есть PENDING) уходят через Gateway execute, не через старый REST /approvals/*. Страница не ломается после 410 на старых API.
result: issue
reported: "Токен ранее ввёл неправильный. Теперь верный. Отображаемая ошибка: Действие запрещено политикой. Изменения не выполнены. Формы и списка нет."
severity: major

## Summary

total: 6
passed: 2
issues: 3
pending: 0
skipped: 0
blocked: 1

## Gaps

- truth: "Owner может вставить Bearer и работать с Initiatives через Gateway"
  status: failed
  reason: "User reported: Страница авторизации отсутствует, негде входить в систему."
  severity: major
  test: 2
  root_cause: ""
  artifacts: []
  missing: []
  debug_session: ""
  notes: "By design Phase 3/4: per-page token-gate (common.tokenHeading), not /login. User may have stale sessionStorage token → app opens with OPA deny, or did not find gate form."

- truth: "Owner видит список агентов и может выпустить credential (plaintext один раз)"
  status: failed
  reason: "User reported: Список не загружается, формы нет. Ошибка: Не удалось загрузить агентов. Проверьте токен и сеть, затем обновите. Обновить список"
  severity: major
  test: 4
  root_cause: ""
  artifacts: []
  missing: []
  debug_session: ""

- truth: "Owner с валидным Bearer видит approvals list через Gateway (без OPA deny)"
  status: failed
  reason: "User reported: Токен верный; ошибка «Действие запрещено политикой…»; форм и списка нет."
  severity: major
  test: 6
  root_cause: ""
  artifacts: []
  missing: []
  debug_session: ""
