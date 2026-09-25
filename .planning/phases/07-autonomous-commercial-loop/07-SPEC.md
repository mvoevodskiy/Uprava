# Phase 7: Autonomous commercial loop — Specification

**Created:** 2026-09-25
**Ambiguity score:** 0.02 (gate: ≤ 0.20)
**Requirements:** 18 locked

## Goal

Полный автономный коммерческий контур Bootstrap §29 без MVP-урезаний: opportunity → research/debate → CEO proposal → Owner Approval → investment/validation → sales (каналы §16) → реальная оплата через payment gateway → DELIVERY тем же coding kernel → economics → scale/pivot/close; плюс `OWNER_SPONSORED_COMMERCIAL`, дочерний `CLIENT_DELIVERY` (`client_source=autonomous_pipeline`), AI Cost Ratio / stop-loss на коммерческом портфеле, Finance UI (§15.1 / §30), и dogfood — ≥1 Owner-принятое изменение в репозитории Управы через тот же loop.

## Background

Phases 0–6 закрыли control plane, Variant A, OPA/Approvals, Initiative domain (типы + `commercial_ai_cost_aggregate` с `ratio: null`), Gateway/Runtime (coding для `OWNER_DIRECTED` / `CLIENT_DELIVERY`; `runtime.start` для `AUTONOMOUS_COMMERCIAL` → unsupported), shared coding kernel, Telegram/VK channels + shop wizard (отклоняет `autonomous_pipeline`). Seed PipelineProfile — только OWNER_DIRECTED + CLIENT_DELIVERY. Payment gateway, outbound sales помимо messenger, stop-loss автоматика, Finance page и E2E §29 в коде отсутствуют. Backlog **999.2** (dogfood) **поглощается** этой фазой; **999.3** (глубокий contract/billing) и новые worker-хосты / второй coding runtime — **вне** фазы.

## Requirements

1. **AUTONOMOUS_COMMERCIAL E2E (§29)**: Полный runnable контур от opportunity search до economics review и scale/pivot/close proposal.
   - Current: тип в enum есть; runtime отвергает `AUTONOMOUS_COMMERCIAL`; нет opportunity/sales/payment loop
   - Target: живой/интеграционный прогон: opportunity → cheap filter → multi-model research → debate → CEO proposal → Owner Approval → investment/validation → build → limited outbound → customer → payment confirmed → DELIVERY (coding kernel) → economics → proposal scale|pivot|close
   - Acceptance: verifier/UAT проходит весь путь с артефактами proposal + Approval + Task/Initiative в Core; обрыв на любом обязательном шаге §29 → fail

2. **Research → Debate → CEO Proposal → Owner Approval**: Полный decision path обязателен на verify (не stub-skip).
   - Current: нет commercial research/debate/CEO proposal workflow
   - Target: три model routes / synthesis / advocate-critic-CFO path (или эквивалент Bootstrap §29) заканчиваются CEO proposal и Owner Approval card до investment
   - Acceptance: интеграционный/живой прогон фиксирует proposal payload + Owner APPROVE до создания/активации commercial Project; запуск investment без Approval → deny

3. **OWNER_SPONSORED_COMMERCIAL**: Отдельный обязательный прогон спонсируемой гипотезы Owner.
   - Current: тип есть; отдельного pipeline/runtime path нет
   - Target: Owner thesis → commercial validation/economics/stop-loss без обязательного opportunity-selection; при внешних заказах — DELIVERY через shared kernel / child delivery
   - Acceptance: UAT/интеграция: создана `OWNER_SPONSORED_COMMERCIAL`, пройдены commercial rules + stop-loss path; фаза без этого прогона → fail

4. **Child CLIENT_DELIVERY (autonomous_pipeline)**: DELIVERY найденного клиента как `CLIENT_DELIVERY` с `client_source=autonomous_pipeline`.
   - Current: wizard Phase 6 отвергает `autonomous_pipeline`; coding path для CLIENT_DELIVERY есть
   - Target: создание дочерней (или связанной) `CLIENT_DELIVERY` из autonomous sales; `parent_initiative_id` желателен, но не hard-gate verify
   - Acceptance: отдельный прогон с `client_source=autonomous_pipeline` + DELIVERY через coding kernel; неверный/запрещённый source → validation error; отсутствие `parent_initiative_id` при верном source — не fail

5. **Shared coding kernel on DELIVERY**: Исполнение коммерческой поставки только через существующий CODE-01 kernel (без второго coding stack).
   - Current: kernel live для OWNER_DIRECTED/CLIENT_DELIVERY; AUTONOMOUS coding graph out of scope Phase 5
   - Target: `runtime.start` / coding path поддерживает commercial DELIVERY (AUTONOMOUS unit и/или child CLIENT_DELIVERY) тем же Gateway/Worker path
   - Acceptance: ≥1 успешный coding DELIVERY на коммерческом контуре; отдельный несовместимый coding stack не появляется

6. **Payment gateway + реальные деньги**: Оплата через контролируемый payment gateway; SoT «оплачено» в Core.
   - Current: нет payment gateway; только kill-флаги в governance
   - Target: Tool Gateway payment tools + живой PSP-адаптер; webhook/confirm → Core payment status; UAT на боевом контуре Owner
   - Acceptance: (a) успешная живая оплата малой суммой → статус оплачено в Core; (b) отдельная живая оплата на `AUTONOMOUS` path и отдельно на child `CLIENT_DELIVERY`; без «оплачено» нельзя считать payment DoD закрытым

7. **Payment vs DELIVERY gate**: Для `AUTONOMOUS_COMMERCIAL` coding/DELIVERY клиента — только после «оплачено»; для `OWNER_SPONSORED_COMMERCIAL` оплата не обязательна для старта исполнения.
   - Current: нет payment gate
   - Target: enforce по `initiative_type` (и child delivery из autonomous pipeline следует правилу оплаченного заказа)
   - Acceptance: тест AUTONOMOUS DELIVERY до оплаты → deny; после оплаты → allow; OWNER_SPONSORED может стартовать исполнение без payment status

8. **Kill DISABLE_PAYMENTS**: Рубильник оплат fail-closed.
   - Current: kill flag существует в policy surface; payment execute path нет
   - Target: при включённом запрете оплат Gateway/payment path не проводит деньги
   - Acceptance: UAT/интеграция: с рубильником успешная оплата невозможна; audit/deny зафиксирован; без рубильника — путь из req 6 работает

9. **Sales channels §16**: Адаптеры всех целевых каналов: Telegram, VK, Avito, websites, marketplaces/freelance exchanges, social networks.
   - Current: TG+VK live (Phase 6); остальных нет
   - Target: для каждого канала — реальный API-клиент + Gateway tool + OPA; Agent без сырых секретов канала
   - Acceptance: код/registry содержит все каналы §16 с API-клиентом (не пустой stub-only); OPA/Gateway deny без policy; отсутствие канала из списка → fail фазы

10. **Outbound UAT scope**: Живой outbound UAT обязателен на TG+VK; прочие каналы — mock/CI при наличии реальных клиентов (req 9).
    - Current: TG+VK send через Gateway
    - Target: limited outbound commercial messages на TG+VK в UAT; Avito/websites/marketplaces/social — CI/mock fixtures
    - Acceptance: UAT фиксирует ≥1 живой outbound на TG и на VK из commercial loop; CI зелёный для остальных адаптеров на mock

11. **Kill DISABLE_OUTBOUND**: Рубильник исходящих fail-closed, проверяется в UAT.
    - Current: `disable_outbound_network` / outbound kills есть; commercial outbound path нет
    - Target: при запрете outbound коммерческие send не уходят ни в один канал
    - Acceptance: UAT: рубильник включён → нет реальной отправки; выключен → outbound из req 10 возможен

12. **Gateway-only payments & outbound**: Любые оплаты и исходящие sales только через Tool Gateway + OPA; обход = fail фазы.
    - Current: messenger sends через Gateway; payment tools нет
    - Target: нет Agent→PSP и Agent→channel API в обход Gateway; secrets через SecretReference
    - Acceptance: тесты/review: прямой side effect в обход Gateway отсутствует; вызов только через `gateway/execute` (или эквивалент); bypass attempt → deny + audit

13. **AI Cost Ratio**: Считаемый ratio по коммерческому портфелю; `ratio` больше не `null` для рабочих commercial units.
    - Current: `commercial_ai_cost_aggregate` возвращает `ratio: None`; costs по COST-01 пишутся
    - Target: Ratio = AI-related commercial costs / attributable revenue; числитель = model/LLM + worker/sandbox/preview + напрямую связанные agent tool costs коммерческих инициатив; порог настраиваемый Owner’ом, **дефолт 25%** в конфиге обязателен
    - Acceptance: aggregate/API отдаёт numeric ratio при ненулевом revenue; отсутствие default threshold в конфиге → fail; Owner-directed costs не входят в commercial kill Ratio (COST-02); на Finance Owner-траты, если показаны, явно подписаны как не-коммерция

14. **Stop-loss / no scale without Approval**: При Ratio > threshold или spend > hard budget → pause/closure proposal + Owner Approval; scale без Approval запрещён.
    - Current: нет stop-loss автоматики
    - Target: автоматический proposal pause/close при нарушении; scale/pivot/close — Approval-gated
    - Acceptance: тест превышения threshold/budget → proposal + pending Approval; попытка scale без Approval → deny; после Approve — transition по payload

15. **Scale / pivot / close proposals**: Все три типа proposal прогонимы в фазе.
    - Current: Proposal entity в спеках; commercial proposals не реализованы как DoD path
    - Target: scale, pivot, close доступны как формальные proposals с Approval path
    - Acceptance: интеграционные прогоны (не обязательно один живой бизнес на все три) успешно создают каждый тип и доводят до Owner decision path

16. **Refund ledger-only**: Возврат отражается в ledger без обязательного реального PSP refund.
    - Current: нет refund path
    - Target: ledger entry / domain record для refund до authority limit; реальный PSP refund не требуется для DoD
    - Acceptance: тест создаёт refund ledger record связанный с оплатой/заказом; сверх authority → Approval/deny (если limit задан); PSP money-back не проверяется как обязательный UAT

17. **Finance UI (§30 / §15.1)**: Отдельная Owner-страница Finance с полным набором метрик §15.1 числами (без «n/a»-заглушек как DoD).
    - Current: нет Finance page; Initiatives/costs частично в UI Phase 3
    - Target: `/ui/` Finance: revenue, margin, AI cost, AI Cost Ratio (с порогом), CAC, conversion, pipeline, refunds, payback, capital efficiency, development cost per delivery; stop-loss статусы; deep-link на Approvals
    - Acceptance: страница грузится под Owner token; каждая метрика §15.1 отображается числом (0 допустим); Ratio и stop-loss статусы видны; 401 без token

18. **Dogfood Управы**: Самодоработка через тот же commercial/coding loop (без отдельного INTERNAL_CAPABILITY gate как обязательного DoD).
    - Current: backlog 999.2; self-mod production запрещён конституцией без sandbox/eval — path не закрыт продуктом
    - Target: ≥1 изменение в репозитории Управы, принятое Owner (MR/merge Approval), прогнанное через loop фазы; отдельный INTERNAL_CAPABILITY тип не обязателен для accept
    - Acceptance: существует Owner-approved MR/изменение в uprava repo, трассируемое к Task/Initiative фазы; отсутствие такого артефакта → fail; 999.2 закрывается/поглощается этой фазой

## Boundaries

**In scope:**
- Полный AUTONOMOUS_COMMERCIAL контур Bootstrap §29
- OWNER_SPONSORED_COMMERCIAL + child/related CLIENT_DELIVERY (`autonomous_pipeline`)
- PipelineProfile(s) и runtime path для коммерческих типов
- Sales adapters §16 + Gateway/OPA + kill outbound/payments
- Payment gateway + живые оплаты UAT (AUTONOMOUS и child CLIENT_DELIVERY)
- AI Cost Ratio (numeric) + configurable threshold (default 25%) + stop-loss/scale gates
- Proposals scale/pivot/close
- Refund as ledger record (без обязательного PSP refund)
- Owner Finance page (§15.1 metrics)
- Dogfood: Owner-accepted change in uprava repo via same loop (поглощает 999.2)
- CFO/kill-scale UI signals на Finance

**Out of scope:**
- Глубокий contract/billing agency-mode (акты, НДС, сложные договоры) — backlog **999.3**
- Новые worker-хосты / второй coding runtime — не расширяем Phase 5 inventory ради Phase 7
- Реальный PSP refund money-path как обязательный DoD (ledger-only)
- Живой outbound UAT на Avito/websites/marketplaces/social (достаточно mock/CI при реальных API-клиентах)
- Обязательный `parent_initiative_id` hard-gate (желателен; verify без него при верном `client_source` — ok)

## Constraints

- Coding DELIVERY только через shared kernel (CODE-01); не второй control plane
- Payments и outbound sales — только Tool Gateway + OPA + kill switches; secrets через SecretReference
- Commercial AI Cost Ratio / kill-scale не подменяет коммерцию неподписанными Owner-directed spend (COST-02); UI обязан явно маркировать Owner vs commercial
- Default AI Cost Ratio threshold = 25% в конфиге; Owner может менять; отсутствие дефолта = fail
- AUTONOMOUS customer DELIVERY после Core «оплачено»; OWNER_SPONSORED может без оплаты
- Живые деньги и outbound-kill проверки — на боевом/Owner контуре, не только sandbox-фикшн без real-money path
- Currency / money — minor units / Decimal conventions проекта (RUB)

## Acceptance Criteria

- [ ] E2E AUTONOMOUS_COMMERCIAL проходит Bootstrap §29 path до economics + proposal
- [ ] Research → debate → CEO proposal → Owner Approval зафиксированы до investment
- [ ] Отдельный прогон OWNER_SPONSORED_COMMERCIAL успешен
- [ ] Отдельный прогон CLIENT_DELIVERY с `client_source=autonomous_pipeline` + DELIVERY через shared kernel
- [ ] Живая оплата успешна на AUTONOMOUS path и отдельно на child CLIENT_DELIVERY
- [ ] AUTONOMOUS DELIVERY до «оплачено» → deny; после → allow; OWNER_SPONSORED без оплаты может стартовать
- [ ] UAT: DISABLE_PAYMENTS блокирует оплату; без флага — оплата проходит
- [ ] UAT: DISABLE_OUTBOUND блокирует исходящие; живой outbound на TG и VK из commercial loop
- [ ] Все каналы §16 имеют реальный API-клиент + Gateway tool + OPA; не-TG/VK закрыты mock/CI
- [ ] Нет payment/outbound side effects в обход Tool Gateway
- [ ] `commercial_ai_cost_aggregate` (или successor) отдаёт numeric ratio; default threshold 25% в конфиге
- [ ] Ratio > threshold или spend > hard budget → pause/closure proposal + Approval; scale без Approval → deny
- [ ] Proposals scale, pivot, close прогонимы
- [ ] Refund ledger record создаётся без обязательного PSP refund
- [ ] Finance page показывает полный §15.1 набор числами + stop-loss + deep-link Approvals
- [ ] ≥1 Owner-accepted изменение в uprava repo через loop; 999.2 поглощён
- [ ] 999.3 и новые workers/2nd runtime не требуются для закрытия фазы

## Ambiguity Report

| Dimension           | Score | Min  | Status | Notes |
|---------------------|-------|------|--------|-------|
| Goal Clarity        | 0.98  | 0.75 | ✓      | Полный §29 + sponsored + child delivery + dogfood |
| Boundary Clarity    | 0.96  | 0.70 | ✓      | 999.3 и 2nd runtime out; 999.2 in |
| Constraint Clarity  | 0.97  | 0.65 | ✓      | Gateway kills, ratio default 25%, payment gates |
| Acceptance Criteria | 0.98  | 0.70 | ✓      | Live money, dual payment UAT, Finance §15.1 |
| **Ambiguity**       | 0.02  | ≤0.20| ✓      | |

## Interview Log

| Round | Perspective     | Question summary | Decision locked |
|-------|-----------------|------------------|-----------------|
| 1     | Researcher      | Срез done / дыры / revenue | Полный §29 без урезаний; E2E связка; реальный payment gateway |
| 2     | Researcher+Simplifier | Типы / каналы / money UAT | AUTONOMOUS+SPONSORED+child CLIENT_DELIVERY; все §16; реальные деньги |
| 3     | Boundary Keeper | Out of scope / stop-loss / done | Out: 999.3, 2nd runtime; In: 999.2+Finance; stop-loss+Approval; E2E+оба доп. прогона |
| 4     | Failure Analyst | Ложная экономика / bypass / dogfood | UI label Owner vs commercial; Gateway-only; dogfood без обязательного INTERNAL_CAPABILITY gate |
| 5     | Seed Closer     | Channel verify / payment UAT / Finance | Live outbound TG+VK; payment+kill UAT; отдельная Finance page |
| 6     | Seed Closer     | Payment vs DELIVERY / dogfood artifact / threshold | AUTONOMOUS after paid; SPONSORED may unpaid; ≥1 uprava MR; threshold configurable default 25% |
| 7     | Seed Closer     | Dual payment / §29 research / adapters | Payment на AUTONOMOUS и child CD; полный research path; real API clients |
| 8     | Seed Closer     | Refund / proposals / ratio numerator | Ledger-only refund; scale+pivot+close; model+worker+tool costs |
| 9     | Seed Closer     | Outbound kill / parent link / Finance metrics | Outbound kill UAT; parent_id optional; полный §15.1 числами |

---

*Phase: 07-autonomous-commercial-loop*
*Spec created: 2026-09-25*
*Next step: /gsd-discuss-phase 7 — implementation decisions (how to build what's specified above)*
