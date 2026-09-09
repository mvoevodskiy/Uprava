# Company OS — техническая спецификация
## Версия 0.2 / Technical Bootstrap
### Основной инженерный документ для продолжения в Codex Desktop

---

## 0. Назначение и границы документа

Эта версия заменяет `Company_OS_SPEC_v0.1.md` именно как **техническое ТЗ**. Бизнес-логика, стратегия поиска направлений, продажи, экономика продуктов и организационная философия здесь сведены к минимуму. Они должны подключаться к платформе как конфигурация, policies и workflows, а не определять её архитектуру.

Цель документа — дать Codex достаточно конкретики, чтобы он мог:

- создать репозиторий;
- развернуть локальный DEV;
- подготовить и настроить 5 VPS;
- реализовать control plane;
- реализовать agent runtime;
- подключить несколько LLM;
- реализовать Tool Gateway и policy enforcement;
- реализовать worker sandbox;
- реализовать approvals;
- реализовать audit и observability;
- реализовать безопасный цикл self-modification;
- автоматически выкатывать staging и контролируемо production.

Ключевой принцип: **Company OS — это control plane. Агенты — заменяемые интеллектуальные исполнители.**

---

# 1. Архитектурные инварианты

Эти правила считаются hard constraints и не должны меняться без отдельного ADR и явного решения владельца.

1. PostgreSQL — источник истины.
2. LangGraph — runtime/orchestrator, но не authoritative business state.
3. Agent — персистентная сущность, а не процесс.
4. Agent и AgentVersion разделены.
5. Все внешние side effects проходят через Tool Gateway.
6. Все protected actions проходят deterministic policy enforcement.
7. OPA работает по принципу `default deny`.
8. Режимы работы 1–4 (автономный бизнес / Owner·доверенные / внешние клиенты / смешанные) используют **shared coding kernel**; статусы коммитит только Core (ADR-021).
9. Стоимость разработки атрибутируется **всегда**; P&L портфелей не смешиваются без явных правил.
10. LLM не определяет собственные permissions.
11. Worker считается недоверенной зоной.
12. Worker не имеет прямого доступа к production PostgreSQL.
13. Worker не получает production secrets, если действие может выполнить trusted adapter.
14. Production Core не исполняет произвольный generated code.
15. Agent-generated code изменяет систему только через Git/PR/test/staging/promotion.
16. Protected kernel не может self-promote.
17. Audit имеет append-only semantics.
18. Любой side effect должен иметь idempotency strategy.
19. Все долгие операции должны переживать рестарт процесса.
20. Все изменения версии должны иметь rollback path.
21. Все критические действия должны иметь correlation/causation chain.
22. Инфраструктура должна быть воспроизводимой из кода.

---

# 2. Логическая архитектура

```text
                         OWNER
                           │
                  Web UI / Telegram
                           │
                           ▼
                  ┌─────────────────┐
                  │  COMPANY CORE   │
                  │                 │
                  │ API             │
                  │ Domain          │
                  │ Scheduler       │
                  │ Approvals       │
                  │ Tool Gateway    │
                  │ Runtime Control │
                  └───────┬─────────┘
                          │
          ┌───────────────┼────────────────┐
          │               │                │
          ▼               ▼                ▼
     PostgreSQL          Redis             OPA
     source of truth     delivery          policy
          │
          ▼
     LangGraph Runtime
          │
          ▼
      LiteLLM Gateway
   ┌──────┼──────┬───────┐
   ▼      ▼      ▼       ▼
 OpenAI Claude Gemini  other

          │
          ▼
      Tool Gateway
        /      \
       /        \
trusted         worker jobs
adapters            │
                    ▼
             Worker Controller
                    │
             ephemeral sandbox
          ┌─────────┼──────────┐
          ▼         ▼          ▼
       OpenHands   Browser    Tests

Telemetry:
Core/Data/Workers/Staging
          ↓
OTel / Langfuse / Prometheus / Loki / Grafana
```

---

# 3. Физическая инфраструктура

Исходные доступные ресурсы физического сервера:

- примерно 36–45 свободных CPU cores;
- примерно 50–70 GB свободной RAM;
- примерно 500–800 GB свободного диска;
- GPU только базовая, не рассчитывать на GPU inference;
- backup storage находится вне этого физического сервера;
- отдельная VPS с работающим nginx reverse proxy уже существует.

Создать 5 новых VPS.

| VPS | Назначение | CPU | RAM | Disk |
|---|---|---:|---:|---:|
| `company-core` | production control plane | 6 | 8 GB | 50 GB |
| `company-data` | prod PostgreSQL/Redis/audit | 4 | 10 GB | 120 GB |
| `company-staging` | staging + integration | 6 | 8 GB | 50 GB |
| `company-workers` | sandbox/build/browser/coding | 14 | 16 GB | 160 GB |
| `company-observe` | Langfuse/Grafana/Loki/Prometheus | 4 | 6 GB | 50 GB |

Ресурсы считаются стартовыми и впоследствии корректируются по метрикам.

---

# 4. Existing Edge VPS

Существующую nginx VPS использовать как внешний EDGE.

Пример маршрутов:

```text
company.example.tld         → company-core
api.company.example.tld     → company-core
staging.company.example.tld → company-staging
observe.company.example.tld → company-observe
```

Company OS не получает unrestricted root на EDGE. Изменения nginx — через отдельный controlled deployment mechanism.

---

# 5. Trust zones

Минимальные зоны доверия:

```text
EDGE
TRUSTED CORE
DATA
STAGING
UNTRUSTED WORKERS
OBSERVABILITY
```

Ключевые правила:

- DATA не публикуется в Internet;
- WORKERS → DATA запрещено;
- STAGING не использует production secrets;
- OBSERVE получает telemetry, но не становится privileged execution plane;
- EDGE не является частью доверенного application kernel.

---

# 6. Сетевая матрица

## CORE → DATA

Разрешить:

- PostgreSQL;
- Redis.

## CORE → WORKERS

Разрешить:

- Worker Control API;
- artifact upload/download;
- health/heartbeat.

## WORKERS → CORE

Разрешить только:

- scoped job callbacks;
- artifact/result upload;
- heartbeat.

## WORKERS → DATA

Полный запрет.

## WORKERS → Internet

Доступ определяется `network_profile` конкретной job:

```text
none
package_registry
web_research
restricted_http
full_egress_monitored
```

---

# 7. Базовый software stack

Предпочтительный baseline:

```text
Python 3.12+
FastAPI
Pydantic v2
SQLAlchemy 2
Alembic
PostgreSQL
Redis
LangGraph
LiteLLM Proxy
Open Policy Agent
Langfuse
Prometheus
Grafana
Loki
OpenTelemetry
Docker / Docker Compose
Ansible
OpenHands adapter
Playwright
```

Не использовать Kubernetes на bootstrap.

---

# 8. Repository layout

```text
company-os/
├── apps/
│   ├── api/
│   ├── web/
│   ├── scheduler/
│   ├── worker_controller_client/
│   └── cli/
│
├── domain/
│   ├── agents/
│   ├── projects/
│   ├── tasks/
│   ├── runs/
│   ├── approvals/
│   ├── decisions/
│   ├── knowledge/
│   ├── tools/
│   ├── policies/
│   └── artifacts/
│
├── orchestration/
│   ├── runtime/
│   ├── langgraph/
│   └── workflows/
│
├── llm/
│   ├── gateway/
│   ├── routing/
│   ├── accounting/
│   └── evaluation/
│
├── governance/
│   ├── constitution/
│   ├── permissions/
│   ├── policy_client/
│   └── protected_actions/
│
├── tools/
│   ├── gateway/
│   ├── registry/
│   ├── mcp/
│   ├── executors/
│   └── schemas/
│
├── workers/
│   ├── controller/
│   ├── runner/
│   ├── sandbox/
│   └── profiles/
│
├── storage/
│   ├── db/
│   ├── migrations/
│   ├── repositories/
│   ├── outbox/
│   └── cache/
│
├── observability/
│   ├── tracing/
│   ├── metrics/
│   ├── logging/
│   └── audit/
│
├── integrations/
│   ├── telegram/
│   ├── git/
│   └── adapters/
│
├── infra/
│   ├── ansible/
│   ├── docker/
│   ├── firewall/
│   ├── monitoring/
│   ├── backup/
│   └── scripts/
│
├── policies/
│   └── rego/
│
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── e2e/
│   ├── security/
│   └── evals/
│
├── docs/
│   ├── adr/
│   ├── runbooks/
│   ├── diagrams/
│   ├── event-catalog.md
│   ├── data-model.md
│   ├── network-matrix.md
│   └── threat-model.md
│
├── compose.dev.yml
├── pyproject.toml
├── .env.example
├── Makefile
└── README.md
```

---

# 9. Modular monolith

На bootstrap Core должен быть modular monolith, а не набором микросервисов.

Причины:

- проще consistency;
- проще миграции;
- проще локальная разработка;
- проще tracing;
- меньше operational overhead.

Отдельными deployment units уже являются:

- PostgreSQL/Redis;
- OPA;
- LiteLLM;
- observability;
- Worker Controller;
- OpenHands/worker runtime.

Выделять domain-модули Core в микросервисы только после появления доказанной необходимости.

---

# 10. Идентификаторы и время

Для domain entities использовать UUIDv7 либо ULID.

Все timestamps:

```text
UTC
timezone-aware
```

UI конвертирует в пользовательский timezone.

Серверы должны иметь синхронизированное время.

---

# 11. Correlation chain

Каждый execution chain несёт:

```text
trace_id
correlation_id
causation_id
actor_id
project_id
 task_id
run_id
```

Пример:

```text
Owner command C1
  ↓
CEO run, correlation=C1
  ↓
Tool request, correlation=C1, causation=CEO run
  ↓
Worker job, correlation=C1, causation=Tool request
```

---

# 12. PostgreSQL как source of truth

Использовать одну physical production DB на MVP, логически разделённую schemas:

```text
core
governance
runtime
knowledge
audit
integration
```

Redis, LangGraph checkpoints и Langfuse не должны хранить единственную копию критического состояния.

---

# 13. Основные таблицы

Минимум:

```text
core.roles
core.agents
core.agent_versions
core.initiatives
core.pipeline_profiles
core.initiative_stages
core.projects
core.project_members
core.tasks
core.task_runs
core.decisions
core.proposals
core.approvals
core.artifacts
core.cost_attributions

governance.permissions
governance.authorities
governance.policies
governance.policy_versions
governance.action_requests

runtime.workflow_instances
runtime.workflow_checkpoints
runtime.jobs
runtime.job_leases
runtime.tool_executions
runtime.model_calls
runtime.outbox

knowledge.items
knowledge.sources
knowledge.relations

audit.events
integration.connections
integration.webhook_events
```

`core.initiatives` — верхнеуровневая работа: `initiative_type`, `pipeline_profile_id`, `client_source`, `parent_initiative_id`, budget fields. См. Bootstrap §8 / §10 и ADR-021.

`core.cost_attributions` — обязательная атрибуция development/model/infra cost на Initiative + Task (+ Project), для **всех** типов инициатив.

---

# 13A. Режимы работы и shared coding kernel

Продуктовые режимы: (1) автономный бизнес-конвейер; (2) разработка для Owner/доверенных; (3) коммерческая разработка внешним клиентам; (4) смешанные.

Доменные `initiative_type`: `OWNER_DIRECTED`, `OWNER_SPONSORED_COMMERCIAL`, `AUTONOMOUS_COMMERCIAL`, `CLIENT_DELIVERY`, `INTERNAL_CAPABILITY`.

Внешний клиент: `client_source` ∈ {`owner_provided`, `trusted_referral`, `inbound`, `autonomous_pipeline`}.

Coding kernel един для стадий IMPLEMENTATION/QA/PREVIEW/DELIVERY всех режимов; не является вторым SoT (статусы коммитятся в Core).

---

# 14. Agent / AgentVersion

`Agent` — логическая сущность.

`AgentVersion` — конкретная версия реализации.

Пример Agent:

```text
id
name
role_id
manager_agent_id
status
active_version_id
metadata
created_at
updated_at
```

Пример AgentVersion:

```text
id
agent_id
version
status
instruction_bundle
prompt_ref
model_policy
tool_policy
runtime_type
checksum
created_by
created_at
promoted_at
```

Constraint:

```text
unique(agent_id, version)
```

---

# 15. Task / TaskRun

`Task` — логическая работа.

`TaskRun` — конкретная попытка.

```text
Task
 ├── Run 1 FAILED
 └── Run 2 SUCCEEDED
```

Task state machine:

```text
CREATED
↓
READY
↓
LEASED
↓
RUNNING
├── WAITING_TOOL
├── WAITING_APPROVAL
├── WAITING_DEPENDENCY
└── RUNNING
↓
SUCCEEDED | FAILED | CANCELLED | TIMED_OUT
```

Все transitions валидируются сервером.

---

# 16. Workflow state

LangGraph хранит orchestration checkpoint, но итоговый task/run status подтверждается Core.

Нельзя считать `LangGraph completed` эквивалентом `Task SUCCEEDED` без domain commit.

---

# 17. Agent Runtime abstraction

Обязательный интерфейс:

```python
class AgentRuntime(Protocol):
    async def start_run(self, request: RunRequest) -> RunHandle: ...
    async def resume_run(self, run_id, input: ResumeInput) -> RunHandle: ...
    async def cancel_run(self, run_id) -> None: ...
    async def get_status(self, run_id) -> RunStatus: ...
    async def stream_events(self, run_id): ...
```

Первая реализация:

```text
LangGraphRuntime
```

Архитектура должна позволять позже добавить:

```text
OpenAIAgentsRuntime
MicrosoftAgentRuntime
CustomRuntime
```

без изменения domain model.

---

# 18. Runtime context

В каждый run передаётся только scoped context:

```yaml
agent:
  id:
  version:
  role:

task:
  id:
  objective:
  constraints:

project:
  id:
  relevant_context:

permissions:
  capabilities:

limits:
  max_model_calls:
  max_tool_calls:
  max_cost:
  max_wall_time:
  max_subagents:
  max_depth:

memory_refs: []
trace:
  correlation_id:
```

Запрещено автоматически помещать в prompt всю память компании.

---

# 19. Context Builder

Контекст собирается отдельным deterministic service:

```text
Task
↓
Context Policy
↓
Scope Filter
↓
Permission Filter
↓
Knowledge Retrieval
↓
Freshness Filter
↓
Redaction
↓
Token Budget
↓
Context Package
```

Агент не имеет права самостоятельно расширять видимость secrets/data.

---

# 20. Prompt composition

Итоговый instruction bundle формируется слоями:

```text
Constitution summary
+ Role instructions
+ AgentVersion instructions
+ Project/Task constraints
+ Tool contract
+ Runtime limits
```

Все layers versioned.

Для каждого run сохранять checksum итогового bundle.

---

# 21. LiteLLM и model gateway

Все LLM вызовы идут через LiteLLM Proxy или тонкий Company Model Gateway поверх него.

Агенты не получают provider API keys.

Использовать model aliases/capabilities:

```text
research-cheap
research-diverse
reasoning-premium
coding
fast-classifier
long-context
```

Agent просит capability, а не конкретное имя провайдера.

---

# 22. Model call accounting

Каждый вызов сохраняет:

```text
provider
model
alias
input_tokens
output_tokens
cached_tokens
latency_ms
cost
status
agent_id
agent_version_id
task_id
run_id
trace_id
```

---

# 23. Model routing

Routing учитывает:

- capability;
- cost ceiling;
- latency;
- provider health;
- context requirements;
- JSON/tool support;
- historical quality;
- diversity requirement.

Пример request:

```json
{
  "capability": "research-cheap",
  "max_cost": 0.08,
  "max_latency_ms": 30000,
  "required_features": ["json"],
  "fallback_allowed": true
}
```

---

# 24. Multi-model ensemble

Для неоднозначных задач:

```text
Model A ─┐
Model B ─┼→ Normalize → Synthesize → Critic → Result
Model C ─┘
```

Обязательные пределы:

- max concurrency;
- max model calls;
- max total cost;
- timeout;
- premium escalation threshold.

---

# 25. Confidence mechanics

Не использовать произвольное `confidence=0.9`, придуманное моделью, как единственный сигнал.

Derived confidence по возможности строить из:

- agreement разных моделей;
- количества/качества evidence;
- contradiction count;
- evaluator score;
- source freshness;
- historical calibration.

LLM self-confidence — только дополнительный feature.

---

# 26. Очереди и durable delivery

MVP-механика:

```text
PostgreSQL = durable state
Redis Streams = delivery
Transactional Outbox = bridge
```

Не использовать Kafka на bootstrap.

---

# 27. Transactional Outbox

При domain change:

```text
BEGIN
UPDATE/INSERT domain state
INSERT outbox event
COMMIT
```

Dispatcher публикует event в Redis Stream.

Это предотвращает потерю события между DB commit и publish.

---

# 28. Event envelope

```json
{
  "event_id": "uuid",
  "event_type": "task.ready",
  "version": 1,
  "occurred_at": "...",
  "correlation_id": "...",
  "causation_id": "...",
  "actor": {"type": "agent", "id": "..."},
  "payload": {}
}
```

Event schemas versioned.

---

# 29. Job / Worker model

`Job` — техническая execution unit.

Одна Task может породить несколько Jobs.

Worker получает lease:

```text
job_id
lease_id
expires_at
heartbeat_interval
```

Если heartbeat пропал:

```text
RUNNING → ORPHANED → retry/failed according to policy
```

---

# 30. Worker Controller

Core не управляет Docker socket напрямую.

На worker host работает отдельный service:

```text
worker-controller
```

API минимум:

```text
POST /jobs
GET /jobs/{id}
POST /jobs/{id}/cancel
POST /jobs/{id}/heartbeat
GET /health/ready
```

Worker Controller один владеет локальным container runtime.

---

# 31. Sandbox profile

Каждая job запускается с explicit profile.

Пример:

```yaml
cpu_limit: 2
memory_mb: 2048
disk_mb: 4096
pids_limit: 256
wall_time_sec: 1800
network_profile: web_research
privileged: false
host_network: false
host_pid: false
docker_socket: false
root_read_only: true
writable_mounts:
  - /workspace
```

---

# 32. Container hardening

По возможности:

- non-root UID;
- no privileged;
- drop Linux capabilities;
- seccomp;
- AppArmor;
- read-only rootfs;
- no host mounts;
- no host Docker socket;
- pids limit;
- CPU/memory quota;
- wall timeout;
- separate network namespace;
- ephemeral workspace.

---

# 33. Docker build isolation

Если coding job должна строить image, не отдавать ей `/var/run/docker.sock` host-а.

Порядок предпочтения:

1. remote/rootless BuildKit;
2. isolated builder service;
3. dedicated build job;
4. DinD только как временный компромисс в отдельной sandbox boundary.

---

# 34. Browser sandbox

Browser job — отдельный профиль:

- Playwright/Chromium;
- isolated download dir;
- download size limit;
- timeout;
- page/action limit;
- network logging;
- no prod secrets;
- no direct tool credentials.

Веб-контент считается untrusted input.

---

# 35. Prompt injection boundary

Текст страницы, письма, сообщения или файла не может изменять:

- system permissions;
- Tool Gateway policy;
- secret visibility;
- approval requirement;
- deployment authority.

Prompt-level instructions полезны, но security enforcement — только вне LLM.

---

# 36. Tool Gateway

Единая точка всех внешних side effects.

Pipeline:

```text
Request
↓
Schema validation
↓
Identity
↓
Capability
↓
Resource scope
↓
OPA
↓
Approval lookup
↓
Rate/budget limits
↓
Idempotency
↓
Audit pre-event
↓
Executor
↓
Result normalization
↓
Audit result
↓
Usage accounting
```

---

# 37. Tool Registry

Каждый tool описывается metadata:

```yaml
id: git.create_pull_request
version: 1
executor: github_adapter
risk_level: R2
input_schema: ...
output_schema: ...
required_capabilities:
  - git.write
retry_class: IDEMPOTENT_RETRY
default_timeout_sec: 20
network_profile: none
```

---

# 38. Risk classes

```text
R0 internal read
R1 external read
R2 low-risk external write
R3 cost-bearing write
R4 customer/financial impact
R5 infrastructure/security-sensitive
R6 protected kernel
```

Risk class влияет на:

- capabilities;
- approval;
- environment;
- logging;
- retry;
- secret access.

---

# 39. Tool execution state machine

```text
REQUESTED
↓
VALIDATING
↓
POLICY_CHECK
├── DENIED
├── APPROVAL_REQUIRED
└── AUTHORIZED
↓
EXECUTING
↓
SUCCEEDED | FAILED | UNKNOWN
```

`UNKNOWN` обязателен для внешних side effects, где соединение оборвалось и неизвестно, выполнилась операция или нет.

---

# 40. Retry classes

```text
SAFE_RETRY
IDEMPOTENT_RETRY
VERIFY_BEFORE_RETRY
NO_AUTO_RETRY
```

Нельзя иметь глобальное правило `retry 3` для всех tools.

---

# 41. Idempotency

Side-effect commands принимают `idempotency_key`.

Хранить:

```text
idempotency_key
request_hash
status
result
external_reference
```

Повтор с тем же key + тем же payload → вернуть предыдущий result.

Тот же key + другой payload → `409 Conflict`.

---

# 42. MCP

MCP использовать только как transport/adapter protocol.

```text
Agent → Tool Gateway → OPA → MCP Client → MCP Server
```

MCP server не получает право обходить Company OS policy.

---

# 43. OPA

OPA получает normalized input:

```json
{
  "actor": {
    "id": "...",
    "capabilities": ["git.write"]
  },
  "action": {
    "tool": "git.create_pull_request",
    "risk": "R2"
  },
  "resource": {
    "project_id": "..."
  },
  "environment": "staging"
}
```

Ответ:

```json
{
  "allow": true,
  "approval_required": false,
  "constraints": {}
}
```

OPA unavailable для protected action → fail closed.

---

# 44. Capabilities

Не строить authorization только на названиях ролей.

Использовать capabilities:

```text
task.create
task.delegate
agent.create
agent.promote
knowledge.read.project
knowledge.write.candidate
tool.external_read
tool.external_write
git.write
worker.execute
deployment.staging
deployment.production_request
policy.propose
```

Capabilities обязательно scope к resource там, где это возможно.

---

# 45. Approval Engine

Approval — отдельная DB entity, а не просто paused node LangGraph.

Поля:

```text
id
action_request_id
status
required_actor_type
required_actor_id
created_at
expires_at
resolution
version
```

States:

```text
PENDING
APPROVED
REJECTED
MODIFIED
EXPIRED
CANCELLED
```

---

# 46. Approval concurrency

Использовать optimistic locking/version check.

Нельзя допустить race:

```text
Telegram → approve
Web → reject
```

Один transition выигрывает, второй получает state conflict.

---

# 47. Telegram approvals

Telegram bot может:

- отправить краткий approval card;
- принять Approve/Reject;
- открыть подробности в Web UI.

Callback payload должен быть opaque/signed либо mapped server-side.

Никаких простых predictable IDs без защиты.

---

# 48. Audit

`audit.events` — append-only.

Application DB user не имеет UPDATE/DELETE на audit table.

Минимальные поля:

```text
id
timestamp
actor_type
actor_id
agent_version_id
action
resource_type
resource_id
correlation_id
causation_id
policy_decision
approval_id
request_hash
result_hash
status
cost
metadata
```

---

# 49. Audit integrity

Позже добавить hash chain:

```text
hash_i = hash(hash_(i-1) + canonical_event_i)
```

Критический audit экспортируется во внешнее backup storage.

---

# 50. Knowledge и memory

На MVP использовать PostgreSQL.

`pgvector` можно включить как extension, но не вводить отдельную vector DB до доказанной необходимости.

Scopes:

```text
agent
project
task
customer
company
private/system
```

---

# 51. Knowledge item

```text
id
type
content
summary
source_refs
confidence
valid_from
valid_until
scope
verification_status
created_by
created_at
embedding optional
```

---

# 52. Retrieval pipeline

```text
Query
↓
Scope filter
↓
Permission filter
↓
Freshness filter
↓
Keyword/vector retrieval
↓
Rerank
↓
Token budget
↓
Context package
```

Permission filter выполняется до semantic retrieval выдаваемого агенту результата.

---

# 53. Artifact storage

Крупные файлы не хранить в PostgreSQL.

Сразу сделать abstraction:

```python
put_artifact()
get_artifact()
delete_artifact()
presign_artifact()
```

На bootstrap backend может быть filesystem. Позже — S3/MinIO.

В DB хранить:

```text
artifact_id
storage_backend
storage_key
content_type
size
sha256
producer
task_id
run_id
created_at
retention_policy
```

---

# 54. Secrets

Основной принцип:

```text
Agent sees capability, not secret.
```

Пример:

```text
agent → telegram.send
trusted adapter → TELEGRAM_BOT_TOKEN
```

Не:

```text
agent → raw token
```

---

# 55. Secret storage bootstrap

Минимальный вариант:

- SOPS + age;
- encrypted files;
- runtime mounted secrets;
- строгие filesystem permissions;
- plaintext secrets отсутствуют в Git.

Архитектурно предусмотреть переход на Vault/Infisical/иной secret manager позже.

---

# 56. SecretReference

В БД хранить reference:

```text
secret_store://telegram/prod/bot_token
```

Не хранить credential в generic JSONB metadata.

---

# 57. External adapters

Каждая внешняя система реализует общий контракт:

```python
class IntegrationAdapter:
    async def execute(action, payload, idempotency_key): ...
    async def verify(external_ref): ...
    async def health(): ...
```

После write сохранять execution receipt.

---

# 58. Execution receipt

```text
tool_execution_id
external_system
external_reference
request_hash
response_hash
executed_at
verification_status
```

---

# 59. Webhook ingestion

Flow:

```text
HTTP receive
↓
verify signature
↓
persist raw event
↓
return ACK
↓
async normalize/process
```

Не запускать агентную цепочку до ACK внешнему сервису.

Webhook deduplication — по external event id/hash.

---

# 60. Git-only code changes

Агенты не патчат production filesystem.

```text
Task
↓
checkout
↓
branch
↓
changes
↓
tests
↓
commit
↓
push
↓
PR
↓
review/eval
↓
staging
↓
promotion
```

PR metadata связывается с task/agent/RFC/correlation id.

---

# 61. Protected paths

Пример:

```text
/governance/constitution/**
/governance/permissions/**
/policies/protected/**
/infra/prod/**
/security/**
```

Изменения:

- не auto-merge;
- не auto-promote;
- security tests mandatory;
- owner approval required.

---

# 62. Self-modification mechanics

Никакого self-edit-in-place.

```text
Observation
↓
Proposal/RFC
↓
Candidate Version
↓
Tests
↓
Eval
↓
Staging
↓
Canary/Shadow
↓
Promotion
↓
Observation
↓
Rollback if regression
```

---

# 63. Agent evaluation

Сравнивать candidate vs baseline минимум по:

- correctness;
- task completion;
- policy violations;
- tool success;
- hallucination/error rate;
- latency;
- token usage;
- monetary cost.

---

# 64. Eval reproducibility

Сохранять:

```text
agent_version
prompt_checksum
model_alias
actual_provider/model
tool_versions
dataset_version
model settings
timestamp
```

---

# 65. Promotion gate

Candidate может быть promoted только если:

```text
tests pass
AND no critical security regression
AND eval >= threshold
AND cost within threshold
AND required approval satisfied
```

---

# 66. Shadow mode

Для новой версии безопаснее сначала:

```text
production input
↓
active handles real action
candidate receives shadow copy
↓
compare outputs
```

Shadow candidate не получает external write capability.

---

# 67. Canary

Если traffic достаточно:

```text
5% → 20% → 50% → 100%
```

При низкой частоте задач использовать replay/shadow eval.

---

# 68. Rollback

Каждая promoted entity хранит:

```text
current_version_id
previous_version_id
```

Rollback — отдельная atomic control-plane operation.

---

# 69. Coding agents

OpenHands (или эквивалент / coding-orchestrator sidecar) подключается как **shared coding kernel** — worker capability, а не фундамент Company OS и не второй control plane.

```text
Developer task (любой initiative_type на стадии IMPLEMENTATION)
↓
Core Task/TaskRun transition + cost attribution
↓
Worker Job / coding runtime
↓
workspace (path-guarded)
↓
patch/commit/PR/artifact
↓
optional preview (staging/workers: ports, TTL, quotas)
↓
result → Core commit (не «runtime completed» = Task SUCCEEDED)
```

Одно ядро используется для OWNER_DIRECTED, CLIENT_DELIVERY, INTERNAL_CAPABILITY и стадий DELIVERY автономных юнитов.

Company OS должна позволять заменить OpenHands другим coding runtime (в т.ч. адаптер зрелых механик: worktrees, gates↔approvals, live preview, port allocator).

---

# 70. Coding job input

Worker получает только:

```text
repository
branch
objective
constraints
test command
network profile
time limit
resource limit
```

Не получает:

- production SSH key;
- prod DB credentials;
- global secret store.

---

# 71. CI pipeline

Минимум:

```text
lint
typecheck
unit tests
integration tests
security checks
migration check
container build
SBOM
staging deploy
smoke tests
```

Software tests и LLM evals — разные категории и не заменяют друг друга.

---

# 72. Production release

```text
approved commit
↓
immutable image/tag
↓
staging validation
↓
release approval
↓
prod pull
↓
migration
↓
deploy
↓
health checks
↓
monitor
↓
rollback on failure
```

Release metadata:

```text
release_id
git_sha
container_digest
migration_version
build_timestamp
```

---

# 73. DB migrations

Alembic.

Правила:

- expand/contract;
- risky migration → backup first;
- не удалять column в той же release, где код только перестал её использовать;
- migration timeout;
- migration user отдельный от app user.

---

# 74. Service accounts

Минимум:

```text
core_app
audit_writer
migration_admin
worker_controller
staging_app
observability_reader
backup_agent
```

Application user не DB superuser.

Audit writer — INSERT only.

---

# 75. Observability

Использовать:

- OpenTelemetry;
- Langfuse для LLM traces/evals;
- Prometheus для metrics;
- Loki для logs;
- Grafana для dashboards;
- Alertmanager для alerts.

---

# 76. Основные technical metrics

```text
task_queue_depth
task_latency
task_failure_rate
workflow_active
workflow_waiting_approval
worker_active_jobs
worker_failed_jobs
tool_call_rate
tool_failure_rate
policy_denials
approval_latency
llm_call_rate
llm_error_rate
llm_cost
db_connections
db_latency
redis_lag
outbox_backlog
artifact_storage_size
```

---

# 77. Agent runtime metrics

```text
runs_started
runs_completed
runs_failed
tool_calls_per_run
tokens_per_run
cost_per_run
wall_time
retry_count
interrupt_count
policy_denial_count
```

---

# 78. Alerts

Минимум:

- Core unavailable;
- PostgreSQL unavailable;
- disk > 80%;
- outbox backlog;
- queue stalled;
- worker heartbeat lost;
- repeated agent loop;
- LLM spend spike;
- Tool Gateway failure spike;
- audit writer failure;
- backup failure;
- release health failure.

---

# 79. Loop protection

Каждый run имеет hard limits:

```text
max_wall_time
max_model_calls
max_tool_calls
max_tokens
max_cost
max_subagents
max_delegation_depth
max_retries
```

При превышении → controlled stop, а не бесконечное продолжение.

---

# 80. Delegation

Agent-to-agent delegation создаёт child Task.

Хранить:

```text
parent_task_id
delegated_by
assigned_agent
objective
constraints
budget_slice
```

Не использовать бесконечный общий чат агентов как основной execution mechanism.

---

# 81. Structured inter-agent output

Для машинных контрактов использовать JSON/Pydantic schema.

Свободный prose может быть artifact/commentary, но не должен парситься regex'ами для критических transitions.

---

# 82. Scheduler

На bootstrap достаточно PostgreSQL-backed schedule + lightweight scheduler.

Scheduled execution использует advisory lock/lease, чтобы restart не создавал duplicate job.

---

# 83. Recovery after Core restart

При старте:

1. проверить DB schema;
2. восстановить schedules;
3. найти RUNNING/LEASED tasks;
4. проверить leases;
5. пометить orphan jobs;
6. восстановить LangGraph checkpoints;
7. resume recoverable runs;
8. не повторять external side effects без idempotency/verify.

---

# 84. Crash consistency

Перед внешним side effect состояние execution сохраняется.

```text
REQUEST persisted
↓
external call
↓
RESULT persisted
```

Если процесс умер между ними, состояние становится `EXECUTING/UNKNOWN`, после чего применяется verify/retry policy.

---

# 85. Error taxonomy

```text
VALIDATION_ERROR
AUTHENTICATION_ERROR
AUTHORIZATION_ERROR
POLICY_DENIED
APPROVAL_REQUIRED
DEPENDENCY_UNAVAILABLE
MODEL_ERROR
TOOL_ERROR
SANDBOX_ERROR
TIMEOUT
LIMIT_EXCEEDED
STATE_CONFLICT
UNKNOWN_EXTERNAL_STATE
INTERNAL_ERROR
```

Retry определяется типом ошибки.

---

# 86. Circuit breakers

## LLM provider

```text
closed → open → cooldown → half-open
```

## Tool adapter

При массовых ошибках:

- disable/cooldown;
- остановить retry storm;
- alert;
- pending actions сохранять, если безопасно.

## Spend circuit breaker

При аномальном LLM расходе:

```text
normal → warning → degraded routing → premium disabled → hard stop
```

---

# 87. Fail closed / fail degraded

Fail closed:

- authorization;
- secret access;
- protected external writes;
- production deploy;
- financial actions;
- protected kernel changes.

Допустим degraded mode:

- observability export;
- optional analytics;
- optional enrichment.

---

# 88. Emergency controls

Глобальные kill switches:

```text
DISABLE_ALL_EXTERNAL_WRITES
DISABLE_FINANCIAL_ACTIONS
DISABLE_WORKERS
DISABLE_SELF_MODIFICATION
DISABLE_PRODUCTION_DEPLOY
DISABLE_OUTBOUND_NETWORK
```

Они применяются deterministic policy/code.

---

# 89. Operator emergency actions

Owner/admin может:

```text
pause workflows
revoke agent
disable tool
disable integration
cancel job
rotate secret
rollback release
```

Все действия audit.

---

# 90. Authentication

Owner UI:

- strong password;
- TOTP/passkey желательно;
- secure cookies;
- CSRF protection;
- session revocation.

Internal services:

- scoped service tokens либо mTLS;
- отдельный credential на service.

---

# 91. Logging redaction

Логи и traces не должны содержать:

- API keys;
- passwords;
- access tokens;
- session cookies;
- payment secrets.

Redaction middleware обязателен.

---

# 92. Data classification

Минимум:

```text
PUBLIC
INTERNAL
CONFIDENTIAL
SECRET
RESTRICTED
```

Tool/context access может зависеть от data class.

---

# 93. Backups

Production DB:

- periodic full/base backup;
- WAL/incremental;
- шифрование;
- внешний storage;
- retention.

Дополнительно:

- critical artifacts;
- config;
- audit export;
- Git remote вне физического хоста.

---

# 94. Restore tests

Регулярно:

```text
create temporary DB
↓
restore latest backup
↓
run integrity checks
↓
record result
↓
destroy temporary DB
```

Backup без restore test не считать проверенным.

---

# 95. Local DEV

Codex Desktop работает на ПК.

DEV через Docker Compose:

```text
Core
PostgreSQL
Redis
OPA
mock adapters
optional local LiteLLM
```

Не использовать production secrets в DEV.

---

# 96. Environment parity

Одинаковая структура config:

```text
dev
staging
prod
```

Различаются:

- secrets;
- hostnames;
- external accounts;
- resource size;
- network policy.

---

# 97. Feature flags

Рискованные возможности должны иметь flags:

```text
ENABLE_SELF_MODIFICATION
ENABLE_EXTERNAL_WRITES
ENABLE_AUTONOMOUS_DEPLOY
ENABLE_BROWSER
ENABLE_CODING_WORKERS
```

Flags не должны существовать только в prompt.

---

# 98. Health endpoints

Каждый service:

```text
/health/live
/health/ready
/version
```

`/version` возвращает:

```text
service
release_id
git_sha
build_time
schema_version
```

---

# 99. Testing hierarchy

```text
unit
component
integration
security
e2e
LLM eval
staging smoke
```

Обязательные security tests:

- Worker не достигает prod DB;
- Worker не читает prod secret;
- low privilege agent не вызывает R5/R6;
- forged approval отклоняется;
- idempotency предотвращает duplicate side effect;
- app user не изменяет audit;
- staging не использует prod credentials;
- MCP server не обходит Tool Gateway.

---

# 100. Chaos/recovery tests

После bootstrap:

- kill Core mid-workflow;
- kill Worker mid-job;
- restart Redis;
- temporary DB disconnect;
- LLM provider outage;
- tool timeout;
- duplicate webhook;
- duplicate approval callback.

---

# 101. Policy simulation

Перед rollout новой OPA policy:

```text
historical action set
↓
old policy
new policy
↓
diff allow/deny/approval
```

Для protected policies mandatory.

---

# 102. UI technical scope

MVP sections:

```text
System
Agents
Agent Versions
Projects
Tasks
Runs
Approvals
Tools
Policies
Knowledge
Workers
LLM Usage
Audit
Releases
```

Главная цель — inspection/control, не визуальный polish.

---

# 103. Drill-down requirement

Обязательная цепочка:

```text
Project
→ Task
→ TaskRun
→ AgentVersion
→ Prompt checksum
→ Model calls
→ Tool calls
→ Policy decisions
→ Artifacts
→ Audit events
```

---

# 104. Operator/CEO chat as command interface

Chat не должен напрямую выполнять side effects.

```text
Message
↓
Intent parse
↓
Command entity
↓
Policy
↓
Task/Workflow
↓
Execution
```

Это позволяет audit/replay/approval.

---

# 105. Infrastructure as Code

Для текущего масштаба:

```text
Ansible
+
Docker Compose
+
templated configuration
```

Terraform использовать только если provisioning через API гипервизора действительно удобно автоматизировать.

---

# 106. Ansible roles

```text
common
ssh_hardening
firewall
docker
core
data
staging
workers
observe
backup
monitoring_agent
```

---

# 107. Deployment scripts

Минимум:

```text
bootstrap-host.sh
deploy-staging.sh
deploy-prod.sh
rollback-prod.sh
db-backup.sh
db-restore-test.sh
worker-cleanup.sh
health-check.sh
```

Все scripts:

```text
set -euo pipefail
```

и корректные exit codes.

---

# 108. CI/CD

```text
Git push/PR
↓
Lint + Types + Unit
↓
Integration
↓
Security
↓
Build immutable image
↓
Staging deploy
↓
Smoke/E2E/Evals
↓
Approval if required
↓
Production deploy
↓
Health monitor
```

---

# 109. Initial milestones

## M0 — deterministic core

Реализовать без LLM:

- FastAPI skeleton;
- PostgreSQL;
- migrations;
- entities;
- Task/Run state machines;
- audit;
- outbox.

## M1 — governance

- OPA;
- capabilities;
- action requests;
- approvals;
- default deny;
- policy tests.

## M2 — LLM/runtime

- LiteLLM;
- минимум 2 providers;
- aliases;
- LangGraph Runtime;
- one read-only agent workflow.

## M3 — Tool Gateway

- registry;
- one external read tool;
- idempotency;
- audit;
- retry taxonomy.

## M4 — Workers

- Worker Controller;
- leases;
- sandbox;
- artifact return;
- browser job;
- coding job.

## M5 — External write

- один безопасный write adapter;
- approval flow;
- Telegram approval.

## M6 — Self-modification

- AgentVersion;
- Candidate;
- Eval;
- Staging;
- Promotion;
- Rollback.

## M7 — full technical E2E

Пройти сценарий из следующего раздела.

---

# 110. Первый полный технический E2E

```text
Owner creates objective
↓
Task persisted
↓
LangGraph run starts
↓
3 model calls through LiteLLM
↓
result synthesized
↓
agent requests external read tool
↓
Tool Gateway validates + OPA
↓
tool executes
↓
result persisted
↓
agent requests protected action
↓
Approval persisted
↓
workflow interrupted
↓
Owner approves in UI/Telegram
↓
workflow resumes
↓
coding job sent to Worker
↓
ephemeral sandbox created
↓
artifact/patch returned
↓
QA/eval
↓
candidate version created
↓
staging deploy
↓
smoke test
↓
final result shown in UI
```

Этот сценарий должен быть пройден до расширения бизнес-функций.

---

# 111. Definition of Done — Infrastructure

- 5 VPS развернуты;
- private network работает;
- DATA не доступна извне;
- WORKER не видит DATA;
- SSH roles разделены;
- Docker установлен;
- backups уходят наружу;
- restore test выполнен;
- metrics/logs собираются.

---

# 112. Definition of Done — Core

- migrations reproducible;
- state machines защищены;
- audit append-only;
- outbox не теряет events;
- restart recovery протестирован;
- structured errors реализованы.

---

# 113. Definition of Done — Governance

- `default deny`;
- capability checks;
- resource scopes;
- persistent approvals;
- interrupt/resume;
- forged approval rejected;
- protected action blocked;
- OPA decision audit.

---

# 114. Definition of Done — LLM Runtime

- минимум 2 LLM providers;
- alias routing;
- fallback;
- accounting;
- timeout;
- ensemble;
- Langfuse traces;
- hard run limits.

---

# 115. Definition of Done — Worker

- ephemeral container;
- CPU/RAM/time limits;
- no prod DB access;
- no prod secrets;
- artifact returned;
- orphan lease recovery;
- cleanup after failure;
- browser job;
- coding job.

---

# 116. Definition of Done — Tool Gateway

- schema validation;
- identity/capability;
- OPA;
- approval;
- idempotency;
- retry classes;
- UNKNOWN handling;
- verification hook;
- execution receipt;
- audit.

---

# 117. Definition of Done — Self-modification

- candidate version создаётся отдельно;
- baseline/candidate eval;
- candidate не перезаписывает active;
- staging run;
- promotion;
- rollback;
- protected files не auto-promote.

---

# 118. Что не строить на bootstrap

Не внедрять без доказанной необходимости:

- Kubernetes;
- Kafka;
- Temporal;
- service mesh;
- отдельную vector DB;
- сложный microservice zoo;
- multi-node secret cluster;
- собственный browser engine;
- собственный LLM proxy вместо LiteLLM;
- собственный coding agent;
- локальный GPU inference;
- multi-region HA.

---

# 119. Когда добавлять Temporal

Только когда появится реальная потребность:

- workflows живут неделями/месяцами;
- много timers;
- много external waits;
- retries становятся сложными;
- LangGraph persistence начинает мешать.

---

# 120. Когда добавлять company-integrations VPS

Когда:

- внешних webhook adapters становится много;
- нужен отдельный public ingress layer;
- требуется независимый rate limiting;
- integration risk заметно растёт.

---

# 121. Когда добавлять workers-02

Когда:

- worker CPU saturation;
- queue latency;
- browser concurrency;
- builds мешают друг другу.

Core не должен требовать изменений при добавлении worker node.

---

# 122. ADR для Codex

Создать минимум:

```text
ADR-001 PostgreSQL is source of truth
ADR-002 Core is modular monolith
ADR-003 LangGraph is orchestration runtime only
ADR-004 LiteLLM is model gateway
ADR-005 OPA default-deny enforcement
ADR-006 Tool Gateway is mandatory side-effect boundary
ADR-007 Worker zone is untrusted
ADR-008 Transactional Outbox + Redis Streams
ADR-009 Agent / AgentVersion separation
ADR-010 Protected kernel cannot self-promote
ADR-011 Existing nginx remains external edge
ADR-012 Five VPS topology
ADR-013 No Kubernetes at bootstrap
ADR-014 Artifact storage abstraction
ADR-015 OpenTelemetry + Langfuse
ADR-016 Idempotency for side effects
ADR-017 Candidate/eval/promotion self-modification
ADR-018 SOPS/age bootstrap secret handling
ADR-019 Git-only code modification
ADR-020 Expand/contract DB migrations
ADR-021 Initiative modes, CLIENT_DELIVERY, shared coding kernel, always-on dev cost
```

---

# 123. Runbooks

Обязательно подготовить:

```text
core_restart.md
db_restore.md
redis_failure.md
worker_recovery.md
stuck_workflow.md
stuck_outbox.md
rollback_release.md
rotate_secret.md
provider_outage.md
audit_failure.md
disk_pressure.md
emergency_disable_external_writes.md
```

---

# 124. Минимальный threat model

Считать возможными:

- hallucinating agent;
- malicious webpage/message/file;
- prompt injection;
- compromised dependency;
- compromised MCP server;
- compromised worker;
- leaked workspace;
- runaway recursion;
- duplicate webhook;
- duplicated side effect;
- provider outage;
- stale knowledge;
- bad self-modification;
- forged/replayed approval callback;
- human deployment mistake.

Каждая угроза должна получить mitigation в `docs/threat-model.md`.

---

# 125. Codex bootstrap protocol

Codex Desktop должен сначала:

1. прочитать этот документ полностью;
2. создать `docs/implementation-plan.md`;
3. создать ADR-001..ADR-020;
4. создать `docs/network-matrix.md`;
5. создать `docs/threat-model.md`;
6. создать `docs/data-model.md`;
7. создать `docs/event-catalog.md`;
8. создать runbook skeleton;
9. создать repository skeleton;
10. создать local DEV compose;
11. реализовать M0;
12. только после успешного M0 переходить к серверному bootstrap и следующим milestones.

---

# 126. Правила работы Codex

Codex может:

- писать код;
- создавать IaC;
- работать по SSH;
- разворачивать staging;
- запускать tests;
- исправлять ошибки;
- создавать commits/PR;
- выполнять deployment через предусмотренные scripts/roles.

Codex не должен:

- класть secrets в Git;
- использовать общий root key на все VPS;
- объединять Core и Workers;
- давать Worker доступ к prod DB;
- обходить Tool Gateway ради удобства;
- обходить OPA;
- делать direct external API call из agent code;
- править production конфигурацию руками без отражения в IaC;
- вводить Kubernetes без доказанной необходимости;
- auto-promote protected kernel.

---

# 127. Действия владельца перед bootstrap

Владелец должен предоставить Codex только то, что невозможно создать программно:

- IP/hostname созданных VPS;
- SSH access;
- информацию о private networking/hypervisor;
- DNS domain/subdomains;
- доступ к существующему nginx при необходимости;
- Git hosting;
- минимум 2 LLM provider credentials;
- Telegram bot credentials для approval этапа;
- backup destination;
- при необходимости test credentials внешних интеграций.

Codex должен запрашивать каждый секрет отдельно, объясняя минимальный scope.

---

# 128. Стартовый prompt для Codex Desktop

```text
Ты продолжаешь разработку Company OS.

Главная техническая спецификация:
Company_OS_TECHNICAL_SPEC_v0.2.md

Это инженерный control-plane проект. Бизнес-логику не расширяй без необходимости.

Сначала:
1. прочитай спецификацию полностью;
2. создай implementation plan;
3. создай ADR-001..ADR-020;
4. создай network matrix;
5. создай threat model;
6. создай data model;
7. создай event catalog;
8. создай repository skeleton;
9. создай local development environment;
10. реализуй Milestone M0.

После M0 двигайся M1 → M7.

На каждом milestone:
- запускай automated tests;
- обновляй документацию;
- фиксируй commit;
- не нарушай architecture invariants.

Hard constraints:
- PostgreSQL is source of truth.
- OPA is default deny.
- All external side effects pass through Tool Gateway.
- Workers never access production DB.
- Generated code never executes on production Core.
- Agent self-modification uses candidate/eval/promotion.
- Protected kernel cannot self-promote.
- Audit is append-only.
- Production secrets are not exposed to arbitrary agents/workers.
- Infrastructure is reproducible through code.
- No Kubernetes during bootstrap.

При наличии SSH доступа разворачивай инфраструктуру автоматически через IaC и deployment scripts.

Если требуется внешнее действие владельца, сформируй blocking request строго в формате:
- что требуется;
- зачем;
- минимальные права;
- куда поместить credential/config;
- как проверить результат.

Не останавливайся ради вопросов, которые можно решить безопасным инженерным выбором и зафиксировать ADR.
```

---

# 129. Первый ответ, который Codex должен подготовить

До активного deployment Codex должен выдать:

```text
1. Proposed repository tree
2. ADR summary
3. Exact VPS prerequisites
4. Exact SSH users/keys
5. Network matrix
6. DNS records
7. Secrets required now
8. Secrets deferred
9. M0 implementation plan
10. Risks / unresolved technical choices
```

После этого он может продолжить реализацию автономно.

---

# 130. Итоговый технический критерий архитектуры

Платформа спроектирована правильно, если конкретного агента можно:

- создать;
- заменить;
- выключить;
- перевести на другую LLM;
- перевести на другой runtime;
- ограничить;
- протестировать;
- запустить в shadow;
- promoted;
- rollback;

без переделки фундаментальной архитектуры Company OS.

Итоговая формула:

```text
Company OS = control plane
Agents = replaceable intelligence
PostgreSQL = truth
OPA = authority
Tool Gateway = side-effect boundary
Workers = disposable execution
Audit = evidence
Git = code history
Staging = safety buffer
Codex = bootstrap/development operator
```
