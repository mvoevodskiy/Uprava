# OpenHands M4 — per-job adapter (CODE-02 / D-07 / D-40)

**Plan:** 05-11  
**Host:** `uprava-workers` only (`vm212`) — **never** run OpenHands on `uprava-core`  
**Image pin:** `ghcr.io/openhands/openhands:1.16.0`  
**Adapter:** `workers/adapters/openhands.py` (`OpenHandsRuntime`)  
**CI default:** stub (`adapter=stub`) — OH is opt-in / LAN smoke

## Trust model (OWNER-PREP §8 locks 3–4)

| Allowed in job env | Forbidden in job env |
|--------------------|----------------------|
| `LLM_BASE_URL` → Core LiteLLM OpenAI-compatible base | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `AZURE_*`, `GOOGLE_API_KEY`, … |
| `LLM_API_KEY` → **job-scoped** LiteLLM/Core non-root token | `DATABASE_URL`, `REDIS_URL`, `WC_SERVICE_TOKEN` |
| `LLM_MODEL` (LiteLLM slug, e.g. `openai/uprava-default`) | Host `DOCKER_HOST` / any docker.sock mount |
| `OPENAI_API_BASE` (alias of `LLM_BASE_URL`) | DinD / nested Podman socket |

Uprava runs OpenHands **as the job container** (agent works on a path-guarded workspace). We do **not** use `openhands serve` with `/var/run/docker.sock` — that violates D-05 / PLT-04.

## Headless one-shot contract (spike lock)

Entrypoint inside the pinned image:

```bash
openhands \
  --headless \
  --json \
  --override-with-envs \
  --exit-without-confirmation \
  -t "$UPRAVA_OH_TASK"
```

`--override-with-envs` is **mandatory**: without it, OpenHands ignores `LLM_*` and falls back to `~/.openhands` (first-run hang on fresh containers).

Equivalent `podman` sketch (rootless, no sock):

```bash
podman run --rm \
  --cpus 2 --memory 4096m \
  --network slirp4netns \
  -e LLM_BASE_URL="http://192.168.33.210:8000/v1" \
  -e OPENAI_API_BASE="http://192.168.33.210:8000/v1" \
  -e LLM_API_KEY="<job-scoped-litellm-token>" \
  -e LLM_MODEL="openai/uprava-default" \
  -e UPRAVA_OH_TASK="Say hello and exit" \
  -e UPRAVA_JOB_ID="<uuid>" \
  ghcr.io/openhands/openhands:1.16.0 \
  openhands --headless --json --override-with-envs --exit-without-confirmation \
    -t "Say hello and exit"
```

LiteLLM inject vars (adapter / Ansible):

| Var | Source |
|-----|--------|
| `UPRAVA_LITELLM_BASE_URL` / `LITELLM_API_BASE` | Core LiteLLM base (workers LAN → core) |
| `UPRAVA_JOB_LLM_TOKEN` | Minted per-job non-root credential |
| `UPRAVA_OH_MODEL` | Optional model override |

Artifacts: `collect_artifacts` → Core `/v1/artifacts/presign` + PUT (D-14) — worker-local FS is not SoT.

## Image pin + digest

```bash
# On uprava-workers as rootless user:
podman pull ghcr.io/openhands/openhands:1.16.0
podman image inspect ghcr.io/openhands/openhands:1.16.0 --format '{{.Digest}}'
# Record digest into:
#   workers/sandbox/images/openhands.yaml
#   infra/ansible/roles/uprava_workers/defaults/main.yml → uprava_openhands_image_digest
```

Optional Ansible pre-pull (off by default):

```yaml
# group_vars or host_vars for uprava-workers
uprava_workers_prepull_openhands: true
```

```bash
cd infra/ansible
../../.venv-ansible-wave0/bin/ansible-playbook -i inventory/hosts.ini playbooks/site.yml \
  --tags workers -e uprava_workers_prepull_openhands=true
```

## LAN smoke (opt-in)

CI never pulls OH. Lab smoke:

```bash
# From repo / control node with WC + LiteLLM reachable:
export UPRAVA_OH_SMOKE=1
export UPRAVA_LITELLM_BASE_URL="http://192.168.33.210:8000/v1"
export UPRAVA_JOB_LLM_TOKEN="<job-scoped-token>"
export WC_RUNTIME=podman
.venv/bin/pytest tests/integration/test_openhands_smoke.py -q -m lan --tb=short
```

Or adapter-only dry check (no pull):

```bash
python -c "from workers.adapters.openhands import OpenHandsRuntime, OPENHANDS_IMAGE; \
  assert OPENHANDS_IMAGE.endswith(':1.16.0'); print('ok', OPENHANDS_IMAGE)"
```

## Adapter selection

| `adapter` | When |
|-----------|------|
| `stub` | **Default** CI / Gateway (D-40) |
| `openhands` | Lab / Owner opt-in coding path |
| `browser` | Playwright profile (plan 05-11 Task 2) |

Gateway: `coding.execute` with `{"adapter":"openhands","profile":"openhands_default",...}`.

## Related files

- `workers/adapters/openhands.py`
- `workers/sandbox/profiles/openhands_default.yaml`
- `workers/sandbox/images/openhands.yaml`
- `workers/controller/podman_runtime.py` (env strip + profile `command`/`image`)
