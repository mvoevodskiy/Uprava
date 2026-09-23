# Phase 5: Shared coding kernel (M4+) - Context

**Gathered:** 2026-09-22
**Status:** Ready for planning

<domain>
## Phase Boundary

Shared coding kernel on Workers/Staging trust zones: Worker Controller + sandbox (no DinD) + OpenHands + replaceable stub adapter + Node orch mechanics sidecar (after mvOrchestration re-review), preview on LAN, pathGuard/ports/TTL/quotas, browser job, MR/acceptance → Core Approvals, worker/infra COST-01, Ansible for `uprava-workers` / `uprava-staging` / `uprava-observe` / **`uprava-git` (GitLab CE)**. Task status only via Core/Gateway; coding jobs start from LangGraph. Not in this phase: Telegram/VK intake, commercial kill-scale, self-mod M6, dogfood, EDGE public preview, DinD, GitHub.com / GitFlic SaaS as coding forge.

</domain>

<spec_lock>
## Requirements (locked via SPEC.md)

**16 requirements are locked.** See `05-SPEC.md` for full requirements, boundaries, and acceptance criteria.

Downstream agents MUST read `05-SPEC.md` before planning or implementing. Requirements are not duplicated here.

**In scope (from SPEC.md):**
- Worker Controller, leases, heartbeat, orphan recovery, sandbox profiles (no DinD, no job Docker socket)
- OpenHands coding adapter + Protocol + stub replaceable adapter
- Node orch mechanics (pathGuard, ports, preview TTL/quotas, MR gates, GitLab onboarding) после re-review
- Browser job (real)
- Preview LAN-only on staging/workers
- CODE-01…05, PLT-04, Tech Spec §115 Worker DoD
- Ansible/inventory: `uprava-workers`, `uprava-staging`, `uprava-observe`, `uprava-git` (GitLab CE) + inter-host health/scrape
- COST-01 `kind=worker`/infra for coding/sandbox/preview
- LangGraph → Gateway → Worker happy path
- Minimal Owner UI: job status, preview URL, Approve merge
- Network enforce: workers ↛ data plane
- Per-principal GitLab identities (no shared agent account)

**Out of scope (from SPEC.md):**
- Telegram / VK / shop intake (CHAT-*) — Phase 6
- Autonomous commercial loop / AI Cost Ratio kill-scale — Phase 7
- Self-mod promote/rollback (Tech Spec M6)
- Dogfood Управа self-mod (backlog 999.2)
- Второй worker-host / horizontal scale workers
- Public EDGE preview hostname (LAN достаточно)
- Job-specific observe dashboards/alerts
- GitHub.com / GitFlic SaaS as Phase 5 coding forge
- Full GitLab Runner CI fleet (optional)
- DinD / Docker socket внутри job
- Messenger/SQLite orch как SoT
- Полный §110 E2E включая Telegram approve

</spec_lock>

<decisions>
## Implementation Decisions

### Worker Controller & control plane
- **D-01:** Worker Controller — **отдельный сервис на `uprava-workers`** + thin client в Core (Core не владеет Docker/Podman socket).
- **D-02:** Язык WC на Phase 5 — **Python** (один стек с Core для деплоя/тестов).
- **D-03:** Протокол Core ↔ WC — **HTTPS JSON API** (POST/GET/cancel/heartbeat/health) + mTLS или shared service token.
- **D-04:** Workers → Core — только **scoped callbacks** (job status / artifact notify) на allowlisted endpoints + job-scoped token; не полный Gateway-as-Agent с worker host.

### Sandbox & coding runtimes
- **D-05:** Container runtime на workers — **Podman rootless** (или containerd); socket/API **только у Controller**; **без DinD**; job без Docker socket.
- **D-06:** Default `network_profile` для coding — **`package_registry` + GitLab CE LAN allowlist** (`uprava-git`; расширяемый профиль).
- **D-07:** OpenHands — **per-job контейнер** на workers (образ/profile через Controller), не долгоживущий shared daemon и не на core.
- **D-08:** Stub adapter — **детерминированный fixture** на том же Gateway→Worker path: branch + dummy commit/MR metadata + job SUCCEEDED без LLM.

### Node orch (mvOrchestration)
- **D-09:** Orch sidecar — **Node service на `uprava-workers` и/или `uprava-staging`** (preview/ports ближе к staging); не на core как SoT.
- **D-10:** Стратегия порта — **sidecar + тонкие adapters** (Core/Gateway вызывает orch API для pathGuard/ports/MR helpers); orch DB/dialog **не** SoT.
- **D-11:** **Re-review mvOrchestration = Wave 0 / RESEARCH** до порта механик (обязательный артефакт; SPEC req 16). Источник: `/home/mvoevodskiy/JSProjects/mvOrchestration`.

### Jobs, FSM, artifacts
- **D-12:** SoT jobs/leases — **таблицы Postgres на Data** (`jobs` / `job_leases` / статусы); пишет Core; Worker держит runtime lease.
- **D-13:** Связь — **`job.task_run_id` + `task_id`**; одна TaskRun → 0..N jobs.
- **D-14:** Artifacts — **object store / volume через Core** (presign/scoped upload URL); не только FS на workers; GitLab MR не единственный artifact.
- **D-15:** Browser job — **Playwright + Chromium** в sandbox image.

### Preview / pathGuard / ports
- **D-16:** Preview слушает на **`uprava-staging`**: port allocator + TTL/quotas + локальный nginx/reverse-proxy на LAN IP.
- **D-17:** pathGuard — **enforce на Worker/orch workspace layer** (realpath + allowlist); Core передаёт policy; не «только prompt».
- **D-18:** Стартовые числа: **port pool** (напр. 30000–30199); **quota ≈ 3 concurrent previews per initiative**; TTL из PipelineProfile (seed 24h).

### Secrets / GitLab CE (Owner lock A 2026-09-22)
- **D-19:** Secret bootstrap — **SOPS+age / encrypted files + runtime mount** + `SecretReference` в DB (Tech Spec §55); не Vault в Phase 5; не plainenv на workers.
- **D-20:** Job получает **short-lived GitLab Project/Deploy Access Token** через trusted adapter inject (mount/env); agent не читает global store; **запрещён** shared long-lived PAT на всех агентов.
- **D-21:** MR в **GitLab CE** создаёт **trusted adapter** (Core/orch) по результату job; service user `uprava-bot` только для create project/MR; не OpenHands с admin token; не «только вручную Owner».
- **D-41:** Primary forge = **GitLab CE Omnibus** on dedicated host **`uprava-git`** (4–8c / 16GB / ≥100GB data disk); not on workers/data/staging/observe. Product `origin` on GitFlic may remain human-only until migrate.
- **D-42:** Humans = personal GitLab users; coding jobs = ephemeral tokens per Task; two concurrent jobs ⇒ distinct principals.

### Approvals / merge (HOW)
- **D-22:** Auto vs Approval-required — **OPA по `stage` + `action`** (+ risk_class): IMPLEMENTATION auto допустим; ACCEPTANCE/DELIVERY/prod merge → Owner Approval (как SPEC).
- **D-23:** Новые Gateway tools **`coding.merge.request` / `coding.merge.execute`** (+ Approval entity); не слепой reuse §22; не отдельная таблица вне Approvals.

### LangGraph / Gateway tools
- **D-24:** Coding graph nodes в Phase 5 — **OWNER_DIRECTED + CLIENT_DELIVERY**; остальные типы: те же tools, graph explicit unsupported/4xx.
- **D-25:** Минимальный tool set: `coding.execute`, `coding.job.get` / `coding.job.cancel`, `browser.execute`, `preview.create` / `get` / `destroy`, `coding.merge.request` / `execute` (+ Secret/ref helpers по необходимости).
- **D-26:** `coding.execute` idempotency — **как Phase 4 writes** (same key+payload → prior job id; conflict → 409).

### Cost
- **D-27:** Worker/infra rates — **YAML** (паритет model prices); per-minute CPU/RAM class и/или flat per-job; writer на terminal states.
- **D-28:** Failed/orphan jobs — **писать partial cost** (elapsed × rate) с meta `terminal_status`.

### Network / Ansible / observe
- **D-29:** workers↛data — **Ansible nftables/firewall + негативный тест коннекта**; VLAN желателен, но не обязательный blocker Phase 5.
- **D-30:** Observe минимум — **Prometheus + Grafana + node/cadvisor exporters**; Loki optional; Langfuse только если уже тянется с core traces; без job-specific alerts.
- **D-31:** Порядок provision: **inventory+firewall+base → git (GitLab CE) → workers (WC) → staging (preview) → observe (scrape)**.
- **D-32:** Host sizing: workers 14c/16GB/160GB; staging 6c/8GB/50GB; observe 4c/6GB/50GB; **git 4–8c/16GB/≥100GB**.

### Owner UI
- **D-33:** Новая страница **`/ui/coding.html` (Jobs)** + deep-link Approve на существующие Approvals; через `gateway.js`.
- **D-34:** UI показывает **LAN preview URL + TTL countdown** + кнопка Destroy preview; не iframe auto-open.
- **D-35:** i18n — только словари **`ru.json`** (паттерн Phase 3/4).
- **D-36:** Перед UI-планом — **короткий UI-SPEC** (паритет Phase 3/4).

### Quotas / timing
- **D-37:** Heartbeat **30s**; orphan после **~3 missed (~90s)**; default coding **wall_time 30min** (profile override).
- **D-38:** Max concurrent coding jobs на workers — **жёсткий cap 2–4** + queue/deny сверх.

### Testing
- **D-39:** Integration: **CI с testcontainers/podman + mock GitLab API**; real workers — nightly/manual на LAN against `uprava-git`.
- **D-40:** Stub adapter **обязателен в CI**; OpenHands smoke — на lab workers / opt-in, не обязательно каждый PR.

### Claude's Discretion
- Точные имена таблиц/миграций Alembic, выбор Podman vs containerd при равной совместимости с Ansible, точный port pool start/end если 30000–30199 занят, формат artifact blob store (S3-compatible vs local volume API) — усмотрение researcher/planner в рамках D-05/D-14/D-18.
- mTLS vs shared service token для Core↔WC — выбрать по простоте Variant A LAN; оба допустимы по D-03.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Locked phase requirements
- `.planning/phases/05-shared-coding-kernel-m4/05-SPEC.md` — Locked requirements — MUST read before planning
- `.planning/REQUIREMENTS.md` — CODE-01…05, PLT-04
- `.planning/ROADMAP.md` — Phase 5 goal / position

### Architecture & ADRs
- `docs/adr/021-initiative-modes-coding-kernel.md` — shared kernel; runtime ≠ SoT; orch mechanics under Gateway/workers
- `docs/adr/012-five-vps-topology.md` — core/data/staging/workers/observe
- `spec/Uprava_TECHNICAL_SPEC_v0.2.md` §3 hosts, §5–6 trust/network matrix, §29–31 jobs/WC/sandbox, §54–56 secrets, §69–70 coding, §115 Worker DoD, M4 checklist
- `spec/Uprava_v0.2_Bootstrap_Specification.md` § coding kernel / preview / cost
- `.planning/research/SUMMARY-initiative-modes.md` — orch as execution layer (re-review supersedes dated inventory)

### Prior phase patterns (carry forward)
- `.planning/phases/04-runtime-gateway-m2-m3/04-CONTEXT.md` — Gateway `/v1/gateway/execute`, idempotency, Agent credentials, LangGraph not-SoT, YAML prices, gateway.js
- `.planning/phases/04-runtime-gateway-m2-m3/04-SPEC.md` — coding tools were NOT_IMPLEMENTED; Task.status only Core/Gateway
- `.planning/phases/02-governance-kernel-m1/02-CONTEXT.md` — OPA default-deny, Approvals SoT

### External donor (re-review required)
- `/home/mvoevodskiy/JSProjects/mvOrchestration` — pathGuard, ports/live, workspaces, GitFlic MR, secrets (Wave 0 re-review before port)

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `domain/tools/registry.py` + stub `coding.execute` — заменить NOT_IMPLEMENTED на live executors
- `orchestration/langgraph/owner_directed.py` + `orchestration/runtime/service.py` — добавить coding nodes / Gateway calls
- `apps/web/js/gateway.js` + Approvals UI — deep-link паттерн для merge Approve
- `llm` cost writer / YAML prices — образец для worker/infra rates
- Ansible roles `uprava_core` / `uprava_data` + kill flags `DISABLE_WORKERS` / `ENABLE_CODING_WORKERS`
- PipelineProfile seed: `coding_kernel: shared`, `preview.ttl_hours: 24`

### Established Patterns
- Gateway-only domain side effects + OPA + idempotency (Phase 4)
- Runtime never writes `Task.status` directly (D-19 Phase 4)
- Best-effort cost write (model); extend to worker/infra with partial on failure
- Owner UI: static HTML + `ru.json` + gatewayExecute

### Integration Points
- `POST /v1/gateway/execute` — coding/browser/preview/merge tools
- LangGraph OWNER_DIRECTED (+ CLIENT_DELIVERY) → coding.execute
- New WC HTTP API on workers; callbacks to Core allowlist
- Inventory extension: workers, staging, observe hosts
- `workers/` package currently empty (`.gitkeep` only)

</code_context>

<specifics>
## Specific Ideas

- Рекомендованный пакет из discuss-batch принят **целиком** (все ★ / ответы 1C–39A).
- Port pool example **30000–30199**, preview quota **~3/initiative**, concurrency coding jobs **2–4**, heartbeat **30s** / orphan **~90s**, wall **30min**.
- UI page name preference: `/ui/coding.html` (Jobs).
- Donor path explicit: `/home/mvoevodskiy/JSProjects/mvOrchestration`.
- **Hosts LOCKED (Owner 2026-09-22):** vm212=`uprava-workers` `192.168.33.212`; vm213=`uprava-staging` `192.168.33.213`; vm214=`uprava-observe` `192.168.33.214`; clones → wipe+rename+greenfield; disk grow on 210–214. See `05-OWNER-PREP.md`.
- **Prep batch LOCKED 2026-09-24:** Wave 0 infra only; artifacts on core volume (S3 later OK); provisional worker rates YAML; OH pinned image + LiteLLM; WC token; Omnibus GitLab; LAN HTTP; wipe 212–215 authorized; fixtures by executor; Prom/Grafana. GitLab root password = agent-generated in `secrets/variant-a/secrets.yml` (`gitlab_root_password`); Owner rotates later. See `05-OWNER-PREP.md` §8.
- **LAN access:** Owner tunnel — sufficient for preview UAT.
- Package egress: defaults (PyPI/npm/Ubuntu) + LAN GitLab until Owner tightens.

</specifics>

<deferred>
## Deferred Ideas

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

</deferred>
---

*Phase: 05-shared-coding-kernel-m4*
*Context gathered: 2026-09-22*
*Next step: /gsd:plan-phase 5 — research + plans from locked SPEC + CONTEXT*
