# GitLab CE Omnibus — Phase 5 / M4 (CODE-05, D-41)

**Host:** `uprava-git` (`vm215`, `192.168.33.215`)  
**Role:** `infra/ansible/roles/uprava_git`  
**Updated:** 2026-09-24 (plan 05-04)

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

## Service user `uprava-bot` + fixtures (create after Owner UI confirm)

Identity model (D-42):

1. Humans — personal GitLab users  
2. Coding jobs — ephemeral Project Access Tokens (plan **05-10**)  
3. Service `uprava-bot` — create projects/MR under group; **never** job identity; PAT only in secrets, not job env  

Checklist for executor / 05-10 (after root login works) — OWNER-PREP §8 lock 12:

- [ ] Create group `uprava-fixtures`
- [ ] Create fixture project(s) under that group (clone/playground for coding jobs)
- [ ] Create personal user(s) for Owner/humans (D-42)
- [ ] Create service user `uprava-bot` with PAT → `secrets/variant-a/secrets.yml` only (e.g. `gitlab_bot_token`)
- [ ] Do **not** put bot PAT into workers env templates or shared agent env
- [ ] Full Project Access Token mint + MR API — plan **05-10** (not this plan)

Core health client (no token): `integrations.adapters.gitlab_ce.GitLabCeClient`
(`Settings.gitlab_base_url`, default `http://192.168.33.215`).

## Out of scope here

- GitLab Runner fleet  
- Omnibus on workers / data / staging / observe  
- GitFlic as coding forge (product origin may stay human-only on GitFlic)

## Disk note

Root `/` on vm215 is ~10 GiB; Omnibus binaries live under `/opt/gitlab` (~88% used after first install). Data and repos stay on `/var/opt/gitlab` (data disk, ~112 GiB free). Watch root free space before upgrades (`apt clean` / grow root if needed).
