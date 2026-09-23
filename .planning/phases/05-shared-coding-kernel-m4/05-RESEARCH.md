# Phase 5: Shared coding kernel (M4+) - Research

**Researched:** 2026-09-24
**Domain:** Worker Controller + Podman sandbox + OpenHands/stub adapters + Node orch sidecar (pathGuard/ports/preview) + GitLab CE forge + Gateway coding tools + Approvals merge + COST-01 worker/infra + Ansible 4 hosts
**Confidence:** HIGH (codebase + locked CONTEXT/SPEC/OWNER-PREP); MEDIUM (OpenHands image pin / GitLab Omnibus exact patch at execute time)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Worker Controller & control plane
- **D-01:** Worker Controller — **отдельный сервис на `uprava-workers`** + thin client в Core (Core не владеет Docker/Podman socket).
- **D-02:** Язык WC на Phase 5 — **Python** (один стек с Core для деплоя/тестов).
- **D-03:** Протокол Core ↔ WC — **HTTPS JSON API** (POST/GET/cancel/heartbeat/health) + mTLS или shared service token.
- **D-04:** Workers → Core — только **scoped callbacks** (job status / artifact notify) на allowlisted endpoints + job-scoped token; не полный Gateway-as-Agent с worker host.

#### Sandbox & coding runtimes
- **D-05:** Container runtime на workers — **Podman rootless** (или containerd); socket/API **только у Controller**; **без DinD**; job без Docker socket.
- **D-06:** Default `network_profile` для coding — **`package_registry` + GitLab CE LAN allowlist** (`uprava-git`; расширяемый профиль).
- **D-07:** OpenHands — **per-job контейнер** на workers (образ/profile через Controller), не долгоживущий shared daemon и не на core.
- **D-08:** Stub adapter — **детерминированный fixture** на том же Gateway→Worker path: branch + dummy commit/MR metadata + job SUCCEEDED без LLM.

#### Node orch (mvOrchestration)
- **D-09:** Orch sidecar — **Node service на `uprava-workers` и/или `uprava-staging`** (preview/ports ближе к staging); не на core как SoT.
- **D-10:** Стратегия порта — **sidecar + тонкие adapters** (Core/Gateway вызывает orch API для pathGuard/ports/MR helpers); orch DB/dialog **не** SoT.
- **D-11:** **Re-review mvOrchestration = Wave 0 / RESEARCH** до порта механик (обязательный артефакт; SPEC req 16). Источник: `/home/mvoevodskiy/JSProjects/mvOrchestration`.

#### Jobs, FSM, artifacts
- **D-12:** SoT jobs/leases — **таблицы Postgres на Data** (`jobs` / `job_leases` / статусы); пишет Core; Worker держит runtime lease.
- **D-13:** Связь — **`job.task_run_id` + `task_id`**; одна TaskRun → 0..N jobs.
- **D-14:** Artifacts — **object store / volume через Core** (presign/scoped upload URL); не только FS на workers; GitLab MR не единственный artifact.
- **D-15:** Browser job — **Playwright + Chromium** в sandbox image.

#### Preview / pathGuard / ports
- **D-16:** Preview слушает на **`uprava-staging`**: port allocator + TTL/quotas + локальный nginx/reverse-proxy на LAN IP.
- **D-17:** pathGuard — **enforce на Worker/orch workspace layer** (realpath + allowlist); Core передаёт policy; не «только prompt».
- **D-18:** Стартовые числа: **port pool** (напр. 30000–30199); **quota ≈ 3 concurrent previews per initiative**; TTL из PipelineProfile (seed 24h).

#### Secrets / GitLab CE (Owner lock A 2026-09-22)
- **D-19:** Secret bootstrap — **SOPS+age / encrypted files + runtime mount** + `SecretReference` в DB (Tech Spec §55); не Vault в Phase 5; не plainenv на workers.
- **D-20:** Job получает **short-lived GitLab Project/Deploy Access Token** через trusted adapter inject (mount/env); agent не читает global store; **запрещён** shared long-lived PAT на всех агентов.
- **D-21:** MR в **GitLab CE** создаёт **trusted adapter** (Core/orch) по результату job; service user `uprava-bot` только для create project/MR; не OpenHands с admin token; не «только вручную Owner».
- **D-41:** Primary forge = **GitLab CE Omnibus** on dedicated host **`uprava-git`** (4–8c / 16GB / ≥100GB data disk); not on workers/data/staging/observe. Product `origin` on GitFlic may remain human-only until migrate.
- **D-42:** Humans = personal GitLab users; coding jobs = ephemeral tokens per Task; two concurrent jobs ⇒ distinct principals.

#### Approvals / merge (HOW)
- **D-22:** Auto vs Approval-required — **OPA по `stage` + `action`** (+ risk_class): IMPLEMENTATION auto допустим; ACCEPTANCE/DELIVERY/prod merge → Owner Approval (как SPEC).
- **D-23:** Новые Gateway tools **`coding.merge.request` / `coding.merge.execute`** (+ Approval entity); не слепой reuse §22; не отдельная таблица вне Approvals.

#### LangGraph / Gateway tools
- **D-24:** Coding graph nodes в Phase 5 — **OWNER_DIRECTED + CLIENT_DELIVERY**; остальные типы: те же tools, graph explicit unsupported/4xx.
- **D-25:** Минимальный tool set: `coding.execute`, `coding.job.get` / `coding.job.cancel`, `browser.execute`, `preview.create` / `get` / `destroy`, `coding.merge.request` / `execute` (+ Secret/ref helpers по необходимости).
- **D-26:** `coding.execute` idempotency — **как Phase 4 writes** (same key+payload → prior job id; conflict → 409).

#### Cost
- **D-27:** Worker/infra rates — **YAML** (паритет model prices); per-minute CPU/RAM class и/или flat per-job; writer на terminal states.
- **D-28:** Failed/orphan jobs — **писать partial cost** (elapsed × rate) с meta `terminal_status`.

#### Network / Ansible / observe
- **D-29:** workers↛data — **Ansible nftables/firewall + негативный тест коннекта**; VLAN желателен, но не обязательный blocker Phase 5.
- **D-30:** Observe минимум — **Prometheus + Grafana + node/cadvisor exporters**; Loki optional; Langfuse только если уже тянется с core traces; без job-specific alerts.
- **D-31:** Порядок provision: **inventory+firewall+base → git (GitLab CE) → workers (WC) → staging (preview) → observe (scrape)**.
- **D-32:** Host sizing: workers 14c/16GB/160GB; staging 6c/8GB/50GB; observe 4c/6GB/50GB; **git 4–8c/16GB/≥100GB**.

#### Owner UI
- **D-33:** Новая страница **`/ui/coding.html` (Jobs)** + deep-link Approve на существующие Approvals; через `gateway.js`.
- **D-34:** UI показывает **LAN preview URL + TTL countdown** + кнопка Destroy preview; не iframe auto-open.
- **D-35:** i18n — только словари **`ru.json`** (паттерн Phase 3/4).
- **D-36:** Перед UI-планом — **короткий UI-SPEC** (паритет Phase 3/4).

#### Quotas / timing
- **D-37:** Heartbeat **30s**; orphan после **~3 missed (~90s)**; default coding **wall_time 30min** (profile override).
- **D-38:** Max concurrent coding jobs на workers — **жёсткий cap 2–4** + queue/deny сверх.

#### Testing
- **D-39:** Integration: **CI с testcontainers/podman + mock GitLab API**; real workers — nightly/manual на LAN against `uprava-git`.
- **D-40:** Stub adapter **обязателен в CI**; OpenHands smoke — на lab workers / opt-in, не обязательно каждый PR.

### Claude's Discretion
- Точные имена таблиц/миграций Alembic, выбор Podman vs containerd при равной совместимости с Ansible, точный port pool start/end если 30000–30199 занят, формат artifact blob store (S3-compatible vs local volume API) — усмотрение researcher/planner в рамках D-05/D-14/D-18.
- mTLS vs shared service token для Core↔WC — выбрать по простоте Variant A LAN; оба допустимы по D-03.

### Deferred Ideas (OUT OF SCOPE)
- Public EDGE `staging.*` hostname / cutover — ops parallel
- Vault/Infisical secret manager — после SOPS bootstrap
- Kata/gVisor, второй worker host, horizontal scale
- Full AUTONOMOUS_COMMERCIAL coding graphs — Phase 7
- Telegram notify on merge Approval — Phase 6
- Job-specific Grafana alerts / Loki-mandatory — later ops
- Migrate product `uprava` repo from GitFlic → self-hosted GitLab
- Full GitLab Runner CI fleet / cloud GitHub parity
- Optional agent tooling (Graphify, intel, CodeGraph) — **backlog 999.6** after Phases 5–7

None folded from todos (no match step folded items this session).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| CODE-01 | Single IMPLEMENTATION→QA→[PREVIEW]→ACCEPTANCE/DELIVERY kernel for all modes | Shared Gateway/WC path; OWNER_DIRECTED + CLIENT_DELIVERY graphs; PipelineProfile `coding_kernel: shared` already seeded |
| CODE-02 | Replaceable runtime (OpenHands + stub Protocol); Core owns Task status | Adapter Protocol + stub fixture; D-07/D-08; Task.status only via `task.transition` |
| CODE-03 | pathGuard + port allocator + live TTL/quotas on staging/workers | Port from mvOrch `pathGuard.ts` + `live/allocator.ts` + `supervisor.ts` TTL sweeper; D-16…D-18 |
| CODE-04 | Human merge/acceptance → Core Approvals | New tools `coding.merge.*` + OPA stage gates; Approvals SoT Phase 2 |
| CODE-05 | Forge credentials via integrations + Secret refs | GitLab CE on `uprava-git`; Project Access Token API; SecretReference tables |
| PLT-04 | Workers untrusted, no Data plane access | Ansible nftables + negative connect test; no prod DB in job env |
</phase_requirements>

## Summary

Phase 5 closes the M4 Worker DoD (Tech Spec §115) and CODE-01…05 on Variant A: four new hosts (workers/staging/observe/git), Worker Controller owning Podman rootless (no DinD), replaceable coding adapters (OpenHands per-job + deterministic stub), Node orch mechanics sidecar for pathGuard/ports/preview TTL, GitLab CE as primary forge with ephemeral per-job tokens, Gateway tools replacing `NOT_IMPLEMENTED`, LangGraph start path, Approvals for protected merges, and COST-01 `kind=worker`/`infra`.

Codebase is ready at the seams but empty in the middle: `coding.execute` is an explicit NOT_IMPLEMENTED registry stub; `workers/` has empty package layout; inventory is core+data only; kill flags default off; jobs/SecretReference tables do not exist yet; only `OWNER_DIRECTED` LangGraph exists (CLIENT_DELIVERY unsupported). Phase 4 Gateway pipeline, Approvals, cost writer YAML pattern, and Owner UI (`gateway.js` / `tool-map.js` / `ru.json`) are the correct extension points. Donor mvOrchestration (re-reviewed 2026-09-24) has mature `pathGuard`, `ResourceAllocator`, TTL sweeper, and GitLabHost MR APIs — port those, not SQLite/dialog SoT.

**Primary recommendation:** Plan **Wave 0 infra-only** (partition, wipe/rename 212–215, inventory+firewall, GitLab CE Omnibus, observe scrape) first; then Core schema+Gateway coding tools+stub WC path; then orch sidecar (pathGuard/ports/preview on staging); then OpenHands+browser profiles; then merge Approvals+LangGraph nodes+Owner UI. Prefer **Podman rootless** + **shared service token** (OWNER-PREP §8) + **core local volume** artifacts + provisional `worker_prices.yaml` defaults.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Job SoT / leases / FSM | API / Backend (Core + Postgres Data) | — | D-12; Core writes; WC holds runtime lease only |
| Task.status transitions | API / Backend (Gateway) | LangGraph Runtime | D-19 Phase 4; Runtime never UPDATEs tasks.status |
| Worker Controller / Podman | Workers host service | Core thin HTTP client | D-01/D-05; Core has no container socket |
| Coding / browser sandbox | Workers (ephemeral containers) | — | Untrusted zone; no prod DB |
| pathGuard enforce | Workers + orch workspace layer | Core policy payload | D-17; realpath allowlist at FS layer |
| Preview ports / TTL / nginx | Staging (`uprava-staging`) | Orch sidecar API | D-16; LAN 30000–30199 |
| GitLab forge / MR create | `uprava-git` + Core trusted adapter | Orch MR helpers | D-21/D-41; bot never job identity |
| Ephemeral job tokens | API / Backend (trusted adapter) | Job env inject | D-20/D-42; Project Access Token API |
| Merge Approval gates | API / Backend (Approvals + OPA) | Owner UI deep-link | CODE-04; D-22/D-23 |
| COST-01 worker/infra | API / Backend | YAML rates file | Extend `llm/accounting/writer.py` pattern |
| Owner Jobs UI | Browser / Client (static `/ui`) | Gateway | D-33; UI-SPEC coding.html |
| Observe scrape | Observe host | Exporters on peers | D-30; no job-specific alerts |
| Network deny workers→data | CDN/Static N/A — **Host firewall (Ansible)** | Negative integration test | PLT-04 / D-29 |

## Standard Stack

### Core

| Library / Component | Version | Purpose | Why Standard |
|---------------------|---------|---------|--------------|
| Worker Controller | FastAPI + uvicorn (same pins as Core) | WC HTTP API on workers | D-02; reuse Core stack `[VERIFIED: codebase pyproject.toml]` |
| httpx | ≥0.28.0 (repo pin; PyPI 0.28.1) | Core→WC client + GitLab API | Already in `pyproject.toml` `[VERIFIED: pyproject.toml / pip index]` |
| Podman | rootless (install via Ansible on workers) | Sandbox runtime; no DinD | D-05; Podman docs: no host docker.sock required `[CITED: docs.podman.io]` |
| OpenHands app image | **Pin `ghcr.io/openhands/openhands:1.16.0`** (verify tag at pull) | Coding agent per-job | Official GHCR; release 2026-08-27 `[CITED: github.com/OpenHands/OpenHands/releases]` |
| OpenHands agent-server (optional runtime) | `ghcr.io/openhands/agent-server:<pin>-python` | Sandbox agent server if OH V1 path needs it | Official docs DockerWorkspace `[CITED: docs.openhands.dev]` |
| Playwright + Chromium | Inside browser sandbox image (not host PyPI) | Browser job D-15 | Tech Spec §34 |
| Node orch sidecar | Node **20.x or 22.x**; port modules from mvOrch | pathGuard / ports / preview TTL | Donor `engines` + D-09 `[VERIFIED: mvOrchestration/package.json]` |
| GitLab CE Omnibus | **Pin `18.7.5-ce.0`** on Debian 12 (re-check apt at Wave 0) | Primary forge on vm215 | packages.gitlab.com shows 18.7.5 debs; host is bookworm `[CITED: packages.gitlab.com]` `[VERIFIED: ssh vm215 /etc/os-release]` |
| LiteLLM | 1.102.0 (existing) | OH LLM via Core — no API keys in job | OWNER-PREP §8.2/§8 lock 4 `[VERIFIED: pyproject.toml]` |
| PostgreSQL / Alembic | Existing Data plane | `jobs`, `job_leases`, secrets refs, previews | D-12 |
| OPA | Existing compose service | Stage/action gates for merge tools | Phase 2/4 pattern |
| Prometheus + Grafana + node/cadvisor | Observe host | Scrape/health only | D-30 |

### Supporting

| Library / Component | Version | Purpose | When to Use |
|---------------------|---------|---------|-------------|
| nginx (staging) | distro package | Reverse-proxy LAN preview ports | D-16 |
| YAML worker rates | `llm/pricing/worker_prices.yaml` (new) | COST-01 kind=worker/infra | OWNER-PREP §8.1 defaults |
| Mock GitLab (CI) | httpx ASGI / respx / wiremock-style | D-39 without real Omnibus | Unit/integration in CI |
| pytest + pytest-asyncio | Existing (≥8.3 / ≥0.24) | Automated tests | Nyquist |
| Docker (dev laptop) | 29.x present | Local CI containers if Podman missing | Fallback only; workers = Podman |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Podman rootless | containerd + nerdctl | D-05 allows; Podman preferred — Ansible docs mature, no DinD habit |
| Shared service token Core↔WC | mTLS | OWNER-PREP §8 lock 5 → **token**; mTLS later if LAN threat model changes |
| Core local volume artifacts | MinIO/S3 now | OWNER-PREP: volume now, S3 later behind same interface |
| Port TS orch modules | Reimplement pathGuard/ports in Python | Node sidecar locked D-09; port TS with thin HTTP API |
| GitLab Deploy Token | Project Access Token | PAT API better for scopes/expiry/revoke; Deploy Token OK for clone-only profiles |
| OpenHands | Cursor SDK / custom agent | SPEC forbids hand-rolling coding agent (Tech Spec §118); OH locked D-07 |

**Installation (illustrative — Wave plans pin exact):**

```bash
# Core already has httpx/fastapi; no new PyPI required for WC client
# Workers host (Ansible):
#   apt install podman uidmap slirp4netns (or pasta)
# GitLab (vm215):
#   curl -sS https://packages.gitlab.com/install/repositories/gitlab/gitlab-ce/script.deb.sh | bash
#   EXTERNAL_URL="http://192.168.33.215" apt-get install gitlab-ce=18.7.5-ce.0
# Orch sidecar (on staging/workers):
#   node 22 + package.json subset (fastify/zod) — no better-sqlite3 as SoT
```

**Version verification notes:** httpx 0.28.1 on PyPI `[VERIFIED: pip index]`. OpenHands 1.16.0 / GitLab 18.7.5 — confirm tags still resolve at execute (fast-moving).

## Package Legitimacy Audit

> No mandatory **new** PyPI/npm packages for Core beyond existing pins. Container images and Omnibus are not registry npm packages. slopcheck **not available** this session → all *candidate* installs tagged `[ASSUMED]`; planner gates human-verify before first install.

| Package | Registry | Age | Downloads | Source Repo | slopcheck | Disposition |
|---------|----------|-----|-----------|-------------|-----------|-------------|
| httpx | PyPI | years | high | encode/httpx | n/a (already depended) | Approved (existing) |
| fastapi / uvicorn | PyPI | years | high | tiangolo/fastapi | n/a | Approved (existing) |
| litellm | PyPI | existing pin 1.102.0 | — | BerriAI/litellm | n/a | Approved (existing) |
| fastify (orch) | npm | years | high | fastify/fastify | unavailable | `[ASSUMED]` — checkpoint if new package.json |
| zod (orch) | npm | years | high | colinhacks/zod | unavailable | `[ASSUMED]` |
| playwright (in image) | container | — | — | microsoft/playwright | n/a | Approved as image layer |
| gitlab-ce Omnibus | packages.gitlab.com | — | — | GitLab | n/a | Approved (distro package) |
| ghcr.io/openhands/openhands | GHCR | — | — | OpenHands | n/a | Approved (official image) |

**Packages removed due to slopcheck [SLOP] verdict:** none (slopcheck unavailable)
**Packages flagged as suspicious [SUS]:** none
**Planner note:** Do **not** add `better-sqlite3` as job/Task SoT. Do **not** npm-install unverified “openhands” CLI wrappers from random registries — use official GHCR images only.

## Architecture Patterns

### System Architecture Diagram

```text
Owner UI / LangGraph Runtime
        │  POST /v1/gateway/execute  (OPA + idempotency + audit)
        ▼
   uprava-core (API)
        │ writes jobs / leases / SecretReference / cost_attributions
        │ thin WC client (service token)
        ├──────────────────► uprava-workers : Worker Controller
        │                         │ owns Podman rootless
        │                         ├─ coding job (OpenHands | stub)
        │                         └─ browser job (Playwright image)
        │                    callbacks (job status / artifact notify)
        │                         │
        ├──────────────────► uprava-staging : orch sidecar + nginx
        │                         │ pathGuard / port pool 30000–30199
        │                         │ preview TTL sweep / quotas
        │                         └─ LAN URL http://192.168.33.213:<port>/
        │
        ├──────────────────► uprava-git : GitLab CE Omnibus
        │                         │ bot creates project/MR
        │                         └─ ephemeral Project Access Tokens → job only
        │
        └──────────────────► uprava-data : Postgres SoT (jobs ≠ runtime)
                              firewall: workers ↛ data Postgres/Redis

uprava-observe scrapes node/cadvisor from core/workers/staging/git
```

### Recommended Project Structure

```text
workers/
├── controller/          # FastAPI WC service (deployed on workers host)
│   ├── api.py           # POST/GET/cancel/heartbeat/health
│   ├── leases.py
│   └── podman_runtime.py
├── sandbox/
│   ├── profiles/        # YAML: coding_default, browser_default (§31)
│   └── images/          # refs to pinned OH / playwright images
├── adapters/
│   ├── protocol.py      # CodingRuntime Protocol
│   ├── stub.py          # deterministic fixture (CI)
│   └── openhands.py     # per-job OH launcher
└── runner/              # job lifecycle / heartbeat client

integrations/
└── adapters/
    └── gitlab_ce.py     # projects, MR, access tokens (trusted Core path)

orch/                    # Node sidecar (staging±workers) — ported modules
├── package.json         # no sqlite SoT
├── src/pathGuard.ts     # from mvOrch
├── src/ports.ts         # ResourceAllocator adapted (pool 30000–30199)
└── src/preview.ts       # TTL sweeper + nginx snippet helpers

domain/tools/executors/
└── coding.py            # coding.*/browser.*/preview.*/merge.* executors

llm/pricing/
└── worker_prices.yaml   # provisional rates (OWNER-PREP §8.1)

storage/migrations/versions/
└── 0005_coding_jobs.py  # jobs, job_leases, previews, secret_references

apps/web/
├── coding.html
└── js/coding.js
```

### Pattern 1: Gateway coding tool → Core job → WC

**What:** Executor creates `Job` row (QUEUED), calls WC `POST /jobs`, returns `{job_id}`; status updates via allowlisted callbacks; Task.status only later via `task.transition`.
**When to use:** All `coding.execute` / `browser.execute` paths.
**Example:**

```python
# Pattern — mirror domain/tools/pipeline.py + Phase 4 idempotency
# Source: codebase domain/tools/pipeline.py, Tech Spec §30
async def execute_coding(ctx, payload):
    if not ctx.settings.enable_coding_workers or ctx.settings.disable_workers:
        return deny("coding.disabled")
    job = await jobs_repo.create(..., status="QUEUED", task_id=..., task_run_id=...)
    await wc_client.create_job(job)  # Bearer service token
    return ok("coding.execute", {"job_id": str(job.id)})
```

### Pattern 2: Replaceable CodingRuntime Protocol

**What:** Adapter interface: `start(job) → handle`, `cancel`, `collect_artifacts`; stub and OpenHands both implement it behind WC.
**When to use:** CODE-02; CI uses stub only (D-40).

### Pattern 3: Preview allocate → TTL sweep → destroy

**What:** Port `ResourceAllocator.allocateBlock` + `ProcessSupervisor.startSweeper(everyMs=30_000)` semantics; quota = max concurrent per initiative (~3); expiry frees port + nginx.
**When to use:** `preview.create` / sweeper / `preview.destroy`.
**Source:** `/home/mvoevodskiy/JSProjects/mvOrchestration/src/live/allocator.ts`, `supervisor.ts` `[VERIFIED: donor read 2026-09-24]`

### Pattern 4: Merge gate via Approvals

**What:** `coding.merge.execute` on protected stage → OPA `approval_required` → create Approval (existing service) → after Owner approve → trusted adapter calls GitLab merge API; IMPLEMENTATION auto-merge may skip Approval per D-22.
**When to use:** CODE-04; UI only deep-links Approvals (UI-SPEC).

### Anti-Patterns to Avoid

- **DinD / mount docker.sock into job:** Violates SPEC/D-05; use Podman from Controller only.
- **OpenHands with `uprava-bot` admin token in env:** Violates D-20/D-42; mint ephemeral Project Access Token.
- **Orch SQLite / dialog as Task SoT:** ADR-021 / D-10 forbid.
- **Runtime UPDATEs `tasks.status`:** Phase 4 D-19; only Gateway `task.transition`.
- **Iframe preview / Owner start-job console:** UI-SPEC out of scope.
- **Wave 0 coding E2E:** OWNER-PREP §8 lock 0 — infra only.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Coding agent loop | Custom agent | OpenHands pinned image | Tech Spec §118 forbids own coding agent |
| LLM proxy | Custom proxy | Existing LiteLLM in Core | §118; OWNER-PREP lock 4 |
| Path traversal guard | Ad-hoc string checks | Port `pathGuard.ts` (realpath + allowlist) | Edge cases (symlinks, orchHome overlap) already tested in donor |
| Port allocation + quotas | Random ports | Port `ResourceAllocator` | Contiguous blocks, DB sync, quota errors |
| Preview TTL | One-shot timer only | Sweeper every 30s + expiresAt | Donor pattern; survives process restart if SoT in Postgres |
| GitLab MR HTTP | Raw curl soup | Port/adapt `GitLabHost.ensureMergeRequest` | Conflict race already handled |
| Job tokens | Shared long-lived PAT | GitLab Project Access Tokens API | Official create/revoke; D-42 |
| Cost math | Inline ad-hoc | YAML + best-effort writer like `record_model_cost` | COST-01 parity |
| Approvals UI | New approve page | Deep-link `/ui/approvals.html?id=` | Phase 4 pattern |

**Key insight:** Phase 5 is integration + isolation, not invention — reuse Gateway/Approvals/cost patterns and port proven orch mechanics under Core authority.

## Runtime State Inventory

> Host wipe/rename + greenfield roles (OWNER-PREP). Not a product rename, but runtime host state matters.

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | Clone remnants may still have leftover `/opt/uprava` compose on 212–214 | Wipe on Wave 0; no product DB migrate on workers |
| Live service config | Hostnames still `vm212`…`vm215` (SSH OK 2026-09-24); GitLab not installed | Rename → `uprava-*`; Omnibus install on git |
| OS-registered state | Raw data disks unpartitioned (e.g. vm215 `sdb` 120G unmounted) | parted+mkfs+fstab per OWNER-PREP §4 |
| Secrets/env vars | `secrets/variant-a/secrets.yml` has `gitlab_root_password` (agent-generated); placeholders for WC token | Use keys only in Ansible; **never commit plaintext**; Owner rotates GitLab root later |
| Build artifacts | Empty `workers/{controller,profiles,runner,sandbox}` dirs | Fill in execute waves; no stale egg-info |

**Nothing found:** No existing `core.jobs` rows (tables absent). No Graphify graph (disabled). Product GitFlic origin stays human-only — no migrate in Phase 5.

## Common Pitfalls

### Pitfall 1: Core holds Podman socket
**What goes wrong:** Trust-zone collapse; workers isolation meaningless.
**Why it happens:** “Simpler” to run jobs from Core compose.
**How to avoid:** WC-only Podman; Core thin HTTP client (D-01).
**Warning signs:** `DOCKER_HOST` / podman socket mounted into `uprava-core` compose.

### Pitfall 2: Job inherits Data credentials
**What goes wrong:** PLT-04 fail; prod Postgres reachable from sandbox.
**Why it happens:** Copying core.env into job env.
**How to avoid:** Explicit sandbox env allowlist; firewall deny workers→data; negative test.
**Warning signs:** `DATABASE_URL` in job inspect output.

### Pitfall 3: Shared GitLab PAT for all agents
**What goes wrong:** CODE-05/D-42 ACL violation; revoke impossible per job.
**Why it happens:** Convenience bootstrap.
**How to avoid:** Mint Project Access Token per job via bot PAT held only on Core; revoke on terminal.
**Warning signs:** Same token string in two concurrent job envs.

### Pitfall 4: Preview ports not released on orphan
**What goes wrong:** Pool exhaustion; ghost nginx backends.
**Why it happens:** Cancel path frees container but not orch ports.
**How to avoid:** Single cleanup function: container + lease + preview ports + cost partial.
**Warning signs:** Allocator reports full pool while UI shows expired jobs.

### Pitfall 5: Task SUCCEEDED on partial artifact
**What goes wrong:** False delivery; SPEC acceptance fail.
**Why it happens:** Callback maps ORPHANED→SUCCEEDED.
**How to avoid:** Only explicit successful completion path transitions Task; orphan→FAILED/ORPHANED job + Task stays non-SUCCEEDED without Gateway success transition.
**Warning signs:** Integration test kill-mid-job leaves Task SUCCEEDED.

### Pitfall 6: Wave 0 includes coding E2E
**What goes wrong:** Blocked on OpenHands while disks/GitLab unfinished.
**Why it happens:** Scope creep.
**How to avoid:** OWNER-PREP lock 0 — infra only in Wave 0.
**Warning signs:** Plan tasks mixing wipe + `coding.execute` green.

### Pitfall 7: OPA/gateway_tools seed not extended
**What goes wrong:** All coding tools default-deny or unknown.
**Why it happens:** Phase 4 `gateway_domain_tools` frozenset incomplete.
**How to avoid:** Update `authz.rego` + `gateway_tools.seed.json` + Ansible OPA reload pattern (04-12).
**Warning signs:** `allow=false` with empty matrix row for `coding.execute`.

### Pitfall 8: CLIENT_DELIVERY graph missing
**What goes wrong:** CODE-01 “≥2 initiative_type” fails.
**Why it happens:** Only `owner_directed.py` exists today.
**How to avoid:** Add `client_delivery.py` (or parameterized graph) with same coding nodes; unsupported types → 4xx.
**Warning signs:** `runtime.start` for CLIENT_DELIVERY still “only OWNER_DIRECTED”.

## Code Examples

### WC API surface (Tech Spec §30)

```text
# Source: spec/Uprava_TECHNICAL_SPEC_v0.2.md §30 [CITED]
POST /jobs
GET /jobs/{id}
POST /jobs/{id}/cancel
POST /jobs/{id}/heartbeat
GET /health/ready
```

### pathGuard (port from donor)

```typescript
// Source: mvOrchestration/src/workspace/pathGuard.ts [VERIFIED: donor]
export function assertSafeProjectLocalPath(localPath: string, opts: PathGuardOpts): void {
  const resolved = path.resolve(localPath);
  const workspaces = path.resolve(opts.workspacesRoot);
  if (!isPathInsideOrEqual(resolved, workspaces)) {
    throw new PathGuardError(`localPath must be under WORKSPACES_DIR`);
  }
  // also refuse overlap with orchHome
}
```

### Port allocate + quota (adapt pool to 30000–30199)

```typescript
// Source: mvOrchestration/src/live/allocator.ts [VERIFIED: donor]
// Map LIVE_PORT_MIN/MAX → 30000/30199; LIVE_MAX_INSTANCES_PER_PROJECT → ~3 / initiative
checkQuotas(projectId: string): void {
  if (perProject >= this.config.LIVE_MAX_INSTANCES_PER_PROJECT) {
    throw new QuotaExceededError(...);
  }
}
```

### GitLab Project Access Token (ephemeral job identity)

```bash
# Source: https://docs.gitlab.com/api/project_access_tokens/ [CITED]
# Authenticate with uprava-bot PAT (Core only). Cannot create token with project token.
curl --request POST \
  --header "PRIVATE-TOKEN: <bot-pat>" \
  --header "Content-Type: application/json" \
  --data '{"name":"job-<uuid>","scopes":["write_repository","api"],"expires_at":"YYYY-MM-DD","access_level":30}' \
  "http://192.168.33.215/api/v4/projects/<id>/access_tokens"
```

### GitLab MR ensure (trusted adapter)

```typescript
// Source: mvOrchestration GitLabHost.ensureMergeRequest [VERIFIED: donor]
POST /projects/:id/merge_requests
{ source_branch, target_branch, title, description }
```

### Worker rates (locked provisional)

```yaml
# Source: 05-OWNER-PREP.md §8.1 [CITED]
currency: RUB
provisional: true
classes:
  coding_default: { minor_per_minute: 50 }
  browser_default: { minor_per_minute: 80 }
  preview_default: { minor_per_hour: 20 }
```

### Sandbox profile shape (§31)

```yaml
# Source: Tech Spec §31 [CITED]
cpu_limit: 2
memory_mb: 2048
wall_time_sec: 1800
network_profile: package_registry  # + GitLab LAN allowlist (D-06)
docker_socket: false
privileged: false
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| GitFlic-only coding forge (discuss draft) | GitLab CE self-hosted primary | 2026-09-22 lock A | CODE-05 / D-41 |
| Research note 2026-09-09 orch inventory | Full re-review 2026-09-24 (this doc) | Phase 5 | SPEC req 16 gate |
| OpenHands V0 `openhands/runtime` tags | V1 `ghcr.io/openhands/openhands` + `agent-server` | OH 1.x | Pin 1.16.0; avoid stale runtime tags |
| DinD as default | Rootless Podman, no job socket | Spec lock | Hardening |
| Messenger-only merge truth | Core Approvals | ADR-021 / CODE-04 | No Telegram SoT |

**Deprecated/outdated:**
- SUMMARY-initiative-modes.md (2026-09-09) as orch inventory — superseded by this RESEARCH re-review section.
- Discuss “GitFlic only” — superseded by lock A.

## mvOrchestration Re-review (SPEC req 16 / D-11)

**Donor path:** `/home/mvoevodskiy/JSProjects/mvOrchestration` (Node 20/22, Fastify, vitest). Reviewed 2026-09-24.

| Module | Path | Phase 5 disposition |
|--------|------|---------------------|
| pathGuard | `src/workspace/pathGuard.ts` (+ tests) | **PORT** — enforce on workers/orch |
| workspace manager | `src/workspace/manager.ts` | **ADAPT** — clone/workspace under allowlist; drop orch SQLite coupling |
| Port allocator | `src/live/allocator.ts` | **PORT** — remap ports to 30000–30199; quota ~3/initiative |
| Preview TTL sweeper | `src/live/supervisor.ts` `startSweeper` | **PORT** — persist instances in Postgres (not SQLite) |
| compose live | `src/live/compose*.ts` | **ADAPT lightly** — staging may use nginx+process or compose; no DinD |
| nginx snippet | `src/live/nginxSnippet.ts` | **PORT** helpers |
| GitLabHost | `src/githost/index.ts` | **PORT/ADAPT** — `ensureMergeRequest`, merge, notes; base URL → LAN GitLab |
| GitFlic / GitHub hosts | same | **SKIP** for Phase 5 coding forge (product origin may stay GitFlic human-only) |
| Webhooks / MR poller | `githost/webhook.ts`, `mrPoller.ts` | **DEFER** — optional; MR API sufficient day one |
| dialog / VK / Telegram | `src/dialog`, `transport` | **OUT** — Phase 6 |
| SQLite store | `src/db/store.ts` | **DO NOT PORT as SoT** |
| jobs/runner | `src/jobs/runner.ts` | **REPLACE** with WC+Podman — do not lift as SoT |
| secrets helpers | `src/secrets` | **ADAPT** ideas only → SecretReference + SOPS |
| Cursor SDK dep | package.json | **OUT** — not Phase 5 product |

**Acceptance for req 16:** This section + planned port list in PLAN.md before execute waves that copy orch code.

## Discretion Recommendations (locked for planner)

| Topic | Recommendation | Rationale |
|-------|----------------|-----------|
| Podman vs containerd | **Podman rootless** | Ansible/debian packaging; matches no-DinD; D-05 preferred |
| Core↔WC auth | **Shared service token** in `secrets.yml` | OWNER-PREP §8 lock 5 |
| Alembic tables | `core.jobs`, `core.job_leases`, `core.previews`, `core.secret_references` | Clear names; migration `0005_coding_jobs.py` |
| Job status enum | `QUEUED\|RUNNING\|SUCCEEDED\|FAILED\|CANCELLED\|ORPHANED` | Matches UI-SPEC `enums.job_status.*` |
| Artifacts | Core volume under data disk mount; API `put/get` + scoped upload URL | OWNER-PREP §8 lock 1 |
| Port pool | **30000–30199** (verified free on staging prep) | D-18 / OWNER-PREP |
| Concurrent coding jobs | Cap **3** (within 2–4) | D-38 |
| GitLab EXTERNAL_URL | `http://192.168.33.215` (LAN HTTP) | OWNER-PREP §8 lock 8 |
| OpenHands pin | `ghcr.io/openhands/openhands:1.16.0` | Latest verified release at research; re-pull digest in Ansible |
| GitLab pin | `gitlab-ce=18.7.5-ce.0` | Available on packages.gitlab.com for Debian family; re-verify on bookworm at Wave 0 |
| UI list tool | Add **`coding.job.list`** (R0) | UI-SPEC needs list; D-25 listed get/cancel — extend |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | OpenHands `1.16.0` GHCR tag remains pullable / suitable for headless job mode | Standard Stack | Wave needs retag; OH smoke fails |
| A2 | GitLab `18.7.5-ce.0` installs cleanly on Debian 12 bookworm on vm215 | Standard Stack / Wave 0 | Pick alternate 18.x patch from apt-cache |
| A3 | Project Access Tokens enabled on CE Omnibus default | CODE-05 | Enable in admin or use Deploy Tokens + bot MR path |
| A4 | Rootless Podman + pasta/slirp enough for package_registry+GitLab LAN profile | Sandbox | May need custom CNI/nft allowlist tuning |
| A5 | Orch sidecar can run without `better-sqlite3` by using Core HTTP for instance SoT | Architecture | Extra Core endpoints for preview rows |
| A6 | CLIENT_DELIVERY graph can mirror OWNER_DIRECTED coding nodes with minimal deltas | LangGraph | Extra discuss if delivery stages differ |

**If empty table were required:** Not empty — these need execute-time confirm / Wave 0 probes.

## Open Questions (RESOLVED)

1. **OpenHands headless job contract** — **RESOLVED**
   - **Decision:** Spike and lock the one-shot env/CLI contract in plan **05-11** Task 1 (`workers/adapters/openhands.py` + `docs/ops/openhands-m4.md`): pinned `ghcr.io/openhands/openhands:1.16.0` (+ digest at pull); LiteLLM/Core base URL + job-scoped non-root credentials only; no provider API keys / no `DATABASE_URL` in job env (OWNER-PREP §8 locks 3–4). CI remains stub (`D-40`); live OH is `@pytest.mark.lan` / `UPRAVA_OH_SMOKE=1`.
   - **Closed by:** 05-11 PLAN + OWNER-PREP §8.2.

2. **Preview process model on staging** — **RESOLVED**
   - **Decision:** Phase 5 uses **nginx reverse-proxy → allocated LAN port** with a **single-process / static-or-fixture preview server** (not full compose-per-preview). Orch writes nginx upstream snippets for ports in 30000–30199; compose-based multi-service previews are **out of scope** until a later phase if needed.
   - **Closed by:** D-16 + 05-09 PLAN (preview.ts + `uprava_staging` nginx) / RESEARCH Discretion.

3. **SecretReference schema detail** — **RESOLVED**
   - **Decision (mint-receipt schema):** Alembic `0005_coding_jobs` table `core.secret_references` columns: `id` (UUID PK), `provider` (`gitlab_ce`), `uri` (Tech Spec §56 shape), `scope`, `expires_at`, `job_id` (nullable FK), `meta` JSONB holding **mint receipt id / token handle only** — **no token ciphertext / plaintext PAT in DB**. Bot root / long-lived forge secrets stay in **SOPS+age / `secrets.yml` mounts** (D-19); ephemeral Project Access Tokens are minted at job start and referenced by receipt id (plan 05-10).
   - **Closed by:** D-19 + 05-06 PLAN Task 1 + 05-10 token mint.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| SSH vm212–215 | Wave 0 wipe/provision | ✓ | hosts respond | — |
| Debian 12 on vm215 | GitLab Omnibus | ✓ | bookworm | — |
| Raw data disks | Mounts | ✓ unpartitioned | e.g. sdb 120G git | Wave 0 partition |
| Docker (dev) | Local CI containers | ✓ | 29.4.0 | — |
| Podman (dev laptop) | Local WC tests | ✗ | — | Mock WC + CI on workers; install Podman in Ansible on workers |
| ansible / ansible-playbook (dev) | Provision | ✗ | — | Install locally or run from control node; **blocker for Wave 0 from this laptop until installed** |
| Python 3.13 | Tests | ✓ | 3.13.7 | Project requires ≥3.12 |
| Node 24 (dev) | Orch build | ✓ | v24.12.0 | Donor engines allow ≥23 |
| httpx in default python | — | ✗ (need `.venv`) | — | Use project venv |
| Graphify | — | disabled | — | Out of scope (999.6) |
| GitLab CE installed | Forge | ✗ | — | Wave 0 install |
| Podman on vm212 | WC | ✗ (docker present leftover) | — | Wipe + install Podman |

**Missing dependencies with no fallback:**
- Ansible tooling on the machine that will run Wave 0 playbooks (install required before provision).
- GitLab CE / partitioned disks / renamed hostnames — must be Wave 0 deliverables.

**Missing dependencies with fallback:**
- Dev-laptop Podman → mock WC + stub adapter in CI; real Podman only on `uprava-workers`.

## Validation Architecture

> `workflow.nyquist_validation` absent in `.planning/config.json` → treat as **enabled**.

### Test Framework

| Property | Value |
|----------|-------|
| Framework | pytest ≥8.3 + pytest-asyncio ≥0.24 (existing) |
| Config file | `pyproject.toml` `[tool.pytest.ini_options]` |
| Quick run command | `pytest tests/unit -q --tb=line` |
| Full suite command | `pytest tests/unit tests/integration -q` |
| Orch unit (sidecar) | `npm test` in `orch/` (vitest) after port |
| Rego | Existing `opa eval` / docker opa pattern from Phase 4 |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| CODE-01 | Same coding path for OWNER_DIRECTED + CLIENT_DELIVERY fixtures | integration | `pytest tests/integration/test_coding_kernel.py -q -k two_types` | ❌ Wave 0 |
| CODE-02 | Stub adapter full Gateway→job FSM; OH opt-in/manual | integration + manual | `pytest … -k stub_adapter`; OH nightly | ❌ Wave 0 |
| CODE-02 | Worker/adapter never writes `tasks.status` | unit/integration | `pytest … -k no_direct_task_status` | ❌ Wave 0 |
| CODE-03 | pathGuard escape → deny | unit | `pytest tests/unit/test_path_guard.py -q` **or** orch vitest | ❌ Wave 0 |
| CODE-03 | Port TTL expiry frees port; quota deny | unit/integration | `pytest tests/unit/test_preview_allocator.py -q` | ❌ Wave 0 |
| CODE-04 | IMPLEMENTATION auto OK; acceptance merge without Approval blocked | integration | `pytest tests/integration/test_coding_merge.py -q` | ❌ Wave 0 |
| CODE-05 | Secret ref missing → fail closed; two jobs → two tokens | integration (mock GitLab) | `pytest tests/integration/test_gitlab_tokens.py -q` | ❌ Wave 0 |
| PLT-04 | Job env without DB URL; workers↛data connect fails | integration + ansible assert | `pytest … -k isolation`; firewall playbook check | ❌ Wave 0 |
| SPEC §115 | Limits + no docker.sock + cancel/orphan cleanup | integration | `pytest tests/integration/test_worker_controller.py -q` | ❌ Wave 0 |
| SPEC browser | browser.execute → report + cleanup | integration | `pytest … -k browser_job` | ❌ Wave 0 |
| COST-01 | Terminal jobs write kind=worker/infra (or skip+metric) | unit/integration | `pytest tests/unit/test_worker_pricing.py tests/integration/… -k worker_cost` | ❌ Wave 0 |
| SPEC tools | coding/browser tools not NOT_IMPLEMENTED when enabled | integration | `pytest tests/integration/test_gateway_coding.py -q` | ❌ Wave 0 |
| SPEC kill | enable_coding_workers false → deny, no container | integration | `pytest … -k coding_disabled` | ❌ Wave 0 |
| UI | Manual UAT per UI-SPEC | manual | Owner: list/status/preview/destroy/deep-link | ❌ human |

### Sampling Rate

- **Per task commit:** `pytest tests/unit -q --tb=line`
- **Per wave merge:** `pytest tests/unit tests/integration -q`
- **Phase gate:** Full suite green + LAN manual UAT checklist before `/gsd-verify-work`

### Wave 0 Gaps

- [ ] `tests/unit/test_path_guard.py` — CODE-03 (or orch vitest mirror)
- [ ] `tests/unit/test_preview_allocator.py` — TTL/quota
- [ ] `tests/unit/test_worker_pricing.py` — COST-01 rates
- [ ] `tests/integration/test_coding_kernel.py` — CODE-01/02 happy stub path
- [ ] `tests/integration/test_worker_controller.py` — leases/orphan/cancel/no sock
- [ ] `tests/integration/test_coding_merge.py` — CODE-04
- [ ] `tests/integration/test_gitlab_tokens.py` — CODE-05 mock API
- [ ] `tests/integration/test_gateway_coding.py` — tools live + kill switch
- [ ] OPA seed + `authz.rego` gateway_domain_tools entries for coding/preview/merge
- [ ] Mock GitLab fixture (respx/httpx) — no Omnibus in CI
- [ ] Framework: no new pytest install needed; optional `respx` if added → human-verify `[ASSUMED]`

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes | Owner Bearer + Agent tokens (Phase 4); WC service token; job-scoped callback token |
| V3 Session Management | partial | Short-lived GitLab Project Access Tokens; revoke on terminal |
| V4 Access Control | yes | OPA default-deny; kill flags; workers↛data firewall; pathGuard |
| V5 Input Validation | yes | Pydantic payloads on Gateway/WC; pathGuard realpath |
| V6 Cryptography | yes | SOPS+age for secret files; no plaintext in git; TLS only on EDGE (LAN HTTP OK) |

### Known Threat Patterns for coding kernel

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Sandbox escapes to host docker | Elevation | No DinD; no docker.sock; Podman rootless; seccomp/read-only rootfs (§32) |
| Path traversal out of workspace | Tampering | pathGuard realpath allowlist (D-17) |
| Shared forge credentials | Disclosure / Elevation | Ephemeral per-job tokens; bot token never in job (D-20/D-42) |
| Workers reach prod DB | Information disclosure | nftables deny + negative test (PLT-04) |
| Prompt injection alters merge policy | Elevation | Enforcement outside LLM — OPA + Approvals (Tech Spec §35) |
| Preview exposure on public EDGE | Information disclosure | LAN-only URLs; no EDGE hostname in Phase 5 |
| Cost skips hiding spend | Repudiation | Best-effort write + metrics; partial cost on orphan (D-28) |
| Idempotency double-run jobs | Tampering | Phase 4 idempotency store (D-26) |

## Project Constraints (from .cursor/rules/)

| Directive | Implication for Phase 5 |
|-----------|-------------------------|
| Commit after each significant change (`.cursor/rules/commit-after-significant-changes.mdc`) | Executor commits per plan/wave; Owner allowed commits without asking each time |
| Never commit secrets (`.env`, `secrets/variant-a/secrets.yml`) | Ansible consumes secrets locally; keep gitignored |
| Prefer `docs(…)` / `feat(…)` commit style | Research commit: `docs(05): research phase domain` |

No other `.cursor/rules/` files present. No project `.claude/skills` / `.agents/skills` found.

## Sources

### Primary (HIGH confidence)

- `.planning/phases/05-shared-coding-kernel-m4/05-CONTEXT.md`, `05-SPEC.md`, `05-OWNER-PREP.md`, `05-UI-SPEC.md`
- Codebase: `domain/tools/registry.py`, `pipeline.py`, `orchestration/langgraph/owner_directed.py`, `llm/accounting/writer.py`, `storage/db/models.py` (CostAttribution kinds), `policies/opa/uprava/authz.rego`, `infra/ansible/inventory/hosts.ini`, `apps/web/js/tool-map.js`
- Tech Spec §30–35, §56, §115; ADR-021
- Donor: `pathGuard.ts`, `live/allocator.ts`, `live/supervisor.ts`, `githost/index.ts` (ensureMergeRequest)
- SSH probe vm212/vm215 (hostname, OS, disks) 2026-09-24
- https://docs.gitlab.com/api/project_access_tokens/
- https://docs.podman.io (rootless run)
- https://github.com/OpenHands/OpenHands/releases (v1.16.0)
- https://docs.gitlab.com/install/requirements/

### Secondary (MEDIUM confidence)

- packages.gitlab.com availability for `18.7.5-ce.0` (confirm on bookworm at install)
- OpenHands agent-server image tag scheme from docs.openhands.dev

### Tertiary (LOW confidence)

- Exact OpenHands one-shot headless CLI/env for CI-less lab smoke — needs spike (A1)

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH (existing pins + official images/docs) / MEDIUM on exact Omnibus+OH patch tags at execute
- Architecture: HIGH (locked CONTEXT + verified codebase seams + donor modules)
- Pitfalls: HIGH (spec acceptance + Phase 4 lessons)

**Research date:** 2026-09-24
**Valid until:** 2026-10-24 (re-check OpenHands/GitLab pins within 7 days of Wave 0 if delayed)
