---
phase: 6
slug: channels-shop-intake-m5
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-09-24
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
| 06-W0-* | 01 | 0 | CHAT-01..03 | — | stubs exist | unit stubs | Wave 0 file create | ❌ W0 | ⬜ pending |
| 06-*-callback | TBD | TBD | SPEC-3 | T-6-01 | forged/replay denied | unit | `pytest tests/unit/test_channel_callbacks.py -q` | ❌ W0 | ⬜ pending |
| 06-*-approvals | TBD | TBD | CHAT-01 | T-6-01 | Approve/Reject → SoT | integration | `pytest tests/integration/test_channels_approvals.py -q` | ❌ W0 | ⬜ pending |
| 06-*-race | TBD | TBD | SPEC-4 | T-6-07 | one winner on race | integration | `pytest tests/integration/test_channels_race.py -q` | ❌ W0 | ⬜ pending |
| 06-*-gateway | TBD | TBD | CHAT-03 | T-6-03 | send via Gateway only | integration | `pytest tests/integration/test_gateway_channels.py -q` | ❌ W0 | ⬜ pending |
| 06-*-wizard | TBD | TBD | CHAT-02 | T-6-05 | wizard + autonomous reject | integration | `pytest tests/integration/test_channel_wizard.py -q` | ❌ W0 | ⬜ pending |
| 06-*-webhook | TBD | TBD | SPEC-8 | T-6-04 | invalid sig → 4xx | integration | `pytest tests/integration/test_webhooks_channels.py -q` | ❌ W0 | ⬜ pending |
| 06-*-allowlist | TBD | TBD | SPEC-9 | T-6-03 | non-allowlisted no side effect | integration | `pytest tests/integration/test_channel_allowlist.py -q` | ❌ W0 | ⬜ pending |
| 06-*-secrets | TBD | TBD | SPEC-10 | T-6-08 | no plaintext tokens | unit | `pytest tests/unit/test_channel_secrets.py -q` | ❌ W0 | ⬜ pending |
| 06-*-brief | TBD | TBD | SPEC-11 | — | alert + brief idempotent | integration | `pytest tests/integration/test_channel_brief.py -q` | ❌ W0 | ⬜ pending |
| 06-*-ui | TBD | TBD | SPEC-12/13 | T-6-06 | i18n + textContent | unit | `pytest tests/unit/test_i18n_dictionary.py -q` | ⚠️ extend | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `tests/unit/test_channel_callbacks.py` — opaque token mint/verify/forge/replay
- [ ] `tests/unit/test_channel_wizard.py` — step transitions + autonomous reject
- [ ] `tests/unit/test_channel_secrets.py` — redaction + Settings resolve
- [ ] `tests/integration/test_webhooks_channels.py` — TG header + VK confirmation/secret
- [ ] `tests/integration/test_channels_approvals.py` — notify + approve/reject both adapters
- [ ] `tests/integration/test_channels_race.py` — §46 conflict path
- [ ] `tests/integration/test_gateway_channels.py` — send tools + allowlist + kills
- [ ] `tests/integration/test_channel_wizard.py` — Gateway initiative.create path
- [ ] `tests/integration/test_channel_allowlist.py` — ACL
- [ ] `tests/integration/test_channel_brief.py` — alerts + brief idempotency
- [ ] `tests/integration/test_ceo_chat.py` — list/send via Gateway Runtime path
- [ ] httpx.MockTransport fixtures for `api.telegram.org` and `api.vk.ru`
- [ ] pytest marker reuse `lan` + env `UPRAVA_MESSENGER_SMOKE=1` for optional live smoke

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Live TG/VK bot round-trip on EDGE | CHAT-01/02 | Needs real bot tokens + Owner chat | Set SOPS secrets; `UPRAVA_MESSENGER_SMOKE=1 pytest -m lan …`; verify card in chat |
| Owner UI «Каналы» + «CEO Chat» visual | SPEC-12/13 | Browser UX | Open Owner UI; confirm i18n, no XSS HTML, deep-links |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
