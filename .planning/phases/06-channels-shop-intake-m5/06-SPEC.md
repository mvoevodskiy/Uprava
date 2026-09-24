# Phase 6: Channels & shop intake (M5) — Specification

**Created:** 2026-09-24
**Ambiguity score:** 0.09 (gate: ≤ 0.20)
**Requirements:** 14 locked

## Goal

Owner получает Telegram **и** VK как полноценные каналы (паритет): approval cards с Approve/Reject в Core Approval SoT, shop-style wizard для создания `OWNER_DIRECTED` / `CLIENT_DELIVERY` через Tool Gateway, scheduled daily brief + alerts, Owner UI страницы «Каналы» и «CEO Chat»; любой side effect в мессенджер — только через Gateway; webhook на публичный EDGE `https://uprava-dev.mp.aaa0.ru`.

## Background

Phase 5 закрыла shared coding kernel (Gateway coding tools live; `telegram.send` и `git.write` остаются в `_NOT_IMPLEMENTED_IDS`). Approvals SoT + Owner Web UI (`/ui/approvals.html`) + Gateway `approval.*` уже работают; race Telegram↔Web описан в Tech Spec §46 (optimistic locking). Пакета `telegram/` / `vk/`, webhook routes и messenger adapters нет. CHAT-01/02/03 открыты в REQUIREMENTS. Backlog **999.1** (VK transport parity) **поглощается** этой фазой — VK не откладывается. EDGE `uprava-dev.mp.aaa0.ru` уже проксирует на `192.168.33.210:8000`. Phase 7 (autonomous commercial / `autonomous_pipeline` intake) — следующая.

## Requirements

1. **Telegram approvals (CHAT-01)**: Bot отправляет краткий approval card и принимает Approve/Reject; результат пишет в Core Approval SoT; deep-link открывает детали в Web UI.
   - Current: Approvals только через Web UI / Gateway `approval.*`; нет Telegram adapter
   - Target: при `approval_required` / pending Approval Owner получает card в Telegram; Approve/Reject → тот же transition engine, что Web; deep-link на `/ui/approvals.html?id=…`
   - Acceptance: E2E: создать Approval → card в Telegram (или тестовый webhook fixture) → Approve → Approval APPROVED в DB/API; Reject → REJECTED; messenger-only статус без записи в Core — fail

2. **VK approvals parity**: Тот же approval UX и SoT-семантика, что Telegram.
   - Current: VK отсутствует; 999.1 в backlog
   - Target: VK bot/community adapter: card + Approve/Reject + deep-link; тот же Core SoT
   - Acceptance: интеграционный/fixture E2E для VK Approve и Reject зеркалит Telegram-кейсы; 999.1 закрывается этой фазой

3. **Opaque callback security**: Callback payload opaque/signed или mapped server-side; нет предсказуемых голых approval id без защиты (Tech Spec §47).
   - Current: нет messenger callbacks
   - Target: replay/forgery чужого callback не меняет Approval; истёкший/чужой token → deny + audit
   - Acceptance: тест forged/replayed/tampered callback → Approval state неизменен; audit фиксирует отказ

4. **Concurrent Approve/Reject (§46)**: Telegram/VK и Web UI работают параллельно; optimistic locking как сейчас.
   - Current: Web UI version lock; messenger нет
   - Target: один transition выигрывает; второй получает conflict (аналог 409 / Gateway conflict)
   - Acceptance: параллельный Approve (messenger) + Reject (Web) на одном `version` → ровно одно финальное состояние; второй вызов — conflict, не silent overwrite

5. **Gateway-only messenger writes (CHAT-03)**: `telegram.send` (и VK-эквивалент) исполняются только через Tool Gateway; Agent не видит bot token.
   - Current: `telegram.send` → `NOT_IMPLEMENTED`; нет VK send tool
   - Target: live Gateway tools для send; trusted adapter читает секрет; прямой Agent→messenger API отсутствует
   - Acceptance: вызов send через Gateway → сообщение/fixture receipt; попытка side effect в обход Gateway в коде/тестах запрещена (нет raw token у Agent); CHAT-03 pass

6. **Shop wizard OWNER_DIRECTED (CHAT-02)**: Многошаговый диалог в Telegram **и** VK создаёт `OWNER_DIRECTED` Initiative/Task через Gateway tools (не прямой DB write из бота).
   - Current: создание только Owner Web / Gateway domain tools из UI
   - Target: wizard (несколько шагов + подтверждение) → Gateway → сущности с `initiative_type=OWNER_DIRECTED`
   - Acceptance: E2E wizard на каждом транспорте → Initiative/Task видны в Core/Owner UI; бот не пишет в Postgres в обход Gateway

7. **Shop wizard CLIENT_DELIVERY + client_source**: Wizard создаёт `CLIENT_DELIVERY` с выбором `client_source` ∈ {`owner_provided`, `trusted_referral`, `inbound`}; без `autonomous_pipeline`.
   - Current: `client_source` есть в Initiative domain; messenger intake нет
   - Target: шаги wizard включают выбор источника клиента; `autonomous_pipeline` недоступен в Phase 6
   - Acceptance: E2E для каждого из трёх `client_source`; попытка задать `autonomous_pipeline` через messenger → reject/validation error

8. **Webhook ingress via EDGE**: Telegram/VK updates принимаются webhook’ом в Core через `https://uprava-dev.mp.aaa0.ru` (→ `192.168.33.210:8000`); не long-polling как основной режим.
   - Current: EDGE проксирует API; messenger webhook routes отсутствуют
   - Target: документированные webhook endpoints + verify secret/signature; reachable с публичного EDGE hostname
   - Acceptance: health/fixture POST на webhook path через EDGE URL (или эквивалентный reverse-proxy test) → 2xx и обработка; без валидной подписи → 4xx

9. **Owner allowlist**: Писать боту и пользоваться CEO Chat могут только allowlisted Owner identity (Telegram user id / VK id + Owner session в Web).
   - Current: нет messenger ACL
   - Target: non-allowlisted sender игнорируется/deny + audit; Web CEO Chat требует Owner auth
   - Acceptance: тест non-allowlisted message → no Gateway side effect; allowlisted → обработка

10. **Secrets via SecretReference**: Токены ботов в SOPS `secrets.yml` + `SecretReference` (`secret_store://telegram/...`, `secret_store://vk/...`); plaintext не в Git.
    - Current: паттерн SOPS/SecretReference есть (coding); telegram/vk refs нет
    - Target: runtime adapter резолвит ref; Agent capability без секрета
    - Acceptance: в Git нет plaintext bot tokens; adapter execute с ref успешен в fixture; Agent payload/env без token

11. **Alerts + daily brief**: Кроме approval cards — alerts по approval approve/deny (и связанным gate-событиям) + ежедневный brief (сводка pending Approvals / Tasks) по расписанию; на обоих транспортах.
    - Current: нет messenger notify кроме будущего send stub
    - Target: event alerts + scheduled daily brief; расписание конфигурируемо (timezone/time — discuss)
    - Acceptance: тест approve/deny → alert отправлен (или fixture receipt); scheduled job/tick → brief с ненулевой/пустой сводкой без ошибки

12. **Owner UI «Каналы»**: Страница статуса/привязки каналов (Telegram + VK), allowlist, deep-links в ботов; не замена Approvals UI.
    - Current: нет channels page
    - Target: `/ui/` страница «Каналы» в стиле Owner UI; Approvals Web остаётся
    - Acceptance: страница загружается под Owner token; показывает статус каналов / allowlist / ссылки; `/ui/approvals.html` по-прежнему работает

13. **CEO Chat UI**: Owner страница чата с компанией/агентом (история + ввод); запросы идут через Gateway / Runtime, не в обход.
    - Current: Bootstrap §30 перечисляет CEO Chat; страницы нет
    - Target: история + input; сообщения → Gateway/Runtime path; параллельно мессенджерам
    - Acceptance: Owner отправляет сообщение в UI → появляется в истории; side effects только через Gateway; 401 без Owner token

14. **Bot ∥ Web, не замена**: Messenger дополняет Approvals Web UI и domain UI; не удаляет и не делает Web read-only.
    - Current: только Web
    - Target: оба канала равноправны для Approve/Reject и intake (через Gateway)
    - Acceptance: Approve в Web без бота возможен; Approve в боте без Web возможен; оба пути пишут в один SoT

## Boundaries

**In scope:**
- Telegram + VK: approvals, shop wizard (OWNER_DIRECTED + CLIENT_DELIVERY), alerts, daily brief
- Gateway tools: `telegram.send` + VK-эквивалент live; CHAT-03 enforce
- Webhook ingress через EDGE `uprava-dev.mp.aaa0.ru`
- Opaque/signed callbacks; optimistic locking race
- Owner allowlist; SOPS + SecretReference для bot credentials
- Owner UI: «Каналы» + «CEO Chat»
- Закрытие backlog 999.1 (VK parity)

**Out of scope:**
- Avito / сайты / биржи / прочие каналы — отдельный backlog
- Phase 7 autonomous commercial loop и `client_source=autonomous_pipeline` intake — Phase 7
- Публичный клиентский бот (не-Owner) — не Owner trust boundary
- Замена или удаление Owner Approvals Web UI — бот параллелен
- `git.write` и прочие non-messenger NOT_IMPLEMENTED — не эта фаза
- Полный Tech Spec §110 E2E self-mod / M6 — вне Phase 6

## Constraints

- Webhook — основной режим доставки updates; публичный hostname уже есть (`uprava-dev.mp.aaa0.ru` → core:8000)
- Messenger не Source of Truth (Bootstrap §30 / CODE-04 наследие): только Core Approval / Initiative SoT
- Agent never sees bot tokens (Tech Spec §54–56)
- VK паритет по функционалу с Telegram в рамках этой фазы (не «заготовка транспорта»)
- Точное время/TZ daily brief и детали UX wizard/CEO Chat — implementation decisions в discuss-phase; наличие brief/wizard/CEO Chat — locked здесь

## Acceptance Criteria

- [ ] Telegram Approve/Reject меняет Core Approval SoT; deep-link открывает Web card
- [ ] VK Approve/Reject паритетен Telegram; backlog 999.1 закрыт артефактом фазы
- [ ] Forged/replayed callback не меняет Approval; есть audit deny
- [ ] Параллельный messenger Approve + Web Reject → один winner + conflict второму
- [ ] `telegram.send` / VK send executable через Gateway; Agent без bot token; bypass side effect отсутствует
- [ ] Wizard OWNER_DIRECTED на Telegram и VK создаёт сущности только через Gateway
- [ ] Wizard CLIENT_DELIVERY с `owner_provided` | `trusted_referral` | `inbound`; `autonomous_pipeline` отклонён
- [ ] Webhook reachable через EDGE URL с verify; invalid signature → 4xx
- [ ] Non-allowlisted sender не вызывает Gateway side effects
- [ ] Bot tokens только SOPS + SecretReference; нет plaintext в Git
- [ ] Approval event → alert; scheduled daily brief отрабатывает на обоих транспортах
- [ ] Owner UI «Каналы» и «CEO Chat» работают под Owner auth; Approvals Web UI сохранён
- [ ] CHAT-01, CHAT-02, CHAT-03 закрываемы verifier’ом как pass/fail

## Ambiguity Report

| Dimension           | Score | Min  | Status | Notes |
|---------------------|-------|------|--------|-------|
| Goal Clarity        | 0.95  | 0.75 | ✓      | Full M5 + VK parity + CEO Chat + Channels UI |
| Boundary Clarity    | 0.92  | 0.70 | ✓      | Avito/Phase7/public bot out; 999.1 in |
| Constraint Clarity  | 0.85  | 0.65 | ✓      | EDGE webhook; SOPS refs; allowlist; SoT rules |
| Acceptance Criteria | 0.88  | 0.70 | ✓      | 14 req + checkbox list; hard fails A/B/C |
| **Ambiguity**       | 0.09  | ≤0.20| ✓      | |

## Interview Log

| Round | Perspective     | Question summary | Decision locked |
|-------|-----------------|------------------|-----------------|
| 1     | Researcher      | MVP vs full; shop shape; ingress | Approvals+send primary shape; shop=wizard; webhook; EDGE `uprava-dev` live |
| 2     | Simplifier      | CHAT-02 in phase? cut 50%? handoff? | Full phase (no cut); wizard OWNER_DIRECTED+CLIENT_DELIVERY; explained `client_source` |
| 3     | Boundary Keeper | client_source; out-list; done | Select 3 sources (no autonomous); out=Avito/Phase7/public bot; done=E2E+«Каналы» |
| 4     | Failure Analyst | scope confirm; hard fails; race | VK+brief+CEO Chat in; bot∥Web; fail=messenger-SoT/bypass/forge; optimistic lock |
| 5     | Seed Closer     | VK depth; brief; CEO Chat | VK full parity; alerts+scheduled daily brief; CEO Chat=Owner page via Gateway/Runtime |
| 6     | Seed Closer     | ACL; secrets; gaps | Owner allowlist only; SOPS+SecretReference; write SPEC |

---

*Phase: 06-channels-shop-intake-m5*
*Spec created: 2026-09-24*
*Next step: /gsd:discuss-phase 6 — implementation decisions (how to build what's specified above)*
