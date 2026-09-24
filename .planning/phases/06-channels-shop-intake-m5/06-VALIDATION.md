---
phase: 6
slug: channels-shop-intake-m5
status: approved
nyquist_compliant: true
wave_0_complete: true
created: 2026-09-24
approved: 2026-09-24
---

# Phase 6 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest 9.x + pytest-asyncio (asyncio_mode=auto) |
| **Config file** | `pyproject.toml` `[tool.pytest.ini_options]` |
| **Quick run command** | `pytest tests/unit/test_channel_callbacks.py tests/unit/test_channel_wizard.py -q` |
| **Full suite command** | `pytest tests/unit tests/integration -q -m "not lan"` |
| **Estimated runtime** | ~60–120 seconds (full suite without lan) |

---

## Sampling Rate

- **After every task commit:** Run quick unit command for the touched module
- **After every plan wave:** Run `pytest tests/unit tests/integration -q -m "not lan"`
- **Before `/gsd-verify-work`:** Full suite must be green; CHAT-01/02/03 mapped tests green
- **Max feedback latency:** 120 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 06-W0-* | 06-01 | 0 | CHAT-01..03 | — | stubs exist | unit stubs | Wave 0 file create | ✅ W0 | ✅ green |
| 06-*-callback | 06-05 | 4 | SPEC-3 | T-6-01 | forged/replay denied | unit | `pytest tests/unit/test_channel_callbacks.py -q` | ✅ W0 | ✅ green |
| 06-*-approvals | 06-06 | 5 | CHAT-01 | T-6-01 | Approve/Reject → SoT | integration | `pytest tests/integration/test_channels_approvals.py -q` | ✅ W0 | ✅ green |
| 06-*-race | 06-06 | 5 | SPEC-4 | T-6-07 | one winner on race | integration | `pytest tests/integration/test_channels_race.py -q` | ✅ W0 | ✅ green |
| 06-*-gateway | 06-04 | 3 | CHAT-03 | T-6-03 | send via Gateway only | integration | `pytest tests/integration/test_gateway_channels.py -q` | ✅ W0 | ✅ green |
| 06-*-wizard | 06-07 | 6 | CHAT-02 | T-6-05 | wizard + autonomous reject | integration | `pytest tests/integration/test_channel_wizard.py -q` | ✅ W0 | ✅ green |
| 06-*-webhook | 06-05 | 4 | SPEC-8 | T-6-04 | invalid sig → 4xx | integration | `pytest tests/integration/test_webhooks_channels.py -q` | ✅ W0 | ✅ green |
| 06-*-allowlist | 06-05 | 4 | SPEC-9 | T-6-03 | non-allowlisted no side effect | integration | `pytest tests/integration/test_channel_allowlist.py -q` | ✅ W0 | ✅ green |
| 06-*-secrets | 06-02 | 1 | SPEC-10 | T-6-08 | no plaintext tokens | unit | `pytest tests/unit/test_channel_secrets.py -q` | ✅ W0 | ✅ green |
| 06-*-brief | 06-08 | 7 | SPEC-11 | — | alert + brief idempotent | integration | `pytest tests/integration/test_channel_brief.py -q` | ✅ W0 | ✅ green |
| 06-*-ceo | 06-09 | 8 | SPEC-14 / D-14 | — | list/send via Gateway Runtime | integration | `pytest tests/integration/test_ceo_chat.py -q` | ✅ W0 | ✅ green |
| 06-*-ui | 06-10 | 9 | SPEC-12/13 | T-6-06 | i18n + textContent | unit | `pytest tests/unit/test_i18n_dictionary.py -q` | ✅ | ✅ green |
| 06-*-nyquist | 06-11 | 10 | Nyquist sign-off | — | unskip green + VALIDATION complete | full suite | `pytest tests/unit tests/integration -q -m "not lan"` | ✅ W0 | ✅ green |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

*Wave 0 stubs created in plan 06-01; later plans unskip. Plan order: 01 stubs → 02 schema/SOPS → 03 adapters → 04 gateway send → 05 webhooks/callbacks/allowlist → 06 approvals+race → 07 wizard → 08 brief → 09 CEO chat → 10 Owner UI → 11 Nyquist/VALIDATION sign-off.*

*06-11 (2026-09-24): zero remaining `M5 Wave 0 stub — unskip in later plan` skips; optional live smoke uses `@pytest.mark.lan` + `UPRAVA_MESSENGER_SMOKE=1` only.*

---

## Wave 0 Requirements

- [x] `tests/unit/test_channel_callbacks.py` — opaque token mint/verify/forge/replay
- [x] `tests/unit/test_channel_wizard.py` — step transitions + autonomous reject
- [x] `tests/unit/test_channel_secrets.py` — redaction + Settings resolve
- [x] `tests/integration/test_webhooks_channels.py` — TG header + VK confirmation/secret
- [x] `tests/integration/test_channels_approvals.py` — notify + approve/reject both adapters
- [x] `tests/integration/test_channels_race.py` — §46 conflict path
- [x] `tests/integration/test_gateway_channels.py` — send tools + allowlist + kills
- [x] `tests/integration/test_channel_wizard.py` — Gateway initiative.create path
- [x] `tests/integration/test_channel_allowlist.py` — ACL
- [x] `tests/integration/test_channel_brief.py` — alerts + brief idempotency
- [x] `tests/integration/test_ceo_chat.py` — list/send via Gateway Runtime path
- [x] httpx.MockTransport fixtures for `api.telegram.org` and `api.vk.ru`
- [x] pytest marker reuse `lan` + env `UPRAVA_MESSENGER_SMOKE=1` for optional live smoke

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Live TG/VK bot round-trip on EDGE | CHAT-01/02 | Needs real bot tokens + Owner chat | Set SOPS secrets; `UPRAVA_MESSENGER_SMOKE=1 pytest -m lan …`; verify card in chat |
| Owner UI «Каналы» + «CEO Chat» visual | SPEC-12/13 | Browser UX | Open Owner UI; confirm i18n, no XSS HTML, deep-links |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < 120s
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** approved 2026-09-24 (plan 06-11) — CHAT-01/02/03 mapped suites green; Wave 0 stubs cleared; backlog 999.1 absorbed/closed by Phase 6.
