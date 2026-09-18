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

**Hot-reload is out of scope for M1.** Rego under `policies/opa/` changes only via **PR → redeploy** (rsync + `docker compose up -d api opa`). Do not edit Rego on the host and expect live reload.
