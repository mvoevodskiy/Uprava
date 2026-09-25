---
phase: 07-autonomous-commercial-loop
reviewed: 2026-09-25T19:48:00Z
depth: standard
files_reviewed: 84
files_reviewed_list:
  - apps/api/main.py
  - apps/api/routes/webhooks.py
  - apps/api/settings.py
  - apps/web/agents.html
  - apps/web/approvals.html
  - apps/web/ceo-chat.html
  - apps/web/channels.html
  - apps/web/coding.html
  - apps/web/css/approvals.css
  - apps/web/finance.html
  - apps/web/i18n/ru.json
  - apps/web/index.html
  - apps/web/initiatives.html
  - apps/web/js/finance.js
  - apps/web/js/nav.js
  - apps/web/js/tool-map.js
  - apps/web/policies.html
  - docs/ops/dogfood-m7.md
  - docs/ops/payments-m7.md
  - domain/economics/stop_loss.py
  - domain/initiatives/__init__.py
  - domain/initiatives/seed_profiles.py
  - domain/initiatives/service.py
  - domain/payments/__init__.py
  - domain/payments/models.py
  - domain/payments/service.py
  - domain/proposals/models.py
  - domain/proposals/service.py
  - domain/secrets/store.py
  - domain/tools/executors/_errors.py
  - domain/tools/executors/channels.py
  - domain/tools/executors/coding.py
  - domain/tools/executors/domain_initiatives.py
  - domain/tools/executors/payments.py
  - domain/tools/executors/proposals.py
  - domain/tools/registry.py
  - governance/permissions/capabilities.py
  - governance/policy_service.py
  - governance/protected_actions/registry.py
  - infra/ansible/inventory/group_vars/all/main.yml
  - infra/ansible/roles/uprava_core/templates/core.env.j2
  - integrations/channels/avito.py
  - integrations/channels/marketplace.py
  - integrations/channels/protocol.py
  - integrations/channels/sales_registry.py
  - integrations/channels/social.py
  - integrations/channels/web.py
  - integrations/payments/__init__.py
  - integrations/payments/tbank.py
  - orchestration/langgraph/commercial/__init__.py
  - orchestration/langgraph/commercial/debate.py
  - orchestration/langgraph/commercial/delivery_gate.py
  - orchestration/langgraph/commercial/dogfood.py
  - orchestration/langgraph/commercial/economics.py
  - orchestration/langgraph/commercial/investment.py
  - orchestration/langgraph/commercial/opportunity.py
  - orchestration/langgraph/commercial/orchestrator.py
  - orchestration/langgraph/commercial/payment_wait.py
  - orchestration/langgraph/commercial/research.py
  - orchestration/langgraph/commercial/sales.py
  - orchestration/runtime/service.py
  - policies/opa/data/gateway_tools.seed.json
  - policies/opa/uprava/authz.rego
  - storage/db/models.py
  - storage/migrations/versions/0007_commercial_loop.py
  - tests/conftest.py
  - tests/integration/test_autonomous_child_delivery.py
  - tests/integration/test_commercial_dogfood.py
  - tests/integration/test_commercial_e2e.py
  - tests/integration/test_commercial_research_debate.py
  - tests/integration/test_commercial_sponsored.py
  - tests/integration/test_gateway_payments.py
  - tests/integration/test_gateway_sales.py
  - tests/integration/test_payments_webhook.py
  - tests/integration/test_proposals.py
  - tests/integration/test_runtime_m2.py
  - tests/integration/test_stop_loss.py
  - tests/unit/test_commercial_aggregate.py
  - tests/unit/test_hard_kill.py
  - tests/unit/test_i18n_dictionary.py
  - tests/unit/test_payment_delivery_gate.py
  - tests/unit/test_payment_refund.py
  - tests/unit/test_payments_ledger.py
  - tests/unit/test_sales_adapters_registry.py
findings:
  critical: 3
  warning: 4
  info: 2
  total: 9
status: issues
advisory: true
---

# Phase 7: Code Review Report

**Reviewed:** 2026-09-25T19:48:00Z  
**Depth:** standard  
**Files Reviewed:** 84 (из `07-*-SUMMARY.md` key-files)  
**Status:** issues  
**Mode:** advisory — не блокирует merge / ship

## Summary

Ревью фокуса Phase 7: T-Bank Notification Token, Gateway/OPA kills (`disable_payments` / `commercial_external_spend_blocked`), stop-loss, Finance UI (gateway-only), commercial orchestrator.

Gateway kills и OPA Rego в целом согласованы (Core hard-kill + `kill_flags`). Finance UI ходит только через `gatewayExecute`. Delivery gate для unpaid AUTONOMOUS выглядит корректно.

Найдены **3 critical**: (1) stringify `bool` в Token ломает реальные Notification от Т‑Банка; (2) `payment_wait` не кладёт `idempotency_key` в payload create_invoice; (3) over-authority refund обходится любым `approval_id` без проверки APPROVED. Остальное — robustness / UX stop-loss.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01: T-Bank Token — `bool` → `"True"` вместо `"true"`

**File:** `integrations/payments/tbank.py:58-69`  
**Severity:** BLOCKER / critical  
**Issue:** `compute_token` делает `str(value)` для всех скаляров. Для JSON Notification с `"Success": true` Python получает `bool`, и `str(True)` → `"True"`. Официальный Acquiring Token использует lowercase `"true"`/`"false"`. Тесты подписывают и проверяют одним и тем же `compute_token`, поэтому CI зелёный, а живой webhook от PSP будет стабильно 401.

**Fix:**
```python
def _scalar_str(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)
# в цикле: pairs[str(key)] = _scalar_str(value)
```
Добавить тест: payload с `Success: True` vs заранее известный digest в стиле PSP (или fixture с `"true"`).

### CR-02: Commercial `payment_wait` не передаёт payload `idempotency_key`

**File:** `orchestration/langgraph/commercial/payment_wait.py:48-59`  
**Severity:** BLOCKER / critical  
**Issue:** Executor `payment.create_invoice` требует `idempotency_key` **в payload** (D-32), отдельно от Gateway top-level key. `run_payment_wait` передаёт только `project_id` / `amount_minor` / `currency` и top-level key в `gateway_as_task_agent`. При `create_invoice=True` вызов всегда получит validation deny — invoice не создаётся, graph уходит в `payment_status: failed` / awaiting без Init.

**Fix:**
```python
payload={
    "project_id": project_id,
    "amount_minor": int(amount_minor),
    "currency": "RUB",
    "idempotency_key": f"commercial-pay-{task_run_id}",
},
```

### CR-03: Over-authority refund bypass через любой `approval_id`

**File:** `domain/payments/service.py:324-345` (+ `domain/tools/executors/payments.py:220-242`)  
**Severity:** BLOCKER / critical  
**Issue:** `ledger_refund` пропускает authority gate, если `approval_id is not None`, **без** проверки, что Approval существует, status=APPROVED и относится к этому refund. Executor принимает и `approved_approval_id`, и сырой `approval_id`. Agent с capability `payment.ledger.refund` может передать произвольный UUID и списать refund выше `payment_refund_authority_minor`. Gateway OPA для tool не ставит `approval_required` — gate только domain-side.

**Fix:** Перед записью ledger при `amount_minor > authority` требовать verified APPROVED approval (как `_approved_gate_satisfied` / `execute_proposal`): загрузить Approval, status==APPROVED, action_type/`resource.psp_payment_id`/`amount_minor` match. Не принимать «голый» `approval_id` без этой проверки; предпочтительно только `approved_approval_id`.

## Warnings

### WR-01: Confirm не сверяет Amount с invoice

**File:** `domain/payments/service.py:231-249`  
**Issue:** Webhook/`confirm_payment` пишет ledger и ставит Project `paid` на любую `amount_minor` из Notification (или invoice amount, если None). Заниженный Amount при валидном Token → paid при неверной сумме в ledger.

**Fix:** Если `amount_minor` задан и `!= invoice.amount_minor` — ValidationError (или partial-confirm policy явно); не ставить `PAID` при mismatch без Owner reconcile.

### WR-02: Hard-block stop-loss только in-memory Settings

**File:** `domain/economics/stop_loss.py:104-106`, `domain/proposals/service.py:319-324`, `apps/api/settings.py:111`  
**Issue:** `commercial_external_spend_blocked = True` мутирует singleton `get_settings()` в процессе. Рестарт Core / multi-worker сбрасывает kill; OPA снова видит `false`, пока tick не сработает. Soft-hold Initiatives переживают рестарт, hard-block Gateway — нет.

**Fix:** Persist flag (DB/settings row или Redis) и читать его в `kill_flags_from_settings` / lifespan hydrate; tick только синхронизирует.

### WR-03: Finance UI показывает hard-block только по `agg.breach`

**File:** `apps/web/js/finance.js:317-338`  
**Issue:** Stop-loss badges завязаны на `agg.breach` (ratio). Hard-budget breach / уже выставленный `commercial_external_spend_blocked` без ratio-breach рисуют «ok». Aggregate не отдаёт hard-block flag.

**Fix:** Включить в `economics.commercial_ai_cost.get` поле `commercial_external_spend_blocked` (и/или `hard_budget_breached`) и рендерить hardBlock по нему.

### WR-04: Stop-loss после confirm — silent swallow

**File:** `domain/payments/service.py:264-270`  
**Issue:** `except Exception: pass` после confirm глотает сбои evaluate stop-loss без лога — breach может не flip'нуть hard-block после оплаты.

**Fix:** Как минимум `logger.warning(..., exc_info=True)`; лучше не глотать OperationalError целиком.

## Info

### IN-01: `payment.status.get` убивается stop-loss kill

**File:** `governance/protected_actions/registry.py:84-89`, `policies/opa/uprava/authz.rego:227-230`  
**Issue:** Read-tool `payment.status.get` в `PAYMENT_TOOLS` → deny при `commercial_external_spend_blocked`. Может усложнить ops/Finance visibility во время паузы.

**Fix:** Исключить R0 status reads из payment kill set (оставить money-path tools).

### IN-02: Investment не перепроверяет proposal_hash на resume

**File:** `orchestration/langgraph/commercial/investment.py:29-48`, `orchestrator.py:207-230`  
**Issue:** После interrupt достаточно truthy resume; hash из state не сверяется с resume payload. Tamper-path зависит от Runtime/Approval binding снаружи графа.

**Fix:** На resume требовать `{approved, proposal_hash}` и сравнивать с `state["proposal_hash"]`.

---

_Reviewed: 2026-09-25T19:48:00Z_  
_Reviewer: Claude (gsd-code-reviewer)_  
_Depth: standard_  
_Advisory: findings do not block phase ship per orchestrator instruction_
