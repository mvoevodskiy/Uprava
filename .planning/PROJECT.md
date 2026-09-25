# Управа

## What This Is

Детерминированный control plane автономной мультиагентной IT-компании: Postgres + доменные FSM + governance — источник власти; LLM/агенты — заменяемые исполнители. Параллельно поддерживаются четыре режима работы: автономный бизнес-конвейер, разработка для Owner/доверенных, коммерческая поставка внешним клиентам (свои или найденные), смешанные связки — на **едином coding kernel**.

## Core Value

Authority must be deterministic; intelligence may be probabilistic. Один цех разработки на все режимы; стоимость разработки видна всегда; P&L портфелей не смешиваются.

## Requirements

### Validated

- [x] M0: FastAPI + Postgres + Redis outbox + Task/TaskRun FSM + audit + Owner Bearer
- [x] Kill switches default ON
- [x] Спеки: режимы 1–4, `CLIENT_DELIVERY`, shared coding kernel, always-on cost (ADR-021)
- [x] Schema: Initiative / PipelineProfile / client_source / cost_attributions (Phase 3)
- [x] Deploy Variant A (core + data VPS) — LAN + EDGE `uprava-dev` (Phase 1)
- [x] Runtime & Gateway: LangGraph + LiteLLM accounting + Tool Gateway (Phase 4)
- [x] Shared coding kernel on workers (Phase 5)
- [x] Messenger intake TG+VK + CEO Chat via Tool Gateway (Phase 6)
- [x] Autonomous commercial loop §29 + T-Bank payments + commercial AI Cost Ratio + Finance UI (Phase 7 — CI; Owner UAT pending)

### Active

- [ ] Phase 7 Owner UAT: live T-Bank dual payment, kills, TG+VK outbound, Finance visual, dogfood MR (`07-HUMAN-UAT.md`)
- [ ] Backlog 999.3–999.7 (contract depth, Initiatives polish, UI polish, tooling revisit, partner-funded)

### Out of Scope

- Второй control plane на SQLite/messenger FSM — обход Core
- Смешение Owner-directed spend в AI Cost Ratio автономных юнитов
- K8s / Temporal как bootstrap foundation
- Прямой Agent → Telegram/Docker/Git без Tool Gateway

## Context

- Код: M0 modular monolith (`apps/api`, `domain`, `storage`).
- Спеки: `spec/Uprava_v0.2_Bootstrap_Specification.md`, `spec/Uprava_TECHNICAL_SPEC_v0.2.md`, `spec/Управа — настройки проекта.md`.
- ADR-021 фиксирует таксономию и coding kernel.
- Донор механик разработки: mature coding orchestrator (группы/проекты, боты, live, порты) — как worker/integration layer.
- Phase 7 PSP = **T-Bank** Acquiring (sandbox default); ops: `docs/ops/payments-m7.md`, `docs/ops/dogfood-m7.md`.

## Constraints

- **Stack**: Python ≥3.12, FastAPI, PostgreSQL SoT, Redis Streams outbox only
- **Trust**: workers untrusted; no Data access from workers
- **Auth (M0)**: single Owner Bearer; evolve later
- **Language (code)**: Core Python; optional Node sidecar for coding orch mechanics
- **Language (interaction)**: взаимодействие Owner ↔ агенты/GSD **только на русском** — вопросы, ответы, SPEC/CONTEXT/PLAN/SUMMARY и прочий planning-текст; идентификаторы кода, пути файлов и API-имена остаются на английском
- **Git**: коммитить после каждого значимого изменения (см. `.cursor/rules/commit-after-significant-changes.mdc`) — не копить dirty tree

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| 4 product modes + CLIENT_DELIVERY type | Owner clarification 2026-09-09 | ✓ Good |
| Shared coding kernel | Avoid duplicating engineering stack | ✓ Good |
| Always attribute dev cost | Owner steering + margin + autonomy | ✓ Good |
| client_source separate from how we code | Same delivery, different intake | ✓ Good |
| Orch mechanics ≠ Core SoT | Doctrine: deterministic authority | ✓ Good |
| P&L isolation preserved | Don't poison autonomous kill signals | ✓ Good |
| Interaction language = Russian only | Owner 2026-09-19; `response_language: ru` | ✓ Locked |
| Commit after significant changes | Owner 2026-09-19; avoid deferred dirty trees | ✓ Locked |
| Phase 7 PSP = T-Bank (not Tochka) | Owner swap 2026-09-25; Acquiring Token SHA-256 | ✓ Locked |

---
*Last updated: 2026-09-25 — Phase 7 execute complete; human UAT pending*
