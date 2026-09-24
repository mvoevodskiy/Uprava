---
phase: 06-channels-shop-intake-m5
verified: 2026-09-24T16:06:14Z
status: human_needed
score: 6/6 must-haves verified
overrides_applied: 0
human_verification:
  - test: "Live Telegram/VK bot round-trip через EDGE"
    expected: "Карточка Approval / wizard / alert видны в чате; webhook 2xx на https://uprava-dev.mp.aaa0.ru/v1/webhooks/{telegram|vk}"
    why_human: "Нужны реальные bot tokens + Owner chat; CUTOVER EDGE и UPRAVA_MESSENGER_SMOKE=1 — ops/Owner"
  - test: "Owner UI «Каналы» + «CEO Chat» в браузере"
    expected: "i18n RU, status/allowlist/brief работают через Gateway; CEO Chat history+composer без raw HTML XSS; Approvals Web UI по-прежнему доступен"
    why_human: "Визуальный UX и browser wiring не закрываются unit/integration фикстурами"
---

# Phase 6: Channels & shop intake (M5) Verification Report

**Phase Goal:** Owner получает Telegram и VK как полноценные каналы (паритет): approval cards → Core Approval SoT, shop wizard OWNER_DIRECTED/CLIENT_DELIVERY через Gateway, alerts + configurable daily brief, Owner UI «Каналы» + «CEO Chat»; messenger side effects только через Gateway; webhook на EDGE `https://uprava-dev.mp.aaa0.ru`.

**Verified:** 2026-09-24T16:06:14Z  
**Status:** human_needed  
**Re-verification:** No — initial verification

ROADMAP `success_criteria` для Phase 6 пуст — must-haves выведены из goal + PLAN frontmatter (не сужая scope). Requirement IDs: **CHAT-01**, **CHAT-02**, **CHAT-03**.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
| --- | --- | --- | --- |
| 1 | TG+VK approval cards → Core Approval SoT (Approve/Reject + race UX) — CHAT-01 | ✓ VERIFIED | `domain/approvals/service.py` enqueue `channel.approval.notify` + `notify_approval_created`; `domain/channels/service.py` `_handle_approval_callback` → `gateway_execute` `approval.approve\|reject`; race → conflict message + deep-link; tests `test_channels_approvals.py`, `test_channels_race.py` |
| 2 | Shop wizard OWNER_DIRECTED / CLIENT_DELIVERY через Gateway; `autonomous_pipeline` rejected — CHAT-02 | ✓ VERIFIED | `domain/channels/wizard.py` step machine + TTL sessions; confirm → `create_payload`; `service.py` confirm → `gateway_execute_side_effect(initiative.create)`; autonomous rejected at `STEP_CLIENT_SOURCE`; integration `test_channel_wizard.py` |
| 3 | Alerts on approve/deny + configurable multi-slot daily brief | ✓ VERIFIED | `settings.brief.get/update` in CHANNELS_EXECUTORS; `brief.py` `brief.daily:{date}:{slot}` idempotency + lifespan tick in `apps/api/main.py`; resolve alerts via `notify_approval_resolved`; `test_channel_brief.py` |
| 4 | Owner UI «Каналы» + «CEO Chat» (Gateway-only, i18n) | ✓ VERIFIED | `apps/web/channels.html` + `ceo-chat.html` + nav on Owner pages; `channels.js` / `ceo-chat.js` → `gatewayExecute` only; `tool-map.js` channel.*/settings.brief.*/ceo_chat.*/runtime.*; `ru.json` keys; Approvals UI intact (`btn-approve`); no `innerHTML=` in channel JS |
| 5 | Messenger side effects только через Gateway; Agent не обходит — CHAT-03 | ✓ VERIFIED | `telegram.send`/`vk.send` live in CHANNELS_EXECUTORS; removed from `_NOT_IMPLEMENTED_IDS` (only `git.write` remains); allowlist before HTTP; `PolicyService.hard_kill` + OPA `disable_telegram`/`disable_vk`; Agent caps exclude send tools (`test_gateway_channels.py`) |
| 6 | Public webhooks + EDGE URL contract `uprava-dev.mp.aaa0.ru` | ✓ VERIFIED | `apps/api/routes/webhooks.py` `/v1/webhooks/telegram\|vk` (no Owner Bearer); opaque HMAC callbacks; VK confirmation plain string; `docs/ops/channels-m5.md` EDGE URLs; infra `uprava-dev.conf` |

**Score:** 6/6 truths verified (automated). Human items below do not reduce this score but set overall status to `human_needed`.

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | ----------- | ------ | ------- |
| `storage/migrations/versions/0006_channels_m5.py` | channel_* + ceo_chat_messages | ✓ VERIFIED | 253 lines; peers/sessions/tokens/settings/ceo_chat_messages |
| `integrations/channels/{protocol,telegram,vk,fixtures}.py` | Protocol + fixed hosts + MockTransport | ✓ VERIFIED | `api.telegram.org` / `api.vk.ru` only |
| `domain/tools/executors/channels.py` | CHANNELS_EXECUTORS | ✓ VERIFIED | send + channel.* + brief + ceo_chat |
| `domain/tools/registry.py` | Live registration | ✓ VERIFIED | telegram/vk not in `_NOT_IMPLEMENTED_IDS` |
| `apps/api/routes/webhooks.py` | Public webhooks | ✓ VERIFIED | Wired in `main.py` |
| `domain/channels/{callbacks,service,notify,wizard,brief,ceo_chat}.py` | Domain logic | ✓ VERIFIED | Substantive; wired |
| `apps/web/channels.html` / `ceo-chat.html` + JS | Owner UI | ✓ VERIFIED | Gateway + textContent |
| `docs/ops/channels-m5.md` | Ops EDGE/SOPS | ✓ VERIFIED | Webhook URLs + smoke |
| `06-VALIDATION.md` | nyquist_compliant | ✓ VERIFIED | `nyquist_compliant: true` |
| Channel test modules (unit+integration) | Unskipped green | ✓ VERIFIED | 47 passed, 1 deselected (`lan`) |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| Approval create | `channel.approval.notify` | outbox + `notify_approval_created` | ✓ WIRED | Best-effort send via CHANNELS_EXECUTORS |
| Webhook callback | `approval.approve\|reject` | `gateway_execute_side_effect` | ✓ WIRED | Owner subject path |
| Wizard confirm | `initiative.create` | `gateway_execute_side_effect` | ✓ WIRED | No direct Initiative ORM write from bot |
| Lifespan | brief tick | `start_brief_tick_task` → `execute_*_send` | ✓ WIRED | Idempotency key `brief.daily:…` |
| `channels.js` | `channel.status.get` / allowlist / brief | `gatewayExecute` | ✓ WIRED | tool-map keys |
| `ceo-chat.js` | `runtime.start\|resume` + `ceo_chat.message.list` | `gatewayExecute` | ✓ WIRED | `ceo_chat: true` meta; no LiteLLM |
| `telegram.send` executor | `TelegramAdapter.send` | trusted Settings token | ✓ WIRED | Allowlist gate first |
| `PolicyService.evaluate_tool` | `disable_telegram`/`disable_vk` | hard_kill | ✓ WIRED | `governance/policy_service.py` |

> Note: `gsd-sdk query verify.key-links` reported `Source file not found` for logical from-names (not file paths) — ignored; links verified manually.

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
| -------- | ------------- | ------ | ------------------ | ------ |
| Approval card notify | peers + opaque tokens | `channel_peers` + `mint_callback_token` | Yes (DB) | ✓ FLOWING |
| Wizard confirm | `create_payload` | draft JSONB session | Yes → Gateway | ✓ FLOWING |
| Channels UI status/allowlist/brief | Gateway results | `channel.*` / `settings.brief.*` | Yes (tools) | ✓ FLOWING |
| CEO Chat history | `state.messages` | `ceo_chat.message.list` → `ceo_chat_messages` | Yes (DB) | ✓ FLOWING |
| Daily brief body | pending approvals + tasks | DB queries in `render_brief_text` | Yes | ✓ FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| CHAT-01/02/03 mapped suites | `.venv/bin/pytest` channel unit+integration `-m "not lan"` | `47 passed, 1 deselected` in ~316s | ✓ PASS |
| Wave 0 stub skips gone | `rg 'M5 Wave 0 stub'` on channel tests | no matches | ✓ PASS |
| Registry live tools | inspect `_NOT_IMPLEMENTED_IDS` | only `git.write` | ✓ PASS |

### Probe Execution

| Probe | Command | Result | Status |
| ----- | ------- | ------ | ------ |
| — | — | No `scripts/**/probe-*.sh` declared for Phase 6 | SKIPPED |

### Requirements Coverage

| Requirement | Source Plan(s) | Description | Status | Evidence |
| ----------- | -------------- | ----------- | ------ | -------- |
| CHAT-01 | 06-01,02,03,05,06,08,10,11 | Telegram (then VK) Owner approvals | ✓ SATISFIED | Notify cards + approve/reject SoT + race + alerts; TG+VK fixtures |
| CHAT-02 | 06-01,07,10,11 | Shop intake OWNER_DIRECTED/CLIENT_DELIVERY via Gateway | ✓ SATISFIED | Wizard + `initiative.create`; autonomous rejected |
| CHAT-03 | 06-01,02,03,04,05,09,10,11 | No Agent→messenger bypass of Tool Gateway | ✓ SATISFIED | Live send tools; Agent deny; tokens never to Agent |

**Orphaned requirements:** none — REQUIREMENTS.md maps exactly CHAT-01/02/03 to Phase 6; all appear in PLAN frontmatter.

**Backlog:** 999.1 marked closed/absorbed in ROADMAP (VK parity).

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| — | — | No `TBD`/`FIXME`/`XXX` in phase channel sources | — | — |
| `domain/channels/notify.py` / `brief.py` | — | Core calls `execute_telegram_send`/`execute_vk_send` directly (not full `gateway_execute` OPA pipeline) | ℹ️ Info | Intentional (avoid nested R2); still CHANNELS_EXECUTORS + allowlist/kills; Agent path remains Gateway-gated |
| `domain/channels/service.py` | answer_callback | Adapter used for inbound callback ACK | ℹ️ Info | Not Agent side effect; inbound webhook UX |

### Confirmation Bias Counter (disconfirmation)

1. **Partial surface:** Core notify/brief skip full Gateway HTTP pipeline — still executor + allowlist; CHAT-03 Agent path covers the requirement intent.
2. **Misleading-looking pass:** VALIDATION `nyquist_compliant: true` is documentation; independently confirmed by pytest 47 passed and zero Wave 0 stub skips.
3. **Uncovered live path:** Real EDGE TLS + bot tokens not exercised in CI (`@pytest.mark.lan` deselected) — routed to human verification.

### Human Verification Required

### 1. Live Telegram/VK bot round-trip on EDGE

**Test:** Выставить SOPS secrets; применить EDGE cutover при необходимости; `UPRAVA_MESSENGER_SMOKE=1 pytest -m lan …`; проверить карточку/wizard/alert в реальном чате.  
**Expected:** Webhook 2xx на `https://uprava-dev.mp.aaa0.ru/v1/webhooks/{telegram|vk}`; side effects только для allowlisted peers.  
**Why human:** Нужны live tokens и Owner chat; CI использует MockTransport.

### 2. Owner UI «Каналы» + «CEO Chat» visual

**Test:** Открыть Owner UI с Bearer; пройти status/allowlist/brief; отправить сообщение в CEO Chat; убедиться что Approvals Web UI на месте.  
**Expected:** RU i18n, textContent-only messages, Gateway banners, revoke confirm.  
**Why human:** Browser UX / XSS feel / visual polish.

### Gaps Summary

Автоматически проверяемые must-haves фазы достигнуты в codebase. Блокирующих gaps нет. Общий статус `human_needed` из‑за manual-only пунктов VALIDATION (live messenger + UI visual) и зависимости live EDGE cutover от Owner ops.

---

_Verified: 2026-09-24T16:06:14Z_  
_Verifier: Claude (gsd-verifier)_
