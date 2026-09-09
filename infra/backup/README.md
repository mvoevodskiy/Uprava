# Backups (STUB)

**Status: STUB — not production-ready.**

Local hooks exist so deploy/runbooks can call a stable path early:

- [`infra/scripts/db-backup.sh`](../scripts/db-backup.sh) — writes a dump or placeholder under `var/backups/stub-<timestamp>/`
- [`infra/scripts/db-restore-test.sh`](../scripts/db-restore-test.sh) — only checks that a stub artifact exists; always reports `verified_restore=false`

## Required later (do not skip before real prod data)

Per Technical Spec §§93–94:

1. Encrypted full + WAL/incremental backups
2. Off-box external storage (outside `company-data`)
3. Retention + rotation
4. Scheduled restore tests (temp DB → restore → integrity → record → destroy)
5. Alerts on backup or restore-test failure

Until that exists, treat every backup as **unverified** and unsuitable as a recovery guarantee.

## Local usage

```bash
make backup          # STUB
make restore-test    # STUB — exits 0 only if a stub artifact exists; still unverified
```
