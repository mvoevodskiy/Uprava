---
gsd_state_version: 1.0
milestone: v1.0
milestone_name: milestone
status: Phase 7 execute complete — human UAT required
last_updated: "2026-09-25T20:15:00.000Z"
progress:
  total_phases: 12
  completed_phases: 7
  total_plans: 67
  completed_plans: 67
  percent: 100
---

# STATE — Управа

## Status

Phase 1 Variant A **deployed including EDGE** (2026-09-11; renamed 2026-09-17): LAN hosts `uprava-core` / `uprava-data`. Public HTTPS still via legacy `https://uklad-dev.mp.aaa0.ru` until Owner applies [`infra/edge/CUTOVER.md`](../infra/edge/CUTOVER.md) (`uprava-dev.mp.aaa0.ru`). `/version` → `"service":"uprava"`.

**Phase 2 complete** — plans 02-01..02-08 executed (OPA + Approvals + Ansible wiring + startup seed/sync).

**Phase 3 complete** (2026-09-21) — Initiative domain + Owner UI; automated 3/3 + human UAT 2/2 pass (`03-HUMAN-UAT.md`).

**Phase 4 complete** (2026-09-22) — Runtime & Gateway (M2–M3); plans 04-01..04-12; Nyquist green; human UAT 6/6 (`04-UAT.md`); `04-VERIFICATION.md` status passed. Gap closure 04-11/04-12 included.

**Phase 5 discuss complete** (2026-09-22) — SPEC 16 req + CONTEXT D-01..D-40 (all recommended batch answers).

**Phase 5 UI-SPEC approved** (2026-09-22) — `/ui/coding.html` (Задания); 6/6 dimensions PASS.

**Phase 5 planned** (2026-09-24) — 15 plans (05-01..05-15) in 11 waves; research + plan-check passed; D-01..D-42 covered.

**Phase 5 execute complete** (2026-09-24) — plans 05-01..05-15; Nyquist green (`nyquist_compliant: true`; 141 passed / 3 deselected lan|oh_smoke); GitLab CE + ephemeral tokens/MR; Podman/nginx/observe; WC+stub+OH+browser; D-14 artifacts; Gateway CODING_EXECUTORS + preview.* + merge.* + OPA stage gates; orch pathGuard/ports/TTL; worker COST-01; LangGraph coding OWNER_DIRECTED+CLIENT_DELIVERY; Owner `/ui/coding.html` UAT approved; Alembic `0005_coding_jobs` at head.

**Phase 6 planned** (2026-09-24) — 11 plans (06-01..06-11) in 11 waves; RESEARCH + PATTERNS + VALIDATION; plan-check passed; D-01..D-20 + CHAT-01/02/03 covered.

**Phase 6 execute complete** (2026-09-24) — plans 06-01..**06-11**; Nyquist green (`nyquist_compliant: true`; 187 passed / 4 deselected lan); TG+VK parity CHAT-01/02/03; backlog **999.1 closed/absorbed**; Owner UI Channels + CEO Chat; Alembic `0006_channels_m5` at head.

**Phase 6 verified** (2026-09-24/25) — `06-VERIFICATION.md` status **passed**; human UAT 2/2 (`06-HUMAN-UAT.md`); Owner `Принял`. Live TG bind + CEO Chat on EDGE; long-poll bridge ops note for Telegram→EDGE timeout.

**Phase 7 execute complete** (2026-09-25) — plans 07-01..**07-13** (13/13); Nyquist green (`nyquist_compliant: true`); PSP **T-Bank**; §29 commercial orch + payments/ledger/webhook + §16 sales + Ratio/stop-loss/proposals + Finance UI + dogfood path; 999.2 absorbed; Alembic `0007_commercial_loop` at head. `07-VERIFICATION.md` status **human_needed** (18/18 CI truths); `07-HUMAN-UAT.md` 7 pending; `07-REVIEW.md` advisory issues (CR-01 Token bool stringify — fix before live webhook UAT).

## Now

- Next: Owner human UAT Phase 7 (`07-HUMAN-UAT.md`) — live T-Bank dual payment, kills, TG+VK outbound, Finance visual, dogfood MR table; then `Принял` / `/gsd-verify-work 7`
- Before live payments: fill `tbank_*` secrets; consider `/gsd-code-review 7 --fix` (CR-01/02/03)
- Active roadmap phases 0–7 executed; remaining = backlog 999.3–999.7
- Ops follow-up (non-blocking): Telegram→EDGE inbound timeout — long-poll bridge on core until network fixed; then restore setWebhook
- Optional: off-box encrypted backup destination

## Blocked

- Phase 7 verification **not passed** until Owner completes `07-HUMAN-UAT.md` (live money / outbound / dogfood MR)

## Decisions log (recent)

| Date | Decision |
|------|----------|
| 2026-09-25 | Phase 7 execute: 13/13 plans; VERIFICATION human_needed (7 UAT); REVIEW advisory CR-01..03 |
| 2026-09-25 | Phase 7 PSP amendment: Tochka → **T-Bank**; secrets `tbank_*`; webhook `/v1/webhooks/payments/tbank` |
| 2026-09-25 | Phase 7 planned: 12 plans / 8 waves; T-Bank sandbox; payments-m7 secrets keys |
| 2026-09-25 | Phase 7 planned: 13 plans (07-01..07-13); plan-check passed; sandbox T-Bank; secrets keys empty for Owner |
| 2026-09-25 | Phase 7 UI-SPEC approved: finance.html; checker 6/6 (1 non-blocking copy FLAG fixed) |
| 2026-09-25 | Phase 7 discuss: D-01..D-32 — T-Bank payments; commercial orch+subgraphs; §16 Protocol extend; Ratio from confirmed payments; hard-block stop-loss; Finance UI-SPEC; dogfood via commercial loop |
| 2026-09-25 | Phase 6 human UAT accepted (Принял); VERIFICATION passed; next Phase 7 plan |
| 2026-09-24 | 06 UAT ops: Telegram→EDGE Connection timed out → long-poll bridge on core until network fix |
| 2026-09-24 | CEO Chat: honor explicit enable_coding=false; auto-issue AgentCredential; await graph for reply |
| 2026-09-24 | 06-11: Wave 0 messenger smoke → UPRAVA_MESSENGER_SMOKE=1 opt-in (D-20); getMe/groups.getById live path |
| 2026-09-24 | 06-11: backlog 999.1 closed/absorbed by Phase 6 TG+VK parity; VALIDATION nyquist_compliant true |
| 2026-09-24 | 06-10: Channel bound badge = active allowlist peers; kill from Gateway flags; no kill toggles in UI |
| 2026-09-24 | 06-10: CEO Chat send runtime.start then resume on conflict; textContent only; never LiteLLM from UI |
| 2026-09-24 | 06-09: CEO Chat send via runtime.start\|resume + ceo_chat meta; list via ceo_chat.message.list; no LiteLLM from UI |
| 2026-09-24 | 06-09: fail-closed agent bootstrap — prefer credentialed role=ceo; seed uprava-ceo; deny if unconfigured |
| 2026-09-24 | 06-08: resolve alerts in resolve_approve/reject; Core lifespan brief tick is SoT (not systemd) |
| 2026-09-24 | 06-08: default brief slots 09:00+18:00 Europe/Moscow; key brief.daily:{date}:{slot_index} |
| 2026-09-24 | 06-07: wiz: callback prefix for shop wizard (separate from approval HMAC) |
| 2026-09-24 | 06-07: confirm uses Gateway initiative.create only; no task.create on messenger intake |
| 2026-09-24 | 06-06: notify uses CHANNELS_EXECUTORS directly (no nested gateway_execute) to avoid R2 recursion |
| 2026-09-24 | 06-06: messenger callbacks → gateway_execute_side_effect Owner; conflict → D-05 RU + deep-link |
| 2026-09-24 | 06-06: channel.approval.alert enqueue + send completed in 06-08 |
| 2026-09-24 | 06-05: mapped a:{urlsafe} callback_data + HMAC row (≤64 bytes; Pitfall 1) |
| 2026-09-24 | 06-05: pending bind in channel_dialog_sessions await_bind; bind_link registers hash |
| 2026-09-24 | 06-04: dedicated hard_kill disable_telegram/vk + EXTERNAL_WRITE_TOOLS for messenger sends |
| 2026-09-24 | 06-04: Agent caps exclude telegram.send/vk.send by default (Pitfall 5); CHAT-03 Gateway path closed |
| 2026-09-24 | 06-03: SendReceipt.raw strips token-bearing data; TG returns message_id+chat only |
| 2026-09-24 | 06-03: VK answer_callback no-op without user_id/peer_id — domain supplies full event answer later |
| 2026-09-24 | 06-03: Empty integrations/telegram/ kept as README redirect; CHAT-01/03 stay open until Gateway+webhooks |
| 2026-09-24 | 06-02: disable_telegram/disable_vk default True (safe); CI flips via env; PolicyService in 06-04 |
| 2026-09-24 | 06-02: channel_settings key=default seeded Europe/Moscow + secret_store URIs (no plaintext in DB) |
| 2026-09-24 | 06-02: CHAT-01/03 stay open — schema/Settings foundation only |
| 2026-09-24 | 06-01: Wave 0 stubs only — no production messenger modules; nyquist_compliant false until 06-11 |
| 2026-09-24 | 06-01: CHAT-01/02/03 stay open until impl plans unskip green |
| 2026-09-24 | 06-01: Optional smoke = UPRAVA_MESSENGER_SMOKE=1 + existing lan marker (no new marker) |
| 2026-09-24 | Phase 6 planned: 11 plans / 11 waves; Open Questions RESOLVED (Settings URI; lifespan brief; fail-closed CEO); CHAT-01/02/03 + D-01..D-20 |
| 2026-09-24 | Phase 6 UI-SPEC approved: channels.html + ceo-chat.html; visual parity Phase 3–5; CTA verb+noun after checker FLAG |
| 2026-09-24 | Phase 6 discuss: D-01..D-20 — channels Protocol+Core webhooks; HMAC callbacks; telegram.send+vk.send; Postgres wizard sessions; brief 2×/day configurable; CEO Chat via Gateway/Runtime; channels.html+ceo-chat.html+UI-SPEC; per-channel kill; CI mocks+opt-in smoke |
| 2026-09-24 | 05-15: Nyquist signed — 141 passed / 3 deselected; lan/oh_smoke excluded from CI claim |
| 2026-09-24 | 05-15: Restored payload task_id parse for non-merge Approvals; merge.* still None (T-05-SOT) |
| 2026-09-24 | 05-15: Wave 0 stubs already gone; Task 1 verify-only |
| 2026-09-24 | 05-13: Coding node gated by enable_coding (metadata/settings); skip when off |
| 2026-09-24 | 05-13: CLIENT_DELIVERY thin wrapper over shared OWNER_DIRECTED coding graph (CODE-01) |
| 2026-09-24 | 05-13: Unsupported runtime.start → AUTONOMOUS_COMMERCIAL (CLIENT_DELIVERY supported) |
| 2026-09-24 | 05-12: Merge Approvals coding.merge.* without Task FSM link (T-05-SOT) |
| 2026-09-24 | 05-12: OPA stage gates — IMPLEMENTATION auto; ACCEPTANCE/DELIVERY/prod approval_required |
| 2026-09-24 | 05-12: Worker COST-01 record_worker_cost best-effort YAML rates; skip on missing |
| 2026-09-24 | 05-10: Prefer httpx.MockTransport over respx for GitLab CI mocks |
| 2026-09-24 | 05-10: Bot PAT Core-only (`gitlab_bot_token`); job env `GITLAB_TOKEN` only (D-20/D-42) |
| 2026-09-24 | 05-10: MR ensure on `coding.execute` mr=true; merge gate deferred to 05-12 |
| 2026-09-24 | 05-11: OH as per-job container (no docker.sock); headless `--override-with-envs` + LiteLLM-only env (D-07/D-40) |
| 2026-09-24 | 05-11: Browser CI MockRuntime + about:blank report; Playwright pin `v1.48.0-jammy` (D-15) |
| 2026-09-24 | 05-09: Orch sidecar on uprava-staging only; Core orch_base_url → 192.168.33.213:9090 (D-09) |
| 2026-09-24 | 05-09: pathGuard on workers Python + orch HTTP (D-17); Owner approved fastify+zod |
| 2026-09-24 | 05-08: Stub completes Core Job SUCCEEDED in-process after WC create; meta.wc_job_id for cancel |
| 2026-09-24 | 05-08: Deploy must --force-recreate opa after coding gateway_domain_tools seed (04-12) |
| 2026-09-24 | 05-07: WC_RUNTIME=mock for CI; D-38 cap=3 → HTTP 429 |
| 2026-09-24 | 05-07: D-06 enforced in profile loader (package_registry + uprava-git) |
| 2026-09-24 | 05-07: ARTIFACTS_ROOT local volume + stub uploads via /v1/artifacts/presign |
| 2026-09-24 | 05-05: Podman rootless on workers; Docker daemon disabled for jobs (D-05) |
| 2026-09-24 | 05-05: Grafana via Docker (apt.grafana.com 403 from LAN VMs) |
| 2026-09-24 | 05-05: git node_exporter on :9101 (Omnibus owns 127.0.0.1:9100) |
| 2026-09-24 | 05-04: Pin gitlab-ce=18.7.5-ce.0 on bookworm; EXTERNAL_URL http://192.168.33.215 |
| 2026-09-24 | 05-04: /-/health localhost-only; LAN GitLabCeClient falls back to / |
| 2026-09-24 | 05-04: Fixtures/uprava-bot PAT deferred to 05-10 (no shared job PAT) |
| 2026-09-24 | 05-06: Job status enum QUEUED\|RUNNING\|SUCCEEDED\|FAILED\|CANCELLED\|ORPHANED via CHECK |
| 2026-09-24 | 05-06: secret_references mint-receipt only — no PAT plaintext/ciphertext (D-19) |
| 2026-09-24 | 05-06: worker_prices provisional coding=50/min browser=80/min preview=20/hour |
| 2026-09-24 | 05-03: WC listen port = 8443 (nft Core↔workers allow) |
| 2026-09-24 | 05-03: Firewall = inet `uprava` table + systemd (coexist Docker NAT) |
| 2026-09-24 | 05-03: PLT-04 DROP workers\|staging→data:5432/6379 enforced + CI/lan tests |
| 2026-09-24 | 05-02: Core mount `/var/lib/uprava`; data `/var/lib/uprava-data` (preserve live `/opt/uprava` + Docker volumes) |
| 2026-09-24 | 05-02: Force mkfs when clone data UUID collides with root; wipe only vm212–215 |
| 2026-09-24 | 05-02: PLT-04 stayed open after hosts prep — closed in 05-03 |
| 2026-09-24 | 05-01: Wave 0 stubs only — no production coding modules; nyquist_compliant false until 05-15 |
| 2026-09-24 | 05-01: CODE-01..05 / PLT-04 stay open until impl plans unskip green |
| 2026-09-24 | Phase 5 planned: 15 plans / 11 waves; RESEARCH Open Questions RESOLVED; D-14 artifact API in 05-07; UI/Nyquist split 05-14/05-15 |
| 2026-09-24 | Phase 5 prep §8 locked: Wave 0 infra; core artifacts; provisional worker rates; OH+LiteLLM; wipe 212–215; LAN HTTP |
| 2026-09-22 | Phase 5 forge lock **A**: GitLab CE self-hosted primary (`uprava-git`); supersedes discuss GitFlic-only; SPEC 17 req; D-41/D-42 |
| 2026-09-22 | Phase 5 discuss: D-01..D-40 — WC Python on workers; Podman no DinD; OpenHands per-job; orch sidecar; jobs in Postgres; preview on staging LAN; SOPS+GitFlic; OPA stage gates; OWNER_DIRECTED+CLIENT_DELIVERY graphs; YAML worker cost; stub in CI |
| 2026-09-22 | Phase 5 SPEC: 16 requirements (full M4 DoD + CODE-01..05 + PLT-04 + 3 hosts) |
| 2026-09-21 | 04-12: Ansible force-recreates opa (not api) after policies rsync so in-memory Rego reloads (Gap A) |
| 2026-09-21 | 04-12: Real Rego pytest via opa eval or docker opa:1.20.2; skip only if both missing |
| 2026-09-21 | 04-11: no auto-clear on deny — Owner clicks «Сменить токен»; no /login (per-page #token-gate) |
| 2026-09-21 | 04-11: changeTokenHint — paste Owner API token, not agent credential |
| 2026-09-21 | 04-09: §22 allow-path side effect = auditable `section22.executed` (parity with M1 PEP allow) |
| 2026-09-21 | 04-09: Post-approve execute uses `approved_approval_id` (OPA may still report approval_required) |
| 2026-09-21 | 04-09: OWNER_DIRECTED §22 three nodes so Approval id is checkpointed before interrupt (Pitfall 6) |
| 2026-09-21 | 04-07: in-process Agent subject after active credential check (no plaintext at rest) for Runtime→Gateway (D-14) |
| 2026-09-21 | 04-07: Task.status only via Gateway task.transition; cancel updates TaskRun/inspect only (D-19) |
| 2026-09-21 | 04-08: Owner UI domain ops via gatewayExecute only; deep-link `/ui/approvals.html?id=` (D-09..D-12) |
| 2026-09-21 | 04-08: `policy.list` + `agent.credential.list` R0 so Policies/Agents work after REST 410 |
| 2026-09-21 | 04-06: Floor amount_minor `(in*rate+out*rate)//1000`; bare aliases → `custom_llm_provider=openai` |
| 2026-09-21 | 04-06: COST-01 best-effort — skip metric on no price; writer fail ≠ model fail (D-26) |
| 2026-09-21 | 04-05: D-14 per-Agent FK; Runtime (04-07) uses Task agent credential — not shared token |
| 2026-09-21 | 04-05: Identity = Owner Bearer exact match first, else active Agent token_hash (D-16) |
| 2026-09-21 | 04-05: Agent caps exclude credential/policy tools; OPA agent_gateway when tool∈caps (D-22) |
| 2026-09-21 | 04-10: Domain tools via OPA tool_id+risk+subject; hard 410 on retired Owner JSON (D-21/D-35); PLT-03 closed |
| 2026-09-21 | 04-10: Health/ops stay direct; project.create still Core-seeded in tests until Gateway tool exists |
| 2026-09-21 | 04-04: Domain/approvals/policies executors wrap Core SoT; registry live; OPA/410 deferred to 04-10 |
| 2026-09-21 | 04-04: validation/not_found via deny+code; ConflictError → conflict status |
| 2026-09-21 | 04-03: Gateway PEP live (`POST /v1/gateway/execute` + evaluate_tool + idempotency + D-28 lifespan purge); PLT-03 kept open until 410/domain waves |
| 2026-09-21 | 04-03: Smoke tools `gateway.echo` / `gateway.echo_write` for pipeline/idempotency tests |
| 2026-09-21 | 04-02: Owner approved PyPI pins; PyYAML transitive; in-process libs only (D-05/D-07/D-08); token_hash only (D-13) |
| 2026-09-21 | 04-01: Wave 0 stubs only — no Gateway/Runtime production modules; nyquist_compliant false until 04-09 |
| 2026-09-21 | Phase 4 execute complete: 10/10 SUMMARY; Nyquist 87 passed; next verifier + UAT |
| 2026-09-21 | Phase 4 planned: 10 plans (04-01..04-10), plan-check passed; execute next |
| 2026-09-21 | Phase 4 UI-SPEC approved (gateway.js + Agents credentials; extend Phase 3 visual language) |
| 2026-09-21 | Phase 4 discuss: `/v1/gateway/execute`, in-process Gateway/Runtime/LiteLLM, gateway.js UI, opaque Agent tokens, async start + PG checkpoint (D-01..D-37) |
| 2026-09-21 | Phase 3 UAT pass; pagination/filter → backlog 999.4 |
| 2026-09-21 | Owner UI: 1:1 project link with confirm; costs list below form; list newest-first |
| 2026-09-19 | 03-06: Task 1 no-op — Wave 0 stubs already unskipped/green in 03-03..03-05 |
| 2026-09-19 | 03-06: M0 outbox test drains batches until published==0 (shared DB backlog) |
| 2026-09-19 | 03-05: GET /pipeline-profiles for Owner profile select (D-07) |
| 2026-09-19 | 03-05: Owner UI money rubles→minor; textContent for XSS (T-03-05) |
| 2026-09-19 | 03-04: link+economics PATCH on initiatives router (low api.py churn) |
| 2026-09-19 | 03-04: non-CLIENT_DELIVERY economics PATCH returns HTTP 400 |
| 2026-09-19 | 03-04: commercial GET always delegates to commercial_ai_cost_aggregate |
| 2026-09-19 | 03-03: spent_minor never incremented on cost create — attributions SoT |
| 2026-09-19 | 03-03: commercial aggregate filters solely via COMMERCIAL_TYPES; ratio=None |
| 2026-09-19 | 03-03: materialize_profile_stages pure helper; assign does DELETE+INSERT |
| 2026-09-19 | 03-02: spent_minor default 0 only — cost_attributions SoT (no dual-write) |
| 2026-09-19 | 03-02: seed embeds §15A/§15B + stages[]; insert-missing only |
| 2026-09-19 | 03-02: PipelineProfile lifespan seed soft-fails independently of §22/OPA |
| 2026-09-19 | 03-01: Wave 0 Nyquist stubs only; INIT/COST requirements stay open until impl waves |
| 2026-09-19 | Commit after each significant change — `.cursor/rules/commit-after-significant-changes.mdc`; overrides ask-before-commit for this project |
| 2026-09-19 | Phase 3 planned: 03-01..03-06 waves 0–5; D-04/D-07/D-08 cited; Nyquist fail-closed verifies |
| 2026-09-19 | Phase 3 discuss: economics on Project; profile JSONB+stages; commercial GET+exclusion; UI i18n dictionaries only; CLIENT_DELIVERY auto-Project |
| 2026-09-19 | Interaction language locked: Owner ↔ агенты/GSD только на русском (`response_language: ru`; PROJECT.md Constraints) |
| 2026-09-18 | 02-08: Startup OPA sync soft-fails like promote/revoke — DB SoT; never fail-open |
| 2026-09-18 | 02-08: Ansible OPA_URL + `up -d api opa`; compose opa left as 02-03 |
| 2026-09-18 | 02-07: Always-allow unchecked checkbox only after Approve; sessionStorage Bearer; StaticFiles at /ui |
| 2026-09-18 | 02-06: M1 PEP = POST /actions/request only; M0 CRUD without OPA (Open Q1 RESOLVED) |
| 2026-09-18 | 02-06: opa_unavailable → HTTP 403 + opa.unavailable audit/outbox |
| 2026-09-18 | 02-06: approval_required MockTransport allow=true (Rego parity) |
| 2026-09-18 | 02-05: Seed upsert inserts missing §22 rows only; does not overwrite promoted scopes |
| 2026-09-18 | 02-05: ConflictError for stale approval version (routes map to 409) |
| 2026-09-18 | 02-05: Task FSM mirror inline in Approval txn (avoid nested transition_task commit) |
| 2026-09-18 | 02-04: Decision.error = opa_unavailable\|opa_undefined\|hard_kill (plan interfaces over RESEARCH `_error`) |
| 2026-09-18 | 02-04: Core hard-kill tool classes mirror authz.rego; kill_flags always in OPA input |
| 2026-09-18 | 02-04: capabilities_for_actor maps owner\|manager\|cfo → §44 Owner stub (D-07/D-08) |
| 2026-09-18 | 02-03: approval_required → allow=true + approval_required=true (Core gate; Approval SoT) |
| 2026-09-18 | 02-03: OPA kill_flags map Settings.disable_* to §22 classes (D-04); no host publish :8181 |
| 2026-09-18 | 02-02: RESEARCH DDL exact — governance SoT + core.approvals expires_at/version; scope `{}` ≠ wildcard |
| 2026-09-18 | 02-01: Wave 0 stubs stay skipped; opa_mock_transport modes allow/approval/deny/500/no_result; nyquist_compliant false until unskip+green |
| 2026-09-18 | Phase 2: OPA separate service + HTTP; DB matrix/policy_versions SoT; Approval API+Web UI; §22 full; health/read non-protected |
| 2026-09-17 | Full rename Уклад→Управа: hosts, `/opt/uprava`, DB, GitFlic `mvoevodskiy/uprava` |
| 2026-09-10 | vm210→uprava-core (192.168.33.210), vm211→uprava-data (192.168.33.211) |
| 2026-09-10 | API LAN-only `:8000`; no EDGE in this pass |
| 2026-09-10 | On-box backup+restore-test on data; off-box encrypted storage still TODO |
| 2026-09-09 | Four product modes; external clients own or pipeline-found; one coding kernel; always track dev cost; P&L isolation kept |
| 2026-09-09 | ADR-021 accepted |

## Open questions

- Whether CLIENT_DELIVERY is always separate Initiative vs stage-only under AUTONOMOUS (both allowed; default TBD per case)
- Prefer OpenHands-first vs Node orch-sidecar — resolved Phase 5 discuss: OpenHands full path + Node orch sidecar after re-review (D-07..D-11)
- ~~GitFlic only vs self-hosted GitLab~~ — resolved Owner lock **A** (2026-09-22): GitLab CE on `uprava-git`

## Performance Metrics

| Phase | Plan | Duration | Tasks | Files |
|-------|------|----------|-------|-------|
| Phase 06 P11 | 11min | 2 tasks | 4 files |
| Phase 06 P06 | 9min | 2 tasks | 6 files |
| Phase 06 P03 | 3min | 2 tasks | 7 files |
| Phase 06 P02 | 4min | 2 tasks | 7 files |
| Phase 06 P01 | 2min | 2 tasks | 12 files |
| 04 | 12 | 3min | 2 | 3 |
| 04 | 11 | 2min | 2 | 6 |
| 04 | 09 | 16min | 2 | 11 |
| 04 | 07 | 10min | 2 | 11 |
| 04 | 08 | 7min | 2 | 20 |
| 04 | 06 | 5min | 2 | 6 |
| 04 | 05 | 5min | 2 | 9 |
| 04 | 10 | 8min | 2 | 15 |
| 04 | 04 | 4min | 1 | 5 |
| 04 | 03 | 6min | 2 | 14 |
| 04 | 02 | 4min | 3 | 6 |
| 04 | 01 | 15min | 2 | 6 |
| 03 | 06 | 3min | 2 | 2 |
| 03 | 05 | 4min | 2 | 13 |
| 03 | 04 | 5min | 2 | 7 |
| 03 | 03 | 3min | 2 | 6 |
| 03 | 02 | 4min | 3 | 7 |
| 03 | 01 | 2min | 2 | 6 |
| 02 | 08 | 2min | 2 | 4 |
| 02 | 07 | 9min | 3 | 7 |
| 02 | 06 | 5 min | 2 | 9 |
| 02 | 05 | 3min | 2 | 10 |
| Phase 04 P07 | 10min | 2 tasks | 11 files |
| Phase 05 P01 | 4min | 2 tasks | 9 files |
| Phase 05 P02 | 40min | 3 tasks | 7 files |
| Phase 05 P03 | 18min | 2 tasks | 17 files |
| Phase 05 P06 | 4min | 2 tasks | 7 files |
| Phase 05 P04 | 45min | 3 tasks | 11 files |
| Phase 05 P05 | 35min | 2 tasks | 26 files |
| Phase 05 P07 | 98min | 3 tasks | 25 files |
| Phase 05 P08 | 6min | 2 tasks | 8 files |
| Phase 05 P09 | 10min | 3 tasks | 28 files |
| Phase 05 P11 | 7min | 2 tasks | 14 files |
| Phase 05 P10 | 9min | 2 tasks | 12 files |
| Phase 05 P12 | 11min | 2 tasks | 14 files |
| Phase 05 P13 | 13min | 2 tasks | 5 files |
| Phase 05 P14 | ~120min | 2 tasks | 12+ files |
| Phase 05 P15 | 4min | 2 tasks | 2 files |
| Phase 06 P03 | 3min | 2 tasks | 7 files |
| Phase 06 P04 | 5min | 2 tasks | 9 files |
| Phase 06 P05 | 6min | 2 tasks | 10 files |
| Phase 06 P07 | 7min | 2 tasks | 4 files |
| Phase 06 P08 | 9min | 2 tasks | 12 files |
| Phase 06 P09 | 7min | 2 tasks | 7 files |
| Phase 06 P10 | 4min | 2 tasks | 14 files |
