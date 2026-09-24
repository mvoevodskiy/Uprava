---
phase: 05-shared-coding-kernel-m4
plan: 11
subsystem: workers
tags: [openhands, playwright, browser, coding-runtime, litellm, d-07, d-15, d-40, sandbox]

requires:
  - phase: 05-shared-coding-kernel-m4
    provides: CodingRuntime Protocol + StubCodingRuntime + D-14 artifacts API (05-07)
  - phase: 05-shared-coding-kernel-m4
    provides: Gateway coding/browser executors + stub FSM (05-08)
provides:
  - OpenHandsRuntime per-job adapter (pinned 1.16.0) with LiteLLM-only env inject
  - BrowserRuntime + browser_default Playwright profile (D-15)
  - Ops LAN smoke doc for OH; CI remains stub-default (D-40)
affects:
  - 05-12 merge + cost worker attribution
  - 05-13 LangGraph coding start nodes
  - 05-15 Nyquist / VALIDATION sign-off

tech-stack:
  added:
    - "ghcr.io/openhands/openhands:1.16.0 (opt-in image)"
    - "mcr.microsoft.com/playwright:v1.48.0-jammy (browser profile pin)"
  patterns:
    - "Adapter selection via job.adapter (stub|openhands|browser); CI default stub"
    - "OH live smoke only when UPRAVA_OH_SMOKE=1; dry-run otherwise"
    - "Job env allowlist + provider-key strip; collect_artifacts via Core presign (D-14)"

key-files:
  created:
    - workers/adapters/openhands.py
    - workers/adapters/browser.py
    - workers/sandbox/profiles/openhands_default.yaml
    - workers/sandbox/profiles/browser_default.yaml
    - workers/sandbox/images/openhands.yaml
    - workers/sandbox/images/playwright.yaml
    - docs/ops/openhands-m4.md
    - tests/integration/test_openhands_smoke.py
  modified:
    - workers/controller/podman_runtime.py
    - workers/adapters/__init__.py
    - domain/tools/executors/coding.py
    - infra/ansible/roles/uprava_workers/defaults/main.yml
    - infra/ansible/roles/uprava_workers/tasks/main.yml
    - tests/integration/test_worker_controller.py

key-decisions:
  - "OH runs as the job container itself (no docker.sock / openhands serve DinD)"
  - "Headless contract: openhands --headless --json --override-with-envs -t TASK"
  - "LLM_API_KEY in job env = job-scoped LiteLLM token only; cloud provider keys stripped"
  - "Browser CI path uses MockRuntime + deterministic about:blank report without image pull"

patterns-established:
  - "CodingRuntime adapters share D-14 collect_artifacts upload shape (presign → PUT → callback)"
  - "PodmanRuntime honors profile.raw image/command; MockRuntime for CI"

requirements-completed: [CODE-02]

duration: 7min
completed: 2026-09-24
---

# Phase 5 Plan 11: OpenHands + Browser Sandbox Summary

**Replaceable OpenHands (1.16.0) and Playwright browser CodingRuntime adapters behind the same Protocol; CI stays stub-default with opt-in LAN OH smoke.**

## Performance

- **Duration:** 7 min
- **Started:** 2026-09-24T08:48:01Z
- **Completed:** 2026-09-24T08:55:16Z
- **Tasks:** 2/2
- **Files modified:** 14

## Accomplishments

- `OpenHandsRuntime` implements CodingRuntime with LiteLLM/Core inject, env allowlist, dry-run CI path, and `@pytest.mark.lan` / `UPRAVA_OH_SMOKE=1` live smoke
- `BrowserRuntime` + `browser_default` Playwright pin; `pytest -k browser_job` green with cleanup + Core upload mock
- Ops doc locks headless CLI contract; Ansible optional pre-pull for OH/Playwright pins

## Task Commits

Each task was committed atomically:

1. **Task 1: OpenHands per-job adapter + LiteLLM inject** — `f5f0ea7` (feat)
2. **Task 2 RED: browser_job tests** — `d8ad9f4` (test)
3. **Task 2 GREEN: Playwright browser runtime** — `90166ea` (feat)

**Plan metadata:** included in closing `docs(05-11): complete …` commit

## Files Created/Modified

- `workers/adapters/openhands.py` — OH adapter + env allowlist + D-14 upload
- `workers/adapters/browser.py` — Playwright browser adapter + report artifact
- `workers/sandbox/profiles/openhands_default.yaml` / `browser_default.yaml` — limits, no sock, image/command
- `workers/sandbox/images/openhands.yaml` / `playwright.yaml` — official image pins
- `docs/ops/openhands-m4.md` — pin, LiteLLM vars, LAN smoke steps
- `workers/controller/podman_runtime.py` — provider-key strip; profile image/command
- `domain/tools/executors/coding.py` — complete `adapter=browser` FSM in Gateway
- `infra/ansible/roles/uprava_workers/` — image pin vars + optional pre-pull
- `tests/integration/test_worker_controller.py` — `browser_job` coverage
- `tests/integration/test_openhands_smoke.py` — opt-in LAN smoke

## Decisions Made

- OH is **not** DinD/`openhands serve` with docker.sock — runs as the ephemeral job container (D-05)
- `--override-with-envs` required so `LLM_*` wins over empty `~/.openhands`
- Browser mock path still exercises WC lease/cancel + artifact upload without pulling MCR image

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Security] Strip cloud provider keys in PodmanRuntime sanitize**
- **Found during:** Task 1
- **Issue:** Threat T-05-11-01 requires no provider keys in job env beyond OH allowlist
- **Fix:** Extended `_STRIP_ENV` with ANTHROPIC/OPENAI/AZURE/GOOGLE/AWS keys; OH uses explicit allowlist
- **Files modified:** `workers/controller/podman_runtime.py`, `workers/adapters/openhands.py`
- **Committed in:** `f5f0ea7`

**2. [Rule 2 - Correctness] Gateway browser adapter completion**
- **Found during:** Task 2
- **Issue:** `adapter=browser` left Job RUNNING after WC create (stub-only completion)
- **Fix:** `_create_and_dispatch` completes via `BrowserRuntime` like stub
- **Files modified:** `domain/tools/executors/coding.py`
- **Committed in:** `90166ea`

---

**Total deviations:** 2 auto-fixed (Rule 2 ×2)
**Impact on plan:** Necessary for threat model + executable browser path; no scope creep.

## Issues Encountered

None.

## User Setup Required

None for CI. Optional LAN OH smoke:

1. Set `UPRAVA_OH_SMOKE=1`, `UPRAVA_LITELLM_BASE_URL`, `UPRAVA_JOB_LLM_TOKEN`
2. Pre-pull image on workers (`uprava_workers_prepull_openhands=true`) — see `docs/ops/openhands-m4.md`

## Known Stubs

- OpenHands dry-run path returns SUCCEEDED without pulling/running the image unless `UPRAVA_OH_SMOKE=1` — intentional (D-40)
- Browser mock mode does not launch Chromium; live via `UPRAVA_BROWSER_LIVE=1` + Podman — intentional for CI

## Threat Flags

None beyond plan threat model (T-05-SBX, T-05-11-01, T-05-11-02, T-05-SC mitigated).

## Next Phase Readiness

- CODE-02 replaceable set: stub + openhands + browser
- Ready for 05-12 (merge Approvals + worker cost) and later LangGraph wiring
- Next incomplete plan: **05-10** (GitLab tokens) or continue wave order per ROADMAP

## Self-Check: PASSED

- FOUND: `workers/adapters/openhands.py`
- FOUND: `workers/adapters/browser.py`
- FOUND: `workers/sandbox/profiles/browser_default.yaml`
- FOUND: `docs/ops/openhands-m4.md`
- FOUND: commits `f5f0ea7`, `d8ad9f4`, `90166ea`
