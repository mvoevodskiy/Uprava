---
status: diagnosed
trigger: "UAT Gap A (tests 4+6) Owner Bearer → OPA deny on agents/approvals; Gap B (test 2) no discoverable login / stale token shows deny"
created: 2026-09-21T21:14:00Z
updated: 2026-09-21T21:30:00Z
symptoms_prefilled: true
goal: find_root_cause_only
---

## Current Focus

hypothesis: CONFIRMED (dual root cause) — see Resolution
test: code+compose+identity+UI path analysis; capabilities probe; git history of owner_gateway_domain_allow
expecting: Gap A = live authz deny for authenticated subject (stale OPA Rego and/or non-owner principal); Gap B = token-gate hidden whenever sessionStorage has any token
next_action: none — diagnosis complete; recommend ops verify + UX fix

## Symptoms

expected: |
  Gap A: Owner with valid Bearer can load agents.list / approval.list via Gateway without OPA deny.
  Gap B: Discoverable Owner auth entry (token gate visible when unauthenticated).
actual: |
  Gap A: After correct Owner token, UI shows RU «Действие запрещено политикой…»; no list/forms. Agents page also failed to load list earlier («Не удалось загрузить агентов…»).
  Gap B: User said no login page; later found token-gate after clearing storage. With stale/wrong token may see deny instead of gate.
errors: |
  «Действие запрещено политикой. Изменения не выполнены.» (gateway.deny)
  «Не удалось загрузить агентов. Проверьте токен и сеть, затем обновите.» (agents.errorLoad — exception path)
reproduction: |
  Open /ui/agents.html or /ui/approvals.html with token in sessionStorage; Gateway execute agent.list / approval.list.
started: Phase 4 UAT 2026-09-21

## Eliminated

- hypothesis: "Invalid token that is neither Owner nor Agent somehow authenticates as Owner"
  evidence: resolve_gateway_subject only returns owner on exact Settings.owner_api_token match, else active agent hash, else HTTP 401. No third path.
  timestamp: 2026-09-21T21:20:00Z

- hypothesis: "UI gateway.js fails to send Authorization Bearer when token is set"
  evidence: auth.js apiFetch always sets Authorization: Bearer <token> when getToken() is non-empty; gatewayExecute uses apiFetch. Deny (HTTP 200 + status deny) proves request passed Depends(resolve_gateway_subject) — subject was authenticated.
  timestamp: 2026-09-21T21:22:00Z

- hypothesis: "Repo authz.rego missing owner_gateway_domain_allow / agent.list / approval.list"
  evidence: policies/opa/uprava/authz.rego defines gateway_domain_tools including agent.list + approval.list and owner_gateway_domain_allow (since commit 3012ff2). capabilities_for_subject(owner) includes both tools (48 caps).
  timestamp: 2026-09-21T21:18:00Z

- hypothesis: "Automated gateway_allow_deny proves live OPA Rego is correct"
  evidence: tests/integration/test_gateway_m3.py::test_gateway_allow_deny uses opa_mock_transport("allow"|"deny") — mocked HTTP OPA, not policies/opa volume. Explains 87 green tests vs live deny.
  timestamp: 2026-09-21T21:19:00Z

## Evidence

- timestamp: 2026-09-21T21:15:00Z
  checked: compose OPA mount
  found: |
    compose.dev.yml and infra/compose/compose.prod.core.yml: opa run --server /policies with volume
    policies/opa → /policies:ro. Ansible rsyncs tree then `docker compose up -d api opa` without --force-recreate.
  implication: Host Rego updates appear in container FS, but OPA does not hot-reload; unchanged container may keep pre-Phase-4 Rego in memory (docs/ops/opa-m1.md: hot-reload out of scope).

- timestamp: 2026-09-21T21:16:00Z
  checked: authz.rego owner path
  found: |
    owner_gateway_domain_allow requires subject.type=="owner", tool in gateway_domain_tools,
    risk in {R0,R1,R2}, count(capabilities)>0. agent.list/approval.list are R0 in registry.
    Without this rule (pre-3012ff2 Rego), default decision is allow=false → Gateway status deny.
  implication: Stale live OPA Rego is sufficient to reproduce Gap A with a true Owner token.

- timestamp: 2026-09-21T21:17:00Z
  checked: evaluate_tool + identity
  found: |
    PolicyService.evaluate_tool builds input with subject.type/id, actor.capabilities from
    capabilities_for_subject, action.tool + action.risk from ToolSpec.
    resolve_gateway_subject: Owner exact match first, else active AgentCredential hash → agent.
    Agent caps omit agent.list / approval.list / agent.credential.* → agent_gateway_domain_allow false → deny.
  implication: Pasting an Agent credential (or any active agent token) as «Owner» yields the same RU deny, not 401.

- timestamp: 2026-09-21T21:18:00Z
  checked: UI token-gate vs deny
  found: |
    agents.js / approvals.js / initiatives.js: if getToken() → showApp()+load; else showTokenGate.
    callGw: only HTTP 401 → showTokenGate; status "deny" → showGatewayBanner(gateway.deny), main stays visible.
    HTML token-gate starts with hidden; no global /login route (by design Phase 3/4).
  implication: Any non-empty sessionStorage token hides the gate; OPA deny keeps user in «app» with policy banner — matches Gap B and «found gate after clearing storage».

- timestamp: 2026-09-21T21:21:00Z
  checked: fail-closed OPA down
  found: |
    OpaClient.decide on HTTPError → deny(error=opa_unavailable). Pipeline maps to Gateway status deny.
    UI maps generic deny to same gateway.deny string (does not surface code).
  implication: Unreachable OPA on live also produces identical RU message; differentiate via audit opa.unavailable or response.code.

- timestamp: 2026-09-21T21:23:00Z
  checked: agents.errorLoad vs gateway.deny
  found: |
    agents.errorLoad only in loadList catch (throw). OPA deny uses showGatewayBanner → gateway.deny.
    Test 4 string = exception/network path; Test 6 string = authenticated + policy deny. Both block list UI.
  implication: Test 4 may be transient/network or secondary; Test 6 is the clear OPA/authz symptom for Gap A.

- timestamp: 2026-09-21T21:25:00Z
  checked: local runtime
  found: No uprava api/opa containers running locally (only postgres/redis + unrelated outreach). Live Variant A not probed from this session (no secrets/exec to core).
  implication: Diagnosis is code+ops-path confirmed; live confirmation step listed under recommended fix.

## Resolution

root_cause: |
  ### Gap A (tests 4 + 6) — primary
  Gateway returns status=deny for agent.list / approval.list because live OPA authorization does not allow
  the authenticated subject for those domain tools. Repo Rego + evaluate_tool + Owner capabilities are
  correct; CI does not exercise live Rego (mocked OPA). Most probable live mechanisms (ordered):
  1) OPA process still running pre-3012ff2 Rego (volume updated by rsync, no recreate/restart → no
     owner_gateway_domain_allow → default deny) OR OPA unreachable (opa_unavailable, same UI string);
  2) Bearer matches an active Agent credential (or user pasted agent token) → subject.type=agent →
     tool not in agent caps → deny (not 401);
  3) Less likely: user token ≠ compose OWNER_API_TOKEN and is not an agent → would be 401/gate, which
     contradicts Test 6 wording — so (1) or (2) fit better when deny is shown.

  ### Gap B (test 2) — primary
  There is no /login page by design; auth is a per-page #token-gate. Gate is hidden whenever
  sessionStorage uprava_owner_token is non-empty. OPA deny does not clear the token or re-open the gate
  (only HTTP 401 does). Stale/wrong tokens therefore surface as policy deny inside the app, which
  looks like «no login» until storage is cleared.

fix: |
  Ops (Gap A verify/fix):
  1. On core: `docker compose ... up -d --force-recreate opa` (or restart opa) after policies rsync;
     confirm `GET http://opa:8181/v1/data/uprava/authz` loads package with owner_gateway rules.
  2. From api container: POST Decision API sample input subject.type=owner, action.tool=agent.list,
     risk=R0, non-empty capabilities → expect allow=true.
  3. Confirm OWNER_API_TOKEN in infra/compose/.env equals the token Owner enters (exact); do not use
     agent credential plaintext as Owner token.
  4. Optional: check audit for opa.unavailable vs denied on gateway.execute.post.

  Product (Gap B + harden Gap A UX):
  1. On Gateway deny (and/or dedicated «Сменить токен» control), clearToken + showTokenGate with hint.
  2. Nav or empty-state link to auth entry; document «нет /login — gate на странице».
  3. Test: add integration/Rego test against real policies/opa (not mock) for Owner agent.list allow.

verification: |
  Diagnose-only mode — not applied. Live recreate+Decision probe and UX change left for implementer.
files_changed: []
