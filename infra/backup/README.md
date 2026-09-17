# Backups

## Local DEV (stub)

- [`infra/scripts/db-backup.sh`](../scripts/db-backup.sh) — stub under `var/backups/`
- [`infra/scripts/db-restore-test.sh`](../scripts/db-restore-test.sh) — checks stub artifact only

```bash
make backup
make restore-test
```

## Variant A (uprava-data)

Installed by Ansible on the data host:

- `/opt/uprava/infra/scripts/db-backup-prod.sh` → `/var/backups/uprava/prod-<utc>/uprava.dump`
- `/opt/uprava/infra/scripts/db-restore-test-prod.sh` → temp Postgres → restore → `verified_restore=true`

Still **not** full production (§93): no off-box encrypted retention/alerting yet. Copy dumps off `uprava-data` before treating recovery as guaranteed.
