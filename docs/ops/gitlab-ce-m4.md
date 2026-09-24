# GitLab CE Omnibus — Phase 5 / M4 (CODE-05, D-41)

**Host:** `uprava-git` (`vm215`, `192.168.33.215`)  
**Role:** `infra/ansible/roles/uprava_git`  
**Updated:** 2026-09-24 (plan 05-10 — ephemeral tokens + trusted MR)

## Pin & EXTERNAL_URL

| Item | Value |
|------|--------|
| Package | `gitlab-ce` **18.7.5-ce.0** (RESEARCH pin — verified on bookworm apt 2026-09-24; role falls back to nearest `18.x-ce.0` if missing) |
| `EXTERNAL_URL` | `http://192.168.33.215` (LAN HTTP — OWNER-PREP §8 lock 8; TLS only on EDGE later) |
| Data | `/var/opt/gitlab` on data-disk mount from 05-02 |
| Runners | **Not** installed in Phase 5 (out of scope) |

Verify pin on host:

```bash
ssh vm215 'dpkg -l gitlab-ce | grep -E "^ii"'
# expected: ii  gitlab-ce  18.7.5-ce.0  amd64
```

## Health

From control node / Core / Workers LAN:

```bash
curl -sf -o /dev/null -w "%{http_code}\n" http://192.168.33.215/
# expect 200 or 302
# /-/health is localhost-only by default (monitoring whitelist) — from vm215:
ssh vm215 'curl -sf http://127.0.0.1/-/health'   # expect: GitLab OK
```

`GitLabCeClient.health()` tries `/-/health` then falls back to `/` for LAN probes.

Ansible apply (git play only):

```bash
cd infra/ansible
../../.venv-ansible-wave0/bin/ansible-playbook -i inventory/hosts.ini playbooks/site.yml --tags git
```

## Root password (OWNER-PREP §8 lock 14)

- Key: `gitlab_root_password` in **gitignored** `secrets/variant-a/secrets.yml`
- Agent generates once (`openssl rand -base64 32`) if absent; **Owner rotates** out-of-band after first login
- **Never** paste password into chat, commits, or Ansible logs (`no_log: true` on secret tasks)
- Confirm ignore: `git check-ignore -v secrets/variant-a/secrets.yml`

## Identity model (D-42) + bot PAT (D-20/D-21)

1. Humans — personal GitLab users  
2. Coding jobs — **ephemeral Project Access Tokens** minted by Core trusted adapter per job  
3. Service `uprava-bot` — create projects/MR/token mint under group; **never** job identity; PAT only in secrets / Core env (`GITLAB_BOT_TOKEN`), **never** job sandbox  

Core settings: `Settings.gitlab_bot_token` / env `GITLAB_BOT_TOKEN` (from secrets via `core.env.j2`).  
Job inject: `GITLAB_TOKEN` only — stripped keys include `GITLAB_BOT_TOKEN`, `PRIVATE_TOKEN` (`sanitize_job_env` + OH allowlist).

Adapter: `integrations.adapters.gitlab_ce.GitLabCeClient`  
Helpers: `domain.secrets` (vault + SecretReference mint receipts — hash only in DB).

## Protected branch policy (OWNER-PREP)

| Stage | Branches | Gate |
|-------|----------|------|
| IMPLEMENTATION | `task/*`, `feat/*`, `job/*` | OPA auto OK |
| ACCEPTANCE / DELIVERY | protected `main` / `release/*` | Owner Approval in Core (CODE-04 / plan **05-12**) |

Forge UI: **protect `main`** (and `release/*`); **do not protect** feature namespaces (`task/*`, `feat/*`, `job/*`).

MR create after job success: Core `ensure_merge_request` with bot PAT when `coding.execute` payload has `mr=true` + `gitlab_project_id`. Merge API execute stays in **05-12**.

## Fixture bootstrap (LAN GitLab up)

Checklist (OWNER-PREP §8 lock 12) — run as root / admin after UI login:

- [ ] Create group `uprava-fixtures`
- [ ] Create fixture project(s) under that group (clone/playground for coding jobs)
- [ ] Create personal user(s) for Owner/humans (D-42)
- [ ] Create service user `uprava-bot` with PAT → `secrets/variant-a/secrets.yml` as `gitlab_bot_token` only
- [ ] Protect `main` on fixture projects; leave `job/*` unprotected
- [ ] Do **not** put bot PAT into workers env templates or shared agent env

### Executor script (API bootstrap when LAN reachable)

```bash
# Requires: GITLAB_ROOT_TOKEN or root PAT with api scope; BASE=http://192.168.33.215
export BASE=http://192.168.33.215
export PRIVATE_TOKEN='<root-or-admin-pat>'   # never commit

# Group
curl -sS --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
  --data "name=uprava-fixtures&path=uprava-fixtures&visibility=private" \
  "$BASE/api/v4/groups"

# Fixture project (group id from previous response)
curl -sS --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
  --data "name=coding-playground&path=coding-playground&namespace_id=<group_id>" \
  "$BASE/api/v4/projects"

# Service user uprava-bot (Admin → Users UI, or Users API) then create PAT with
# api + write_repository; store only as gitlab_bot_token in secrets.yml
```

CI: token/MR paths are covered by `tests/integration/test_gitlab_tokens.py` via `httpx.MockTransport` (no live GitLab required).

## Out of scope here

- GitLab Runner fleet  
- Omnibus on workers / data / staging / observe  
- GitFlic as coding forge (product origin may stay human-only on GitFlic)  
- `coding.merge.execute` Approval gate — plan **05-12**

## Disk note

Root `/` on vm215 is ~10 GiB; Omnibus binaries live under `/opt/gitlab` (~88% used after first install). Data and repos stay on `/var/opt/gitlab` (data disk, ~112 GiB free). Watch root free space before upgrades (`apt clean` / grow root if needed).
