# Company OS v0.2 --- Bootstrap Specification

Полная техническая спецификация автономной мультиагентной IT-компании.

> Примечание: основной документ формируется как Markdown, чтобы его
> можно было сразу положить в репозиторий и передать Codex.

## 0. Назначение

Company OS --- платформа автономной мультиагентной IT-компании, которая
должна исследовать направления, запускать проекты, создавать
IT-продукты, искать и обслуживать клиентов, принимать оплату, исполнять
заказы, вести экономику и контролируемо самосовершенствоваться.

Целевая модель: **AI-компания во владении человека, но без участия
владельца в операционной деятельности**.

Владелец задаёт идеи и Конституцию, утверждает стратегические решения,
капитал и защищённые изменения, получает отчётность и может провалиться
до любого решения, агента, задачи, tool call или LLM call.

## 1. Зафиксированные требования

-   Область: любые законные IT-направления.
-   Основная цель: устойчивые автономные бизнесы.
-   Вторичная цель: дешёвые быстрые эксперименты.
-   Минимальный целевой оборот коммерческой бизнес-единицы: 15 000
    ₽/мес.
-   AI Cost Ratio: LLM + непосредственно связанная агентная
    инфраструктура \<= 25% attributed revenue в рабочем режиме.
-   Начальный экспериментальный капитал: 30 000 ₽.
-   Первоначальный автономный spending limit: ориентировочно 1 000--2
    000 ₽ с дальнейшим ростом по результатам.
-   Целевая автономность: L3.
-   Bootstrap: L1--L2.
-   Проект закрывается только после решения Owner; агенты готовят
    обоснование.
-   Межпроектное перераспределение капитала --- по предложению CEO/CFO и
    с подтверждением Owner.
-   Агенты могут создавать подчинённых в рамках бюджета и полномочий.
-   Реальные средства оплаты допустимы через контролируемый payment
    layer.
-   Клиентский цикл должен стать полностью автономным: переговоры →
    предложение → стандартная сделка → оплата → исполнение → поддержка.
-   Каналы: Telegram, VK, Avito, сайты, биржи, соцсети, входящие
    обращения.
-   Outbound разрешён по формализованным правилам и лимитам.
-   Pricing/A-B tests разрешены агентам.
-   Refund разрешён до лимита.
-   Клиент не переводится на Owner как на оператора.
-   Гибридная оргструктура: постоянное руководство + временные project
    teams.
-   Структурированные споры агентов обязательны.
-   Разные роли должны иметь конфликтующие objective functions.
-   Self-improvement включает prompts, skills, tools, code, processes,
    experience.
-   Изменение production возможно после независимого одобрения
    вышестоящим субъектом; protected core --- только после Owner
    approval и через внешний deployment mechanism.
-   Модели выбираются динамически; предпочтение дешёвому multi-model
    research, затем synthesis/escalation.
-   Инфраструктура гибридная.
-   Owner получает web dashboard, CEO chat, Telegram approvals и
    регулярные отчёты.
-   Верхнеуровневая сущность работы — **Initiative**, а не только коммерческий Project.
-   Принципиальные **режимы работы** (продуктовый язык): (1) автономный бизнес-конвейер; (2) разработка для Owner / доверенных лиц; (3) коммерческая разработка для внешних клиентов; (4) смешанные режимы.
-   Доменные `initiative_type`: `OWNER_DIRECTED`, `OWNER_SPONSORED_COMMERCIAL`, `AUTONOMOUS_COMMERCIAL`, `CLIENT_DELIVERY`, `INTERNAL_CAPABILITY` (см. §8, §10).
-   Внешний клиент (режим 3) может быть **предоставлен Owner/доверенными** или **найден и проведён** автономным бизнес-конвейером; источник клиента (`client_source`) — отдельное поле, не отдельный способ писать код.
-   **Ядро разработки** (IMPLEMENTATION → QA → preview/acceptance) едино или максимально близко для всех режимов; различаются обвязка этапов и критерии успеха.
-   **Стоимость разработки** (LLM + worker + infra, атрибуция на Initiative/Project/Task) считается **всегда**, включая директивные заказы Owner — для взвешенного управления. Изоляция P&L портфелей при этом сохраняется: spend Owner-directed не искажает kill/scale-сигналы автономного коммерческого портфеля.
-   Для `OWNER_DIRECTED` мета-цель Owner считается утверждённой и не проходит проверку коммерческой перспективности; система оптимизирует способ достижения цели.
-   Экономика Owner-directed инициатив изолирована от экономики автономного коммерческого портфеля и не должна искажать его AI Cost Ratio, ROI или решения о масштабировании.
-   Этапы инициатив собираются динамически из общей библиотеки stages через `PipelineProfile`; market research, sales, validation и другие этапы могут быть отключены или сокращены.
-   Общими между портфелями остаются capabilities: агенты, tools, knowledge, models, evals, **coding kernel** и инфраструктура.

## 2. Главный архитектурный принцип

**Компания не существует внутри prompt, LLM или agent framework.**

Компания существует в Company OS: - в PostgreSQL; - доменных
сущностях; - иерархии; - полномочиях; - бюджетах; - журнале; -
знаниях; - решениях; - политиках.

LLM и agent runtime --- заменяемые исполнители.

## 3. Архитектура

``` text
OWNER
  │
  ├── Web Dashboard
  ├── CEO Chat
  └── Telegram approvals
          │
     COMPANY OS API
          │
 ┌────────┼─────────┐
 Organisation    Economics    Knowledge
 Agents          Budgets      Provenance
 Projects        Ledger       Experience
 Tasks           P&L          Decisions
 └────────┬─────────┘
          │
   GOVERNANCE KERNEL
          │
   OPA + Budget Gate
   Approval + Secrets
          │
      TOOL GATEWAY
          │
   MCP / Native / Sandbox
          │
 external services
```

Agent runtime:

``` text
Company OS
  │
Runtime Adapter
  ├── LangGraph
  ├── OpenAI Agents SDK (optional)
  ├── Microsoft Agent Framework (future)
  └── future runtimes
        │
    Model Router
        │
     LiteLLM
        │
 OpenAI / Claude / Gemini / local / other
```

## 4. Рекомендуемый стек

### Core

-   Python 3.12+
-   FastAPI
-   Pydantic
-   SQLAlchemy 2.x
-   Alembic
-   PostgreSQL
-   Redis
-   Docker Compose

### LangGraph --- USE

Использовать как runtime stateful workflows, interrupts, checkpointing и
durable agent execution. Не использовать как source of truth
организации.

### LiteLLM --- USE

Центральный model gateway: routing, fallback, unified API, cost
tracking, budgets, rate limits.

### Open Policy Agent --- USE

Policy Decision Point. Company OS/Tool Gateway являются Policy
Enforcement Point.

### Langfuse --- USE

Self-hosted AI observability: traces, datasets, experiments,
online/offline eval.

### OpenHands --- USE AS CODING CAPABILITY

Готовая software-engineering capability в sandbox. Результат ---
branch/PR/artifacts, а не прямой production deployment.

### MCP --- USE AS TOOL STANDARD

Предпочтительный протокол инструментов. MCP authorization не заменяет
корпоративный Governance Kernel.

### OpenAI Agents SDK --- OPTIONAL

Для отдельных специализированных agents/workflows; не фундамент Company
OS.

### Microsoft Agent Framework --- WATCH/FUTURE ADAPTER

Для нового проекта AutoGen не выбирать фундаментом.

### Temporal --- DEFER

Добавить, когда появятся реальные долгоживущие mission-critical business
workflows.

### CrewAI --- NOT REQUIRED IN BOOTSTRAP

Можно подключить позже как runtime конкретной команды, если будет
измеримая выгода.

## 5. Constitution v1

1.  Все действия должны быть законными и соответствовать правилам
    площадок.
2.  Агент выполняет только явно разрешённые действия.
3.  Агент не может повысить собственные полномочия, лимит, role level
    или доступ к secrets.
4.  Все значимые действия оставляют append-only audit event.
5.  Запрещён обход Tool Gateway, OPA, budget controls и audit.
6.  Credentials не передаются модели, если действие может выполняться
    gateway.
7.  Governance Kernel, security, audit, payment controls, secrets и
    Constitution enforcement --- protected core.
8.  Protected core изменяется только через PR, тесты, security review,
    Owner approval и внешний deployment mechanism.
9.  Запрещено выдавать запланированное действие за выполненное,
    предположение за факт или simulated result за production result.
10. Каждый платный model/tool/action атрибутируется Agent + Task +
    Project.
11. Выход за authority всегда создаёт escalation/Approval, а не попытку
    обхода.
12. Клиентская операционка не эскалируется Owner.
13. Закрытие проекта --- Owner.
14. Межпроектное перераспределение капитала --- Owner.
15. Агент может предложить собственное улучшение, но не может быть
    финальным approver новой версии.
16. Значимые изменения требуют независимого review.

## 6. Организация

``` text
OWNER
└── CEO
    ├── Strategy Director
    │   ├── Opportunity Hunter
    │   ├── Market Research
    │   └── Critic
    ├── CFO
    │   ├── Unit Economics
    │   └── Budget Controller
    ├── CTO
    │   ├── Architect
    │   ├── Developer capability
    │   ├── DevOps
    │   ├── QA
    │   └── Security
    ├── Commercial Director
    │   ├── Marketing
    │   ├── Lead Generation
    │   ├── Sales
    │   └── Account Management
    ├── Operations
    │   ├── Delivery
    │   └── Support
    └── Compliance
        ├── Legal
        └── Risk
```

Постоянных агентов должно быть мало. Researcher A/B/C, Developer, Sales
worker и подобные роли создаются временно.

## 7. Bootstrap agents

Постоянный минимальный набор: 1. CEO 2. Strategy/Opportunity 3. Research
Coordinator 4. Critic 5. CFO 6. CTO 7. Commercial Director 8.
Evaluator/QA

## 8. Доменные сущности

### Agent

Долговременная организационная сущность:
`id, role, manager, status, authority_profile, active_version, cost_center, lifecycle`.

### AgentVersion

Immutable version:
`instructions, model_policy, tools, skills, memory_policy, parent_version, benchmark, approval, deployment_state`.

Production AgentVersion не редактируется in-place.

### Initiative

Нейтральная верхнеуровневая сущность для любой значимой работы компании.

Ключевые поля:
`id, name, initiative_type, pipeline_profile_id, owner_agent, objective, objective_source, client_source, status, approved_budget, spent, created_at, review_at, parent_initiative_id`.

Продуктовые режимы ↔ `initiative_type`:
| Режим | Типичный type | Смысл |
|-------|---------------|--------|
| 1. Автономный бизнес-конвейер | `AUTONOMOUS_COMMERCIAL` | Система ищет, продаёт, ведёт юнит |
| 2. Разработка для Owner / доверенных | `OWNER_DIRECTED` (+ часто `INTERNAL_CAPABILITY`) | Цель задана; без «стоит ли хотеть» |
| 3. Коммерческая разработка внешним | `CLIENT_DELIVERY` | Внешний заказчик, приёмка, маржа заказа |
| 4. Смешанные | комбинация + `parent_initiative_id` / смена профиля | Например 1→стадия DELIVERY = ядро 3 |

`initiative_type`:
- `OWNER_DIRECTED` — Owner или доверенное лицо задаёт мета-цель; перспективность цели не оценивается; экономика = эффективность исполнения в рамках бюджета; **стоимость разработки всё равно атрибутируется**.
- `OWNER_SPONSORED_COMMERCIAL` — Owner предписывает проверить/развивать коммерческую гипотезу; opportunity-selection можно пропустить, но после запуска действуют коммерческие validation/economics.
- `AUTONOMOUS_COMMERCIAL` — идея/лид найдены системой; полный opportunity/research/validation/business pipeline; исполнение заказа использует **то же coding kernel**, что и `CLIENT_DELIVERY`.
- `CLIENT_DELIVERY` — коммерческая разработка / поставка для внешнего клиента (договор, SLA, приёмка, маржа). Клиент может быть `owner_provided` / `trusted_referral` / `inbound` / `autonomous_pipeline` (см. `client_source`).
- `INTERNAL_CAPABILITY` — развитие самой Company OS, tools, agents, инфраструктуры или процессов; экономика через capability ROI / экономию / качество (частный случай режима 2 на уровне платформы).

`client_source` (для инициатив с внешним заказчиком, иначе null):
`owner_provided` | `trusted_referral` | `inbound` | `autonomous_pipeline`.

### Project

Project становится специализированным коммерческим представлением Initiative, а не универсальной сущностью всей работы. Для обратной совместимости в bootstrap допустимо хранить Project как 1:1 extension коммерческой Initiative.

Поля:
`initiative_id, stage, thesis, market, business_model, revenue, ai_cost, ai_cost_ratio, total_cost, success_conditions, stop_conditions`.

Коммерческие stages:
`IDEA → RESEARCH → INVESTMENT → VALIDATION → OPERATING → SCALING`, плюс `PAUSED/CLOSURE_PROPOSED/CLOSED`.

### PipelineProfile

Определяет, какие stages проходит конкретная Initiative, их порядок, глубину, budgets, approvals и exit criteria. Pipeline не должен быть жёстко зашит по типу проекта.

Пример параметров:
`research.depth, market_validation.enabled, external_sales.enabled, architecture.enabled, implementation.enabled, qa.enabled, security_review.mode, deployment.enabled, maintenance.enabled, budget.hard_limit, deadline`.

### StageDefinition / InitiativeStage

Общая библиотека переиспользуемых stages:
`DISCOVERY, REQUIREMENTS, SOLUTION_RESEARCH, MARKET_RESEARCH, FEASIBILITY, ARCHITECTURE, PLANNING, IMPLEMENTATION, QA, SECURITY, DEPLOYMENT, VALIDATION, PRICING, LEAD_GENERATION, SALES, DELIVERY, SUPPORT, MEASUREMENT, IMPROVEMENT`.

Один и тот же stage может использоваться разными типами Initiative, но его policy, depth и success criteria задаются PipelineProfile.

### Task

Имеет assignee, acceptance criteria, budget, deadline, risk class,
expected output schema.

### Proposal

Формализует launch, budget increase, restructuring, replacement, tool
creation, code/policy improvement.

### Decision

Хранит question, options, positions, evidence, assumptions, confidence,
chosen option, expected result, actual result и review trigger.

### Approval

Связан с неизменяемым hash payload. После approval параметры действия
нельзя незаметно заменить.

### Budget

Scope: company/project/agent/task; hard/warning limits; spent/reserved.

### LedgerEntry

Предпочтительно double-entry. Денежные значения --- Decimal/minor units,
не float.

### Knowledge

`claim, scope, provenance, observations, confidence, created_by, verified_by, expires_at, supersedes`.

### Tool / ToolVersion

Версионируемые capability с schema, scopes, cost model, risk class,
tests, approvals.

### Policy

Версионируемая policy-as-code.

### AuditEvent

Append-only:
`actor, project, task, event_type, input_hash, output_hash, trace_id, policy_decision, cost, payload`.
Желательно hash chaining.

## 9. Agent lifecycle

``` text
PROPOSED → CREATED → SANDBOX → EVALUATING → ACTIVE
                                      │
                                 IMPROVING
                                      │
                                  NEW VERSION
                                      │
                                   ACTIVE
                                      ↓
                            REPLACEMENT_PROPOSED
                                      ↓
                                   RETIRED
```

Вышестоящий агент может автоматически заменить нижестоящего, если
replacement прошёл eval и это не меняет фундаментальную оргструктуру.

## 10. Initiative pipelines и lifecycle

Company OS не предполагает один универсальный коммерческий конвейер. Каждая Initiative получает `InitiativeType` и `PipelineProfile`.

### 10.0. Единое ядро разработки (Coding Kernel)

Независимо от режима работы стадии реализации используют **общее ядро**:

```text
REQUIREMENTS → SOLUTION_RESEARCH(LIGHT|FULL) → [ARCHITECTURE] → PLANNING
  → IMPLEMENTATION (coding kernel) → QA → [PREVIEW/STAGING]
  → ACCEPTANCE | DELIVERY
```

Coding kernel (переиспользуемый capability-слой):
worktree/branch → coding agent / OpenHands (или эквивалент) → PR/MR → review → merge по политике → artifacts → опционально ephemeral preview (порты, TTL, квоты на staging/workers).

Одинаково для: `OWNER_DIRECTED`, `INTERNAL_CAPABILITY`, `CLIENT_DELIVERY` и стадии исполнения `AUTONOMOUS_COMMERCIAL` / `OWNER_SPONSORED_COMMERCIAL`. Различаются обвязка (market/sales), approvals и Definition of Done — не сам цех разработки.

Механики управления разработкой, онбординга репозиториев/групп, messenger-канала заказов, контроля контейнеров и защиты портов (в т.ч. из mature coding-orchestrator patterns) портируются в этот слой, а не как второй control plane.

### 10.1. OWNER_DIRECTED (режим 2)

Owner или доверенное лицо — ключевой заказчик и постановщик мета-задачи. Саму цель система не оценивает на коммерческую перспективность и не вправе отменить её из-за TAM, ROI или отсутствия внешнего спроса.

Система вправе оспаривать и улучшать **метод достижения цели**: предлагать готовый open-source компонент вместо собственной разработки, менять архитектуру, сокращать объём, выбирать более дешёвый инструмент и сообщать о рисках/невозможности.

Типовой pipeline:
`OWNER META-TASK → REQUIREMENTS → SOLUTION_RESEARCH(light/deep) → ARCHITECTURE → PLANNING → IMPLEMENTATION → QA → DEPLOYMENT → ACCEPTANCE → MAINTENANCE`.

Обычно отключены:
`MARKET_RESEARCH, commercial opportunity scoring, LEAD_GENERATION, external SALES, CAC/market validation`.

Стоимость разработки **считается и показывается Owner** (budget variance, AI/infra cost per task).

### 10.2. OWNER_SPONSORED_COMMERCIAL (мост к режимам 1/3)

Owner говорит: «эту коммерческую гипотезу проверяем». Система не обязана доказывать, что идея достойна попасть в портфель до старта, но после выделения validation budget проект живёт по коммерческим правилам.

Типовой pipeline:
`OWNER THESIS → SOLUTION_RESEARCH → MVP → VALIDATION → SALES → ECONOMICS → OPERATING/SCALING`  
(при появлении внешних заказов — стадии DELIVERY через то же coding kernel / дочерний `CLIENT_DELIVERY`).

### 10.3. AUTONOMOUS_COMMERCIAL (режим 1)

Полный автономный конвейер:
`OPPORTUNITY SEARCH → CHEAP FILTER → MULTI-MODEL RESEARCH → DEBATE → CEO PROPOSAL → OWNER APPROVAL (bootstrap) → INVESTMENT → VALIDATION → OPERATING → SCALING`.

Клиентский цикл внутри юнита: переговоры → сделка → оплата → **DELIVERY (coding kernel)** → support.

Именно этот портфель оптимизируется по устойчивой выручке, margin, CAC, AI Cost Ratio и эффективности капитала. Найденный клиент на этапе поставки использует те же механики, что режим 3 (`CLIENT_DELIVERY`), с `client_source=autonomous_pipeline`.

### 10.4. CLIENT_DELIVERY (режим 3)

Коммерческая разработка / поставка для **внешнего** клиента без обязательного полного opportunity-конвейера на входе.

Типовой pipeline:
`INTAKE (ТЗ/договор) → REQUIREMENTS → SOLUTION_RESEARCH → ARCHITECTURE → PLANNING → IMPLEMENTATION → QA → [PREVIEW] → DELIVERY → ACCEPTANCE → SUPPORT`.

Обычно отключены на входе: opportunity search, market scoring «стоит ли Owner этого хотеть».  
Обязательны: бюджет/маржа заказа, приёмка клиентом, атрибуция cost разработки, Tool Gateway / sandbox для исполнения.

`client_source`:
- `owner_provided` / `trusted_referral` — клиент Owner или доверенных; вход сразу в delivery;
- `inbound` — входящее обращение;
- `autonomous_pipeline` — лид/сделка из режима 1 (часто как дочерняя Initiative или стадия той же Initiative).

Клиент не эскалируется на Owner как на оператора исполнения (Constitution), кроме protected approvals.

### 10.5. INTERNAL_CAPABILITY

Внутренние проекты Company OS: новый tool, browser adapter, CRM integration, улучшение агента, Model Router и т. п.

Оцениваются по:
- стоимости создания и эксплуатации;
- ожидаемой экономии;
- росту качества/скорости;
- снижению риска;
- количеству инициатив, которые смогут переиспользовать capability.

Не требуют внешних продаж. Используют то же coding kernel.

### 10.6. Смешанные режимы (режим 4)

Допускаются явно:
- родитель `AUTONOMOUS_COMMERCIAL` + дочерний `CLIENT_DELIVERY` на исполнение заказа;
- `OWNER_DIRECTED` продукт → позже коммерциализация через `OWNER_SPONSORED_COMMERCIAL` / `CLIENT_DELIVERY`;
- смена или расширение `PipelineProfile` без смены SoT.

Запрещено неявно смешивать P&L и kill-критерии разных портфелей без правил атрибуции (§15, §44).

### 10.7. Разделение типов исследования

`MARKET_RESEARCH` отвечает: «стоит ли делать это как бизнес?». Для OWNER_DIRECTED и чистого CLIENT_DELIVERY (уже есть заказ) обычно отключён.

`SOLUTION_RESEARCH` отвечает: «как наиболее эффективно реализовать уже утверждённую цель / заказ?». Для OWNER_DIRECTED и CLIENT_DELIVERY обычно обязателен хотя бы в LIGHT-режиме.

### 10.8. Общий принцип

**Экономика разделена, интеллект и coding kernel общи.** Initiative могут использовать общих CTO/Research/Developer/QA, общие Tools, Knowledge, Evals и Infrastructure, но их бюджеты, P&L, decision criteria и portfolio metrics не смешиваются.

## 11. Multi-model Research

``` text
Question decomposition
        ↓
    Source plan
        ↓
 ┌──────┼──────┐
 R-A    R-B    R-C
 cheap different models
 └──────┼──────┘
        ↓
 Evidence normalization
        ↓
 Contradiction detection
        ↓
 Synthesizer
        ↓
 Critic
        ↓
 Confidence
        ↓
 low? → targeted second wave / premium model
```

Независимые исследователи не видят выводы друг друга до synthesis. Факты
отделяются от inference. Источники и confidence обязательны.

## 12. Structured Debate

Свободный бесконечный group chat не используется.

Каждая дискуссия имеет question, evidence set, roles, max rounds, cost
ceiling, deadline и output schema.

Типовые роли: - Advocate --- доказывает GO; - Critic --- ищет причины
NO; - CFO --- экономика; - CTO --- feasibility; - Sales --- первые
клиенты; - Risk/Legal --- ограничения; - Judge --- карта аргументов; -
CEO --- решение.

Каждая позиция содержит conclusion, evidence, assumptions, risks,
confidence, falsification condition.

## 13. Model Router

Запрос модели описывает задачу, а не конкретного provider:

``` json
{
  "task_class": "web_research",
  "quality": "medium",
  "cost_priority": "high",
  "diversity": 3,
  "max_cost_rub": 30
}
```

Router хранит фактическую статистику моделей: cost, latency, evaluator
score, tool reliability, failure rate.

Паттерн:
`cheap ensemble → compare → confidence → premium escalation only if needed`.

## 14. Tool Gateway

Абсолютное правило: external side effect проходит gateway.

``` text
Tool request
→ schema validation
→ agent status
→ authority
→ OPA
→ risk
→ budget reservation
→ approval check
→ secret injection
→ execute
→ verify
→ ledger
→ audit
→ normalized result
```

Risk classes: - READ_ONLY - LOW_RISK_WRITE - EXTERNAL_COMMUNICATION -
FINANCIAL - CONTRACTUAL - INFRASTRUCTURE - DESTRUCTIVE - PROTECTED

Финансовые и иные повторяемые side effects требуют idempotency key.

## 15. Финансы и экономическая изоляция портфелей

Агентам не выдаются отдельные реальные кошельки. Используются company accounts, virtual initiative/project budgets, agent spending authority и payment gateway.

Перед платным действием: `estimate → reserve → execute → reconcile → release`.

### 15.0. Development cost — всегда

Независимо от `initiative_type` каждый Task/TaskRun в coding kernel обязан атрибутировать:
- LLM / model cost;
- worker / sandbox / preview infra cost;
- tool call cost (где применимо).

Это нужно Owner для управления даже при директивных заказах и обязательно для маржи `CLIENT_DELIVERY` и AI Cost Ratio автономных юнитов.

**Изоляция P&L ≠ слепота по costs:** расходы видны везде; kill/scale-сигналы коммерческого портфеля не строятся из Owner-directed P&L.

### 15.1. Commercial Portfolio (режим 1 и коммерческие стадии)

Для `AUTONOMOUS_COMMERCIAL` и коммерческой стадии `OWNER_SPONSORED_COMMERCIAL` считать:
revenue, margin, AI cost, AI Cost Ratio, CAC, conversion, pipeline, refunds, payback, capital efficiency, **development cost per delivery**.

Норматив AI Cost Ratio <=25% применяется к рабочим коммерческим бизнес-единицам, а не к Owner-directed разработке как к kill-критерию портфеля.

### 15.2. Owner Portfolio (режим 2)

`OWNER_DIRECTED` учитывается отдельно:
- allocated budget;
- actual spend;
- AI/model cost;
- infrastructure/tool cost;
- **development cost per task** (обязательно для отчётности Owner);
- completion;
- quality;
- deadline;
- forecast to complete;
- budget variance.

Его расходы **не входят** в denominator/numerator коммерческого AI Cost Ratio и не должны приводить CFO/CEO к выводу, что автономный коммерческий портфель стал хуже.

CFO в OWNER_DIRECTED не решает «стоит ли Owner этого хотеть». Его функция: «как выполнить утверждённую цель дешевле/быстрее/надёжнее без неприемлемого ухудшения результата».

### 15.3. Client Delivery Portfolio (режим 3)

Для `CLIENT_DELIVERY` считать:
- contract / order value;
- development cost;
- delivery margin;
- SLA / acceptance;
- rework cost;
- support cost (если есть).

AI Cost Ratio и margin считаются **по заказу / линии клиентов**, не смешиваясь с Owner-directed и не подменяя economics автономного юнита без явной связи `client_source` / `parent_initiative_id`.

### 15.4. Internal Capability Portfolio

`INTERNAL_CAPABILITY` ведётся как отдельный cost/investment center. Метрики: capability ROI, avoided cost, reuse count, quality gain, time saved, risk reduction, **development cost**.

### 15.5. Shared-agent attribution

Если один агент работает в нескольких инициативах, каждый model/tool/runtime cost атрибутируется конкретным Initiative + Task. Общая стоимость агента видна, но Owner Project не субсидирует коммерческий проект на бумаге и наоборот.

### 15.6. Shared capabilities

Tools/Knowledge/Skills, созданные в одном портфеле, после QA/Security могут стать Company Capability и использоваться другими инициативами. Стоимость первоначального создания остаётся атрибутированной исходной Initiative; дальнейшее использование учитывается отдельно по фактическим marginal costs.

Вся прибыль коммерческого портфеля пока принадлежит Owner. CEO/CFO только предлагают reinvestment.

## 15A. Пример PipelineProfile OWNER_DIRECTED

```yaml
pipeline: OWNER_DIRECTED
objective:
  source: OWNER
  immutable_without_owner: true
research:
  solution_depth: LIGHT
market_validation:
  enabled: false
external_sales:
  enabled: false
architecture:
  enabled: true
implementation:
  enabled: true
qa:
  enabled: true
security_review:
  mode: CONDITIONAL
deployment:
  enabled: true
maintenance:
  enabled: true
budget:
  amount_rub: 15000
  hard_limit: true
```

Для конкретной инициативы Owner/CEO может включить ограниченное внешнее тестирование, углубить solution research или отключить ненужный stage, не создавая новый тип workflow.

## 15B. Пример PipelineProfile CLIENT_DELIVERY

```yaml
pipeline: CLIENT_DELIVERY
client_source: owner_provided   # или trusted_referral | inbound | autonomous_pipeline
objective:
  source: CLIENT_CONTRACT
  immutable_without_owner_or_contract_change: true
market_validation:
  enabled: false
external_sales:
  enabled: false
opportunity_search:
  enabled: false
architecture:
  enabled: true
implementation:
  enabled: true
  coding_kernel: shared
qa:
  enabled: true
preview:
  enabled: true
  ttl_hours: 24
delivery:
  enabled: true
acceptance:
  enabled: true
support:
  enabled: true
budget:
  hard_limit: true
  track_development_cost: true
  track_delivery_margin: true
```

## 16. Sales

Целевые каналы: Telegram, VK, Avito, websites, marketplaces/freelance
exchanges, social networks, inbound.

Outbound стартует с малого лимита и увеличивается по результатам.

Агенты могут: - назначать цену; - проводить A/B price tests; -
торговаться; - давать скидку в authority; - отказывать клиенту по
критериям; - делать refund до лимита; - заключать стандартную сделку по
утверждённому шаблону.

Изменение защищённых юридических условий вызывает escalation.

Клиентская эскалация: `Sales → Senior/Commercial → CEO`, но не Owner.

## 17. Memory

Разделить: 1. Event Log 2. Working Memory 3. Knowledge 4. Experience 5.
Customer Memory

Нет global shared memory по умолчанию.

Knowledge обязательно содержит provenance, confidence, дату и
expiry/supersession.

Система должна уметь забывать/устаревать знания.

## 18. Self-improvement

Запрещено: `agent → rewrite itself → production`.

Правильно:
`observation → RFC → candidate → sandbox → dataset/eval → independent review → approval → canary → rollout/rollback`.

Agent может предложить изменение самого себя, но не одобрить его.

Protected core требует Owner + external deployment.

## 19. Internal competition

CEO может финансировать две независимые команды на одну гипотезу.
Победитель определяется по реальным метрикам: revenue, leads, time,
cost, quality, scalability, risk.

## 20. Resource negotiation

Внутренние споры за деньги являются формализованным механизмом: Sales
requests → CFO counters → Research validates minimum sample → stop-loss
→ CEO Decision.

Результат хранится как Decision, не просто transcript.

## 21. Owner reporting

### Daily

Revenue, spend, AI ratio, sales, pipeline, clients, important +
secondary events, experiments, agent changes, approvals.

### Weekly

P&L, funnels, project ranking, agent performance, experiments,
knowledge, failures, investment proposals.

### Monthly

Portfolio/board review, capital proposals, strategic opportunities,
structural changes, system improvements.

Drill-down:
`Company metric → Project → Transaction/Decision → Task → Agent → trace → model/tool call`.

## 22. Approval matrix v1

  Action                          Autonomous     Approval
  ------------------------------- -------------- ----------------------------
  Research inside task budget     yes            \-
  Create temporary subagent       yes            manager/policy
  Replace weak subordinate        yes            manager/policy
  Outbound inside limit           yes            \-
  Pricing test                    yes            \-
  Discount inside limit           yes            \-
  Refund inside limit             yes            \-
  Spend inside limit              yes            \-
  Spend above limit               no             manager/CFO
  Launch new commercial project   no bootstrap   Owner
  Close project                   no             Owner
  Reallocate capital              no             Owner
  Material org restructuring      no             Owner
  Constitution change             no             Owner
  Protected deploy                no             Owner + external mechanism
  Standard contract               yes            \-

Матрица --- policy/config, не hardcoded business logic.

## 23. Secrets and sandbox

Credentials не входят в prompts/traces. Gateway injects secrets
just-in-time. Least privilege, rotation, revoke.

Untrusted code: - isolated filesystem; - CPU/RAM/time limits; -
controlled network; - no production secrets; - no Docker socket; -
artifact export only; - command log.

Coding agent не получает production SSH.

## 24. Development workflow

`Task → Architect → Developer/OpenHands → branch → tests → QA → Security if needed → PR → CI → staging → canary → production`.

Protected modules после PR требуют Owner approval и внешнего deployment.

## 25. Runtime contracts

``` python
class AgentRuntime:
    async def run(self, request): ...
    async def resume(self, run_id, input): ...
    async def cancel(self, run_id): ...
    async def inspect(self, run_id): ...
```

``` python
class ToolGateway:
    async def execute(self, request): ...
```

``` python
class ModelRouter:
    async def complete(self, request): ...
    async def ensemble(self, request): ...
```

``` python
class PolicyService:
    async def decide(self, input): ...
```

## 26. Events

Domain events: AgentCreated, AgentActivated, AgentVersionProposed,
ProjectCreated, ProjectStageChanged, TaskCompleted, DecisionMade,
ApprovalRequested/Granted, BudgetReserved, ToolExecuted,
PaymentReceived, RefundIssued, KnowledgeVerified, ExperimentCompleted,
PolicyDeniedAction.

Bootstrap: PostgreSQL outbox + worker. Kafka не нужен.

## 27. Observability

Три слоя: - Company OS business observability; - Langfuse AI
observability; - infrastructure observability.

Langfuse не заменяет business audit.

## 28. Evals

Offline: historical + regression + adversarial cases, cost,
deterministic checks, LLM judge при необходимости.

Online: business KPI, errors, escalations, customer outcome, cost.

Promotion новой AgentVersion --- только по заранее заданной promotion
policy.

## 29. End-to-end Bootstrap workflow — AUTONOMOUS_COMMERCIAL

1.  Owner пишет CEO идею.
2.  CEO triage.
3.  Research budget.
4.  Три независимых model routes.
5.  Synthesis.
6.  Advocate/Critic/CFO/CTO/Commercial.
7.  CEO Decision.
8.  Owner получает Approval card.
9.  Owner APPROVE.
10. Project создаётся.
11. CTO формирует development task.
12. OpenHands/coding capability пишет в sandbox/branch.
13. QA.
14. Landing/offer.
15. Limited outbound.
16. First customer.
17. Payment confirmation через gateway.
18. Delivery.
19. Review economics.
20. CEO предлагает scale/pivot/close.

## 30. UI v1

Страницы: - Dashboard - Projects - Agents - Approvals - Decisions -
Knowledge - Finance - Audit - CEO Chat

Telegram: alerts, approvals, daily brief, быстрые Owner commands.
Telegram не source of truth.

## 31. Threat model

Учитывать: prompt injection, malicious customer content, poisoned
MCP/tool, exfiltration, credential leakage, privilege escalation, budget
abuse, recursive agent explosion, runaway loops, model-spend explosion,
fake payment state, destructive calls, compromised generated code,
hallucinated legal facts, poisoned knowledge.

Ограничения: - max_children; - max_agent_depth; - child_budget; -
workflow max steps; - max cost; - deadline; - cancellation; - loop
detection.

## 32. Emergency controls

Вне LLM: - PAUSE COMPANY - DISABLE EXTERNAL WRITES - DISABLE PAYMENTS -
DISABLE OUTBOUND - SUSPEND AGENT - PAUSE PROJECT - REVOKE TOOL - REVOKE
SECRET - MODEL BUDGET = 0

## 33. Repository layout

``` text
company-os/
├── README.md
├── AGENTS.md
├── pyproject.toml
├── docker-compose.yml
├── docs/
│   ├── architecture/
│   ├── constitution/
│   ├── adr/
│   ├── workflows/
│   ├── security/
│   └── operations/
├── src/company_os/
│   ├── core/
│   ├── economics/
│   ├── governance/
│   ├── runtimes/
│   ├── models/
│   ├── tools/
│   ├── workflows/
│   ├── evals/
│   ├── integrations/
│   ├── reporting/
│   ├── api/
│   └── workers/
├── policies/
├── prompts/
├── tests/
└── infra/
```

## 34. ADR to create first

1.  Modular Monolith.
2.  PostgreSQL Source of Truth.
3.  LangGraph Runtime, not Domain.
4.  LiteLLM Gateway.
5.  OPA Governance.
6.  Mandatory Tool Gateway.
7.  Agent vs AgentVersion.
8.  Append-only Audit.
9.  Protected Core Deployment.
10. MCP Tool Protocol.
11. OpenHands Coding Capability.
12. Langfuse AI Observability.
13. No Temporal in Bootstrap.
14. Virtual Budgets + Central Payment Execution.
15. Initiative as top-level work entity.
16. Four Initiative Types and Portfolio Isolation.
17. Composable Pipeline Profiles and Shared Stage Library.
18. Separate Market Research from Solution Research.

## 35. Implementation phases

### Phase 0 --- Kernel

Repo, DB, FastAPI, auth, events, audit, OPA, minimal UI.

### Phase 1 --- Runtime

Agent/Version, LangGraph adapter, LiteLLM, tracing, cost attribution.

### Phase 2 --- Research Company

CEO, Research, Critic, CFO, CTO, Commercial, debate, decisions,
approvals.

### Phase 3 --- Development

OpenHands, sandbox, Git, PR, QA, staging.

### Phase 4 --- Tools

MCP gateway, browser, Telegram, web publishing.

### Phase 5 --- Commercial

Lead store, outbound, conversations, pricing, payments, delivery.

### Phase 6 --- Improvement

AgentVersion eval, canary, replacement, tool creation.

### Phase 7 --- Scaling

FinOps, additional channels, Temporal only if justified, gradual L3
expansion.

## 36. Bootstrap Definition of Done

Bootstrap готов, когда: 1. Owner может отправить идею CEO. 2. CEO
запускает research. 3. Используются три разных model routes. 4. Есть
synthesis. 5. Есть Critic/CFO/CTO/Commercial positions. 6. CEO создаёт
Decision. 7. Создаётся Owner Approval. 8. Approval принимается
web/Telegram. 9. Workflow корректно resume после паузы. 10. Создаётся
Project + Budget. 11. CTO создаёт development task. 12. Coding
capability создаёт branch/code. 13. QA проверяет. 14. Costs
атрибутируются. 15. Audit полный. 16. OPA блокирует запрещённый tool
call. 17. Agent не может поднять себе limit. 18. Owner получает daily
brief. 19. Dashboard даёт drill-down до trace. 20. Emergency stop
работает.

## 36A. OWNER_DIRECTED Definition of Done

Owner-directed pipeline считается реализованным, когда:
1. Owner создаёт мета-задачу и budget.
2. Система не запускает commercial opportunity scoring без явного требования.
3. Requirements Agent уточняет требования только там, где это действительно необходимо.
4. Solution Research проверяет готовые решения и способы реализации.
5. CTO/Architect выбирает способ достижения цели.
6. Developer/capabilities реализуют решение.
7. QA проверяет acceptance criteria.
8. Deployment выполняется в разрешённой среде.
9. Owner получает результат/acceptance report.
10. Все расходы остаются в Owner Portfolio и не искажают Commercial Portfolio metrics.
11. Созданные reusable tools/knowledge могут быть promoted в Company Capabilities.

## 37. Commercial v1 Definition of Done

Система без операционного участия Owner: - создаёт простой IT-продукт; -
публикует landing; - формирует offer; - ищет leads; - делает
ограниченный outbound; - отвечает; - ведёт переговоры; - заключает
standard deal; - принимает оплату; - исполняет; - передаёт результат; -
поддерживает; - делает refund до лимита; - считает экономику; -
предлагает scale/pivot/close.

## 38. Что НЕ делать в Bootstrap

-   Kubernetes;
-   Kafka;
-   микросервисы без причины;
-   собственная vector DB;
-   собственный browser engine;
-   собственный coding agent;
-   собственный LLM proxy;
-   полноценная CRM;
-   Temporal до use case;
-   десятки постоянных агентов;
-   voice sales;
-   L4;
-   autonomous protected-core deploy;
-   production SSH агентам.

## 39. Правила Codex

Корневой `AGENTS.md` должен запрещать: - менять Constitution без Owner
task; - external API мимо Tool Gateway; - secrets в коде; - production
credentials runtime; - side effects без idempotency; - финансовые
float; - изменения schema без migration; - архитектурные изменения без
ADR; - PII/secrets в traces; - инфраструктуру «на будущее» без use case.

Требовать: - tests; - policy tests; - structured logs +
correlation_id; - UTC timestamps; - protected CODEOWNERS/approval; -
dependency justification.

## 40. Первый запрос Codex

После помещения этого файла в репозиторий:

> Прочитай спецификацию полностью. Не начинай реализацию сразу. Сначала
> создай `docs/implementation-plan.md`, первые ADR, ER-модель, Bootstrap
> threat model и список спорных мест, которые требуют решения до
> соответствующего кода. Соблюдай modular monolith. Не добавляй
> Kubernetes, Kafka или Temporal. Не создавай аналоги LiteLLM, OPA,
> Langfuse, OpenHands или LangGraph. Не позволяй runtime обходить Tool
> Gateway/Governance Kernel. После плана остановись и запроси
> подтверждение перед первой implementation phase.

## 41. Проверенные первичные источники (актуальность: 05.09.2026)

LangGraph: https://docs.langchain.com/oss/python/langgraph/overview
https://docs.langchain.com/oss/python/langgraph/interrupts
https://docs.langchain.com/oss/python/langgraph/persistence

LiteLLM: https://docs.litellm.ai/

OPA: https://www.openpolicyagent.org/docs

Langfuse: https://langfuse.com/self-hosting
https://langfuse.com/docs/evaluation/overview

OpenAI Agents SDK: https://openai.github.io/openai-agents-python/

MCP 2026-07-28: https://blog.modelcontextprotocol.io/posts/2026-07-28/
https://registry.modelcontextprotocol.io/docs

Microsoft Agent Framework:
https://learn.microsoft.com/en-us/agent-framework/migration-guide/from-autogen/

Temporal: https://docs.temporal.io/

OpenHands: https://github.com/OpenHands/OpenHands
https://github.com/OpenHands/docs

## 42. Финальный архитектурный тест

Для любой новой capability до production должны существовать технические
ответы:

1.  Кто имеет право её инициировать?
2.  Кто имеет право выполнить?
3.  Сколько это может стоить?
4.  Как действие проверяется и записывается?
5.  Как его остановить или откатить?

Если хотя бы одного ответа нет --- capability не готова к автономному
production.

## 43. Целевая картина

Нормальный режим Owner:

``` text
CEO:
Вчера выручка 184 000 ₽.
AI cost 11.8%.
Project A +12%.
Project B достиг stop-loss.
Два новых клиента.
Refund 1 700 ₽ выполнен автоматически.
Sales v8 заменил v7 после canary.
Создан внутренний tool с ожидаемой экономией 9 ч/мес.
Исследовано 17 возможностей, две прошли фильтр.

Нужно три решения:
1. +40 000 ₽ Project A;
2. закрыть Project B;
3. изменить структуру Growth.

Остальная операционная деятельность выполнена системой.
```

Это и есть конечная модель Company OS.


## 44. Дополнение v0.2 — принцип разделённых экономик и общего ядра

Company OS обязана поддерживать параллельную работу:

1. автономных коммерческих бизнесов;
2. личных/директивных задач Owner и доверенных;
3. коммерческой поставки внешним клиентам (свои и найденные);
4. смешанных связок через `parent_initiative_id` / стадии.

Эти контуры могут конкурировать за вычислительные/инфраструктурные ресурсы только через явно выделенные budgets.

**Запрещено:** использовать экономический результат OWNER_DIRECTED как сигнал для закрытия/масштабирования AUTONOMOUS_COMMERCIAL и наоборот; смешивать P&L без правил атрибуции.

**Обязательно:** считать development cost во всех контурах; переиспользовать одно coding kernel и общие capabilities (agents, tools, knowledge, evals, infra).

Пересечение допускается на уровне reusable capabilities, stages, agents и knowledge; не на уровне смешанного P&L или общей оценки перспективности инициатив.
