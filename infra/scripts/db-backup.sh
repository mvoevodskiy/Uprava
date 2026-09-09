#!/usr/bin/env bash
# STUB — NOT PRODUCTION BACKUP
#
# TODO(OWNER/OPS): Replace with a real backup system before relying on this
# for any data you care about. Required for production (Technical Spec §93–94):
#   - encrypted full + WAL/incremental dumps
#   - off-box external storage (not on company-data disk alone)
#   - retention policy
#   - scheduled restore tests with recorded results
#   - alerting on backup/restore failure
#
# This script only proves the hook exists: it writes a local dump marker under
# BACKUP_DIR (default ./var/backups) and refuses to claim success as "verified".

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-${ROOT_DIR}/var/backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="${BACKUP_DIR}/stub-${STAMP}"

mkdir -p "${DEST}"

echo "STUB backup starting → ${DEST}" >&2

if command -v docker >/dev/null 2>&1 && docker compose -f "${ROOT_DIR}/compose.dev.yml" ps --status running 2>/dev/null | grep -q postgres; then
  # Best-effort local dump when DEV compose is up. Still a stub: no encryption, no off-box copy.
  docker compose -f "${ROOT_DIR}/compose.dev.yml" exec -T postgres \
    pg_dump -U company -d company_os --no-owner --format=custom \
    > "${DEST}/company_os.dump" || {
      echo "WARN: pg_dump failed; writing placeholder only" >&2
      echo "pg_dump unavailable at ${STAMP}" > "${DEST}/PLACEHOLDER.txt"
    }
else
  echo "No running company-os postgres container; writing placeholder only" >&2
  echo "STUB backup — no database dump taken at ${STAMP}" > "${DEST}/PLACEHOLDER.txt"
fi

cat > "${DEST}/MANIFEST.txt" <<EOF
status: STUB
verified_restore: false
created_at_utc: ${STAMP}
note: Do not treat this as a recoverable production backup.
todo: Implement full backup+restore system (spec §§93-94) before prod data matters.
EOF

echo "STUB backup wrote ${DEST}" >&2
echo "WARNING: This is not a production-grade backup. See infra/backup/README.md" >&2
echo "${DEST}"
