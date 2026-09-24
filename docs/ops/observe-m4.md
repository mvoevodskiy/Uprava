# Observe stack — Phase 5 / M4 (D-30, OWNER-PREP §8 lock 13)

**Host:** `uprava-observe` (`vm214`, `192.168.33.214`)  
**Role:** `infra/ansible/roles/uprava_observe`  
**Updated:** 2026-09-24 (plan 05-05)

## Access (LAN)

| Service | URL |
|---------|-----|
| Prometheus | `http://192.168.33.214:9090` |
| Grafana | `http://192.168.33.214:3000` |

Grafana: Docker image `grafana/grafana-oss:11.2.0` (apt.grafana.com returns **403** from LAN VMs — documented deviation). Admin user `admin`; password `grafana_admin_password` in gitignored `secrets/variant-a/secrets.yml` (rotate after first login). **Never** paste into chat/commits.

Prometheus: Debian package; TSDB on `/var/lib/uprava-observe/prometheus`.

## Scrape targets

| Job | Instance | Target | Notes |
|-----|----------|--------|-------|
| prometheus | uprava-observe | `127.0.0.1:9090` | self |
| node | uprava-core | `192.168.33.210:9100` | `prometheus-node-exporter` |
| node | uprava-workers | `192.168.33.212:9100` | installed with `uprava_workers` |
| node | uprava-staging | `192.168.33.213:9100` | installed with `uprava_staging` |
| node | uprava-git | `192.168.33.215:9101` | host exporter (Omnibus keeps `127.0.0.1:9100`) |
| node | uprava-observe | `127.0.0.1:9100` | local |
| cadvisor | peers | `*:8080` | **optional** — targets may stay `down` until cadvisor is installed |

Config: `/etc/prometheus/prometheus.yml` (data on `/var/lib/uprava-observe/prometheus`).

## No job-specific alerts

Phase 5 observe is **health/scrape only**. Do **not** add coding-job alert rules or job dashboards here (D-30 / SPEC out of scope). Loki optional — skipped. Langfuse only if already on core — not newly required.

## Apply

```bash
cd infra/ansible
../../.venv-ansible-wave0/bin/ansible-playbook -i inventory/hosts.ini playbooks/site.yml --tags observe
```

## Verify

```bash
ssh vm214 'systemctl is-active prometheus; docker ps --filter name=uprava-grafana --format "{{.Status}}"; ss -lntp | grep -E "9090|3000"'
curl -sf http://192.168.33.214:9090/api/v1/targets | head
```
