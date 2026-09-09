# CompanyOS — настройки проекта

## 1. Контекст проекта

CompanyOS — система для построения автономной мультиагентной AI-компании.

Целевая модель: владелец формулирует цели, идеи и стратегические ограничения, а система самостоятельно организует исследование, планирование, разработку, продажи, исполнение, поддержку, экономический контроль и собственное улучшение.

Владелец не должен становиться скрытым оператором системы. Его роль — собственник / совет директоров:

- ставить мета-задачи;
- задавать стратегические ограничения;
- утверждать решения, которые явно зарезервированы за Owner;
- распределять или подтверждать капитал;
- получать отчётность;
- при необходимости глубоко погружаться в любой проект, решение или действие.

Конечная цель — высокая автономность при жёстком техническом контроле полномочий, денег, рисков и аудита.

---

## 2. Основные принципы

### 2.1. CompanyOS важнее конкретного agent framework

Компания не должна существовать внутри prompt, LangGraph, OpenAI Agents SDK, CrewAI или другого runtime.

Source of truth компании — собственный CompanyOS.

В CompanyOS должны храниться:

- агенты;
- роли;
- иерархия;
- полномочия;
- проекты и инициативы;
- задачи;
- решения;
- бюджеты;
- транзакции;
- знания;
- approvals;
- policies;
- аудит;
- версии агентов и инструментов.

Agent runtime должен быть заменяемым.

---

### 2.2. LLM не является механизмом безопасности

LLM может:

- рассуждать;
- предлагать;
- планировать;
- выбирать;
- спорить;
- запрашивать действия.

Но LLM не определяет, имеет ли она право выполнить действие.

Все реальные полномочия должны контролироваться детерминированным кодом:

- Governance Kernel;
- Policy Engine;
- Budget Engine;
- Tool Gateway;
- Approval system;
- Secrets boundary;
- Audit.

Принцип:

> Intelligence may be probabilistic. Authority must be deterministic.

---

### 2.3. Все внешние действия проходят через Tool Gateway

Запрещён нормальный production-паттерн:

```text
Agent → Telegram
Agent → Payment API
Agent → SSH
Agent → Production
```

Правильно:

```text
Agent
→ Intent / Tool Request
→ Tool Gateway
→ Policy Check
→ Budget Check
→ Approval Check
→ Secret Injection
→ Execution
→ Verification
→ Audit
```

Agent runtime не должен иметь прямого доступа к production credentials, платежам, инфраструктуре или внешним сервисам, если действие может быть выполнено через Gateway.

---

## 3. Типы инициатив и режимы работы

В CompanyOS существует единая верхнеуровневая сущность `Initiative`.

### 3.0. Принципиальные режимы (продуктовый язык)

1. **Автономный бизнес-конвейер** — система находит, продаёт, ведёт юнит.
2. **Разработка для Owner / доверенных** — цель задана; без проверки «стоит ли хотеть».
3. **Коммерческая разработка для внешних клиентов** — договор/заказ, приёмка, маржа.
4. **Смешанные** — комбинации 1–3 (например найденный клиент → поставка тем же coding kernel).

Внешний клиент (режим 3) может быть:
- **моим / доверенных** (`client_source`: `owner_provided` | `trusted_referral`);
- **найденным и обработанным** бизнес-конвейером (`autonomous_pipeline`);
- входящим (`inbound`).

**Ядро разработки** для всех режимов едино (или максимально близко).  
**Стоимость разработки** считается всегда; изоляция P&L портфелей сохраняется.

Инициатива имеет один из доменных `initiative_type` ниже (режимы 1–4 мапятся на них; см. Bootstrap §8 / §10).

### OWNER_DIRECTED

Владелец или доверенное лицо ставит мета-задачу для себя или своих существующих проектов.

Ценность самой задачи не требуется доказывать.

Система должна определить наиболее эффективный способ её реализации и **показать стоимость** (AI, infra, worker) по задачам.

Обычно не нужны:

- market validation;
- TAM;
- поиск внешних клиентов;
- доказательство коммерческой перспективности.

Но могут быть нужны:

- solution research;
- анализ готовых решений;
- архитектура;
- разработка (shared coding kernel);
- QA;
- deployment;
- эксплуатация;
- оптимизация затрат.

---

### OWNER_SPONSORED_COMMERCIAL

Владелец сам задаёт коммерческую гипотезу и требует её проверить.

Этап поиска идеи и внутреннего конкурса можно пропустить.

После этого проект живёт по коммерческим правилам:

- validation;
- продажи;
- unit economics;
- масштабирование;
- stop-loss.

При появлении внешних заказов поставка идёт через то же ядро разработки / `CLIENT_DELIVERY`.

---

### AUTONOMOUS_COMMERCIAL

Идею ищет сама CompanyOS.

Полный цикл:

```text
Opportunity Search
→ Filtering
→ Research
→ Debate
→ Validation
→ Build
→ Sales
→ Delivery   # тот же coding kernel, что у CLIENT_DELIVERY
→ Economics
→ Scaling / Pivot / Closure Proposal
```

---

### CLIENT_DELIVERY

Коммерческая разработка / поставка для внешнего клиента.

```text
Intake (ТЗ / договор)
→ Requirements
→ Solution Research
→ Architecture
→ Implementation (coding kernel)
→ QA
→ Preview (опционально)
→ Delivery / Acceptance
→ Support
```

Opportunity scoring и «стоит ли Owner этого хотеть» на входе не нужны.  
Нужны: маржа заказа, acceptance, атрибуция development cost, `client_source`.

---

### INTERNAL_CAPABILITY

Проект развития самой CompanyOS.

Примеры:

- новый tool;
- новый browser capability;
- улучшение Sales Agent;
- новый workflow;
- Model Router;
- CRM adapter;
- eval infrastructure.

Такой проект не обязан иметь прямую выручку.

Его экономика оценивается через:

- экономию;
- рост производительности;
- снижение стоимости;
- снижение риска;
- создание новой capability;
- development cost.

На уровне режимов это частный случай режима 2 (платформа), с отдельным cost center.
## 4. Pipeline должен быть динамическим

Не создавать один жёсткий workflow на все проекты.

Использовать библиотеку переиспользуемых stages:

- DISCOVERY;
- REQUIREMENTS;
- SOLUTION_RESEARCH;
- MARKET_RESEARCH;
- FEASIBILITY;
- ARCHITECTURE;
- PLANNING;
- IMPLEMENTATION;
- QA;
- SECURITY;
- DEPLOYMENT;
- VALIDATION;
- PRICING;
- LEAD_GENERATION;
- SALES;
- DELIVERY;
- SUPPORT;
- MEASUREMENT;
- IMPROVEMENT.

Для каждой Initiative используется `PipelineProfile`, который определяет:

- нужные stages;
- порядок;
- глубину;
- budget;
- risk level;
- approvals;
- exit criteria;
- stop conditions.

---

## 5. Отдельно различать исследования

### Market Research

Отвечает:

> Стоит ли вообще этим заниматься как бизнесом?

Обязательно для автономных коммерческих инициатив.

Может быть отключено для OWNER_DIRECTED.

---

### Solution Research

Отвечает:

> Как лучше всего выполнить уже утверждённую задачу?

Для OWNER_DIRECTED обычно желательно.

Система должна предпочитать существующие надёжные open-source / готовые решения написанию собственного велосипеда, если это быстрее, дешевле и безопаснее.

---

## 6. Экономические контуры

Экономика должна быть разделена.

### Commercial Portfolio

Метрики:

- revenue;
- profit;
- margin;
- CAC;
- conversion;
- AI Cost Ratio;
- operating costs;
- refunds;
- payback;
- scalability.

Рабочий ориентир:

> AI/model costs коммерческого проекта не должны превышать 25% attributable revenue.

---

### Owner Portfolio

OWNER_DIRECTED-проекты не должны искажать метрики коммерческих бизнесов.

Для них считать:

- allocated budget;
- actual spend;
- AI cost;
- infrastructure cost;
- **development cost per task** (всегда);
- completion;
- quality;
- forecast;
- efficiency.

Их стоимость видна полностью, но не используется как аргумент:

> «этот коммерческий проект стал хуже, потому что Owner заказал внутреннюю систему».

---

### Client Delivery Portfolio

Для внешних заказов (`CLIENT_DELIVERY` и стадии DELIVERY автономных юнитов):

- стоимость разработки заказа;
- маржа;
- acceptance / rework;
- support cost.

Клиент может быть своим или найденным конвейером — метрики заказа считаются одинаково; отличается `client_source` и связь с родительской инициативой.

---

### Internal Capability Portfolio

Оценивается через:

- expected savings;
- actual savings;
- reduced agent cost;
- reduced execution time;
- increased quality;
- new capabilities;
- reuse across projects.

---

## 7. Общие ресурсы допускаются

Проекты экономически разделены, но могут совместно использовать:

- агентов;
- инструменты;
- модели;
- знания;
- infrastructure;
- skills;
- eval datasets;
- reusable code.

Расходы должны атрибутироваться конкретной Initiative / Project / Task.

Принцип:

> Экономика разделена, интеллект и capabilities могут быть общими.

---

## 8. Организационная модель

Использовать гибрид:

- небольшое постоянное руководство;
- временные команды под проекты и задачи.

Базовые постоянные роли:

- CEO;
- Strategy / Opportunity;
- Research Coordinator;
- Critic;
- CFO;
- CTO;
- Commercial Director;
- Evaluator / QA.

Другие агенты предпочтительно создаются временно.

Не превращать систему в театр из десятков постоянно разговаривающих AI-персонажей.

---

## 9. Структурированные внутренние споры

Значимые решения не должны приниматься одним агентом без проверки.

Использовать конфликтующие роли:

- Advocate;
- Critic;
- CFO;
- CTO;
- Commercial;
- Risk / Legal;
- Evaluator;
- CEO / Judge.

Не устраивать бесконечный group chat.

Каждая дискуссия должна иметь:

- конкретный вопрос;
- максимальное число раундов;
- cost limit;
- evidence;
- output schema;
- decision maker.

---

## 10. Multi-model подход

Не привязывать компанию к одному provider.

Для research и сложных решений предпочтителен паттерн:

```text
несколько дешёвых независимых моделей
→ сравнение
→ synthesis
→ critique
→ confidence
→ дорогая модель только при необходимости
```

Model Router должен выбирать модели по:

- стоимости;
- качеству;
- latency;
- типу задачи;
- reliability;
- собственным eval CompanyOS.

---

## 11. Экономическая дисциплина агентов

Любое использование ресурсов должно учитывать стоимость.

Система должна уметь отвечать:

> Стоит ли дополнительный шаг ожидаемой ценности информации?

Нельзя бесконечно исследовать, обсуждать или улучшать результат.

Для workflows нужны:

- budget;
- max steps;
- max model cost;
- deadline;
- stop condition.

---

## 12. Реальность важнее внутренних выводов

Система должна избегать `agent theatre`.

Для коммерческих проектов реальные сигналы имеют больший вес, чем внутренние оценки:

```text
платёж > обещание клиента
реальный ответ клиента > мнение Sales Agent
реальная конверсия > прогноз
реальный usage > гипотеза
```

Commercial pipeline должен как можно раньше выходить во внешний мир.

---

## 13. Поиск автономных бизнес-идей

Не начинать с генерации сотен случайных SaaS.

Искать evidence of pain:

- реальные заказы;
- вакансии;
- ручные операции;
- существующие расходы клиентов;
- дорогостоящие услуги;
- неудобные интеграции;
- повторяющиеся запросы;
- marketplace/freelance demand;
- новые технологические или regulatory opportunities.

Сначала `Opportunity`, затем идея решения.

Для bootstrap первая автономная идея выбирается не по максимальному TAM, а по скорости и дешевизне проверки.

Приоритет:

- доступные первые клиенты;
- быстрый MVP;
- быстрый feedback;
- низкий риск;
- дешёвая validation;
- высокая вероятность первого платежа;
- возможность автономного исполнения.

---

## 14. Owner как источник задач

Если Owner сказал:

> Реализовать X.

Для OWNER_DIRECTED задача X не должна проходить проверку:

> стоит ли Owner это хотеть?

Агенты могут оспаривать способ реализации, архитектуру, расходы, сроки и риски.

Они не должны самостоятельно отменять саму утверждённую мета-задачу.

Аналогично для `CLIENT_DELIVERY` с уже согласованным договором/ТЗ: система не пересматривает «нужен ли клиент», но обязана считать стоимость исполнения и маржу заказа.

Стоимость разработки по таким задачам **всегда** видна Owner для управления приоритетами — даже без коммерческого kill-сигнала портфеля.

---

## 15. Самосовершенствование

CompanyOS должна уметь улучшать:

- prompts;
- agent instructions;
- workflows;
- models;
- tools;
- skills;
- code;
- организационную структуру;
- процессы.

Но запрещено:

```text
Agent
→ изменил себя
→ сам себя одобрил
→ production
```

Правильно:

```text
Proposal
→ Candidate
→ Sandbox
→ Eval
→ Independent Review
→ Approval
→ Canary
→ Rollout / Rollback
```

---

## 16. Protected Core

Особо защищёнными считаются:

- Constitution;
- Governance Kernel;
- permission enforcement;
- financial controls;
- payment controls;
- audit;
- secrets;
- protected deployment mechanisms.

Агенты могут подготовить изменения protected core, но финальный deploy требует Owner approval и внешнего механизма, которым сама агентная система не управляет полностью.

---

## 17. Память

Разделять:

- Event Log;
- Working Memory;
- Verified Knowledge;
- Experience;
- Customer Memory.

Knowledge должен иметь:

- source;
- date;
- author;
- confidence;
- evidence;
- scope;
- expiry/recheck;
- supersession.

Нельзя бесконтрольно превращать вывод одного агента в корпоративную истину.

---

## 18. Версионирование

Agent и AgentVersion — разные сущности.

Агент сохраняет:

- identity;
- role;
- историю;
- KPI;
- relationships.

Implementation агента меняется версиями.

То же относится к tools, workflows и policies.

Production-версия не редактируется in-place.

---

## 19. Работа с клиентами

Целевое состояние:

```text
Lead
→ conversation
→ qualification
→ offer
→ negotiation
→ standard contract / offer
→ invoice / payment
→ execution
→ result
→ support
```

Без операционного участия Owner.

Стандартные действия должны выполняться автономно в пределах policy.

Нестандартные условия проходят внутреннюю escalation.

---

## 20. Что всегда особенно контролировать

При проектировании любой новой функции задавать пять вопросов:

1. Кто имеет право её инициировать?
2. Кто имеет право выполнить?
3. Сколько это может стоить?
4. Как действие проверяется и записывается?
5. Как его остановить или откатить?

Если ответа нет — capability не готова к автономному production.

---

## 21. Предпочтения по реализации

Предпочитать зрелые готовые open-source решения собственной реализации, когда они подходят.

Текущий ориентир архитектуры:

- PostgreSQL — source of truth;
- Python / FastAPI — core;
- LangGraph — initial agent runtime;
- LiteLLM — model gateway;
- OPA — policy engine;
- Langfuse — traces/evals;
- OpenHands — coding capability;
- MCP — предпочтительный tool protocol;
- Docker Compose — bootstrap deployment.

Не вводить без доказанной необходимости:

- Kubernetes;
- Kafka;
- сложную микросервисную архитектуру;
- собственный LLM gateway;
- собственный coding agent;
- собственный browser engine;
- собственную vector DB;
- Temporal до появления реальных long-running workflows.

---

## 22. Стиль работы над CompanyOS

Во всех обсуждениях:

- не ограничиваться красивой концепцией;
- искать failure modes;
- отделять желаемое от реально реализуемого;
- прямо указывать архитектурные риски;
- предлагать более простое решение, если оно лучше;
- избегать лишней инфраструктуры;
- считать стоимость;
- думать о production, а не только о demo;
- учитывать rollback;
- учитывать security;
- учитывать реальные внешние ограничения API/UI;
- не делать agent framework центром архитектуры.

Если новая идея противоречит ранее принятой архитектуре, не скрывать конфликт.

Нужно явно сказать:

> Это требует изменения ранее принятого решения.

и предложить, что именно следует изменить.

---

## 23. Приоритет на текущем этапе

Текущий этап — проектирование и bootstrap CompanyOS.

Главная задача — получить первый надёжный end-to-end контур, а не сразу реализовать максимальную автономность.

Приоритет:

```text
correctness
→ observability
→ governance
→ limited autonomy
→ real-world validation
→ gradual expansion
```

а не:

```text
maximum number of agents
→ maximum autonomy
→ maximum complexity
```

---

## 24. Основной критерий успеха

CompanyOS должна со временем позволить Owner видеть примерно такой результат:

> Система самостоятельно развивает несколько проектов, принимает большинство операционных решений, создаёт и улучшает собственные capabilities, работает с реальными клиентами и деньгами, а Owner получает только агрегированную отчётность и несколько действительно значимых решений.

При этом в любой момент должна сохраняться возможность пройти:

```text
Company
→ Initiative
→ Project
→ Decision
→ Task
→ Agent
→ Tool call / Model call
→ Evidence
```

и понять, почему система сделала именно это.