#!/usr/bin/env bash
# STUB — NOT A REAL RESTORE TEST
#
# TODO(OWNER/OPS): Implement Technical Spec §94 properly:
#   create temporary DB → restore latest backup → integrity checks →
#   record result → destroy temporary DB.
# Backup without a passing restore test must not be considered verified.
#
# This stub only checks that a STUB backup directory exists and prints FAIL
# for verified_restore so nobody mistakes it for a green restore test.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-${ROOT_DIR}/var/backups}"

echo "STUB restore-test — NOT a verified restore (spec §94)" >&2

if [[ ! -d "${BACKUP_DIR}" ]]; then
  echo "FAIL: no backup directory at ${BACKUP_DIR}" >&2
  echo "verified_restore=false"
  exit 1
fi

LATEST="$(find "${BACKUP_DIR}" -mindepth 1 -maxdepth 1 -type d -name 'stub-*' | sort | tail -n 1 || true)"
if [[ -z "${LATEST}" ]]; then
  echo "FAIL: no stub-* backup found under ${BACKUP_DIR}" >&2
  echo "verified_restore=false"
  exit 1
fi

echo "Found stub artifact: ${LATEST}" >&2
if [[ -f "${LATEST}/MANIFEST.txt" ]]; then
  cat "${LATEST}/MANIFEST.txt" >&2
fi

echo "TODO: replace this stub with real restore-into-temp-DB + integrity checks" >&2
echo "verified_restore=false"
exit 0
