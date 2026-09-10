# Backups

## Local DEV (stub)

- [`infra/scripts/db-backup.sh`](../scripts/db-backup.sh) — stub under `var/backups/`
- [`infra/scripts/db-restore-test.sh`](../scripts/db-restore-test.sh) — checks stub artifact only

```bash
make backup
make restore-test
```

## Variant A (uklad-data)

Installed by Ansible on the data host:

- `/opt/uklad/infra/scripts/db-backup-prod.sh` → `/var/backups/uklad/prod-<utc>/uklad.dump`
- `/opt/uklad/infra/scripts/db-restore-test-prod.sh` → temp Postgres → restore → `verified_restore=true`

Still **not** full production (§93): no off-box encrypted retention/alerting yet. Copy dumps off `uklad-data` before treating recovery as guaranteed.
