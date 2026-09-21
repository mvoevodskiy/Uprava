# OPA M1 ops notes (Variant A)

OPA runs as a **separate container** on `uprava-core` (`openpolicyagent/opa:1.20.2`). Core talks to it over the compose network at `OPA_URL=http://opa:8181`. Port **8181 is not published** on the host.

## Health check (from core network)

From the API container (or any container on `uprava_core`):

```bash
curl -sS http://opa:8181/health
curl -sS http://opa:8181/v1/data/uprava/authz
```

From the core host (no host publish of 8181 — use compose exec):

```bash
docker compose -f infra/compose/compose.prod.core.yml --env-file infra/compose/.env exec api \
  python -c "import urllib.request; print(urllib.request.urlopen('http://opa:8181/health').read())"
```

Expect HTTP 200. If OPA is down, protected actions **fail closed** (deny + `opa.unavailable` audit/outbox). Health/read routes do not call OPA.

## Verify Data document (approval matrix)

After API startup (seed + sync) or after promote/revoke:

```bash
curl -sS http://opa:8181/v1/data/uprava/approval_matrix | head -c 2000
```

Document keys should match §22 `action_type` rows from DB SoT (`governance.approval_matrix`). Empty/missing document with a healthy OPA usually means startup sync failed — check audit/outbox for `opa.sync_failed`.

## Re-seed safety

API lifespan runs idempotent `seed_approval_matrix` then `sync_enabled_matrix_to_opa` on every start:

- Seed **inserts missing** §22 rows only; it does **not** overwrite Owner-promoted scopes.
- DB remains SoT (D-06, D-14). OPA Data API is a projection.
- Safe to restart API repeatedly.

## Fail-closed when OPA is down

- No process-global “allow all”.
- `PolicyClient` / PEP returns deny (`opa_unavailable`) for protected actions.
- Startup sync failure is audited as `opa.sync_failed` and does not block API boot after DB seed commits.

## Policy Rego updates (D-15)

**Hot-reload is out of scope for M1** and is not implemented. Rego under `policies/opa/` changes only via **PR → redeploy**.

Deploy **must** `--force-recreate opa` after rsync (not only `up -d`). Ansible `uprava_core` does this on every deploy: rsync updates files on disk; recreate refreshes the OPA process so in-memory Rego cannot stay pre-Phase-4 (UAT Gap A / DEBUG-04). A plain `up -d api opa` without recreate can leave stale policy in memory even when the volume has new files.

Manual recreate **on `uprava-core`** (same as Ansible). `.env` exists only on the deploy host
(`{{ uprava_deploy_root }}/infra/compose/.env`, usually `/opt/uprava/infra/compose/.env`) — not in the
git working tree on a laptop. Do **not** run these from the repo root on a workstation.

```bash
ssh aigent@vm210   # or: ssh uprava-core
cd /opt/uprava/infra/compose
docker compose -f compose.prod.core.yml --env-file .env up -d --force-recreate opa
docker compose -f compose.prod.core.yml --env-file .env up -d api
```

From a laptop, prefer Ansible core deploy (rsync + force-recreate) instead of inventing a local
`infra/compose/.env`.

### Optional Decision probe (live Variant A)

From the API container on the compose network (port **8181 stays unpublished** on the host). Path matches `OpaClient` (`POST /v1/data/uprava/authz/decision`):

```bash
# Owner + agent.list R0 → expect result.allow == true
# Run on uprava-core from /opt/uprava/infra/compose
docker compose -f compose.prod.core.yml --env-file .env exec api \
  python -c "
import json, urllib.request
body = json.dumps({
  'input': {
    'subject': {'type': 'owner', 'id': 'owner'},
    'actor': {'id': 'owner', 'capabilities': ['agent.list']},
    'action': {'tool': 'agent.list', 'risk': 'R0'},
    'resource': {},
    'environment': 'dev',
    'kill_flags': {},
  }
}).encode()
req = urllib.request.Request(
  'http://opa:8181/v1/data/uprava/authz/decision',
  data=body, headers={'Content-Type': 'application/json'}, method='POST')
print(urllib.request.urlopen(req).read().decode())
"
```

Repeat with `"tool": "approval.list"` and `"capabilities": ["approval.list"]` — also expect `allow: true`.

If `allow` is false after recreate, check identity next: `OWNER_API_TOKEN` in `infra/compose/.env` must **exactly** match the Owner Bearer pasted in UI. An Agent credential pasted as «Owner» authenticates as `subject.type=agent` and yields the **same** RU deny string as OPA default-deny (not HTTP 401) — see `.planning/debug/DEBUG-04-owner-gateway-deny.md` Gap A.
