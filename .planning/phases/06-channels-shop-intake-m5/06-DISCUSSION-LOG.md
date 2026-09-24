# Phase 6: Channels & shop intake (M5) - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-09-24
**Phase:** 06-channels-shop-intake-m5
**Areas discussed:** adapters/ingress, approval cards/callbacks, Gateway tools, shop wizard, brief/alerts, CEO Chat, Owner UI, ops/kills/tests (single batch, all areas)

---

## Mode

User requested: all questions from all areas as one list; recommended options marked. Equivalent to `--all` + `--batch` + `--analyze` + text.

---

## Channel adapters & ingress

| Q | Options | Selected |
|---|---------|----------|
| 1 Shared Protocol vs separate | a Protocol+thin adapters / b independent / c mega-if | ✓ a |
| 2 Webhook location | a Core FastAPI / b microservice / c nginx-only | ✓ a |
| 19 VK transport | a Callback API webhook / b Long Poll / c user DM | ✓ a |

**User's choice:** Recommended (a) for all three.

---

## Approval cards & callbacks

| Q | Options | Selected |
|---|---------|----------|
| 3 When to notify | a every PENDING / b R2+ / c manual notify tool | ✓ a |
| 4 Opaque callback | a HMAC token / b server map / c bare id | ✓ a |
| 5 Race UX | a conflict msg+deep-link / b silent / c retry spam | ✓ a |

**User's choice:** Recommended (a).

---

## Gateway messenger tools

| Q | Options | Selected |
|---|---------|----------|
| 6 Tool ids | a telegram.send+vk.send / b messenger.send / c raw HTTP | ✓ a |
| 7 Who can send | a Owner+Agent+peer allowlist / b Owner only / c any Agent | ✓ a |

**User's choice:** Recommended (a).

---

## Shop wizard

| Q | Options | Selected |
|---|---------|----------|
| 8 Session state | a Postgres / b Redis / c in-memory | ✓ a |
| 9 OWNER_DIRECTED steps | a structured+confirm / b LLM parse / c one-liner | ✓ a |
| 10 CLIENT_DELIVERY steps | a +client_source buttons / b always inbound / c full economics | ✓ a |

**User's choice:** Recommended (a).

---

## Brief & alerts

| Q | Options | Selected |
|---|---------|----------|
| 11 Schedule | a 1×/day / b 2×/day / c /brief only | ✓ **b** |
| 12 Runner | a Core outbox tick / b systemd / c external cron | ✓ a |
| 13 Content | a counts+top N+deep-link / b full dump / c counts only | ✓ a |

**User's choice:** **11b** — twice daily; schedule must be **easily configurable**. 12a, 13a recommended.

**Notes:** Configurability called out explicitly — Settings list of times + timezone, not code constants.

---

## CEO Chat

| Q | Options | Selected |
|---|---------|----------|
| 14 Runtime binding | a Gateway runtime / b direct LiteLLM / c stub echo | ✓ a |
| 15 History | a Postgres+Gateway list / b checkpoint only / c sessionStorage | ✓ a |

**User's choice:** Recommended (a).

---

## Owner UI

| Q | Options | Selected |
|---|---------|----------|
| 16 Pages | a channels.html+ceo-chat.html+UI-SPEC / b one tabbed / c no UI-SPEC | ✓ a |
| 17 Allowlist UX | a UI bind/revoke / b Ansible only / c auto-first-writer | ✓ a |

**User's choice:** Recommended (a).

---

## Ops / kills / tests

| Q | Options | Selected |
|---|---------|----------|
| 18 Kill switches | a per-channel flags / b global only / c none | ✓ a |
| 20 CI | a mocks+opt-in smoke / b live every PR / c unit parse only | ✓ a |

**User's choice:** Recommended (a).

---

## Claude's Discretion

- Default brief slot clock times if unset; Settings schema for multi-slot schedule
- Package/table naming within D-01/D-08/D-15
- HMAC key material sourcing
- Exact CEO graph wiring under D-14
- OPA risk_class for send tools

## Deferred Ideas

- Avito / sites / marketplaces; Phase 7 autonomous_pipeline; public client bot (from SPEC)
