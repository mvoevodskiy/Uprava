#!/usr/bin/env bash
set -euo pipefail

# Optional overrides (e.g. OFFBOX_HOST, OFFBOX_DIR, retention periods)
if [[ -f /etc/uprava/pg-backup.env ]]; then
  # shellcheck disable=SC1091
  source /etc/uprava/pg-backup.env
fi

BACKUP_DIR="${BACKUP_DIR:-/var/lib/uprava-data/backups}"
PG_CONTAINER="${PG_CONTAINER:-uprava-data-postgres-1}"
LOCAL_RETENTION_DAYS="${LOCAL_RETENTION_DAYS:-14}"

OFFBOX_ENABLED="${OFFBOX_ENABLED:-1}"
OFFBOX_USER="${OFFBOX_USER:-aigent}"
OFFBOX_HOST="${OFFBOX_HOST:-192.168.33.214}"
OFFBOX_DIR="${OFFBOX_DIR:-/var/backups/uprava-pg-offbox}"
OFFBOX_SSH_KEY="${OFFBOX_SSH_KEY:-/home/aigent/.ssh/id_ed25519_pg_offbox}"
OFFBOX_RETENTION_DAYS="${OFFBOX_RETENTION_DAYS:-30}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

TS="$(date +%Y%m%d-%H%M%S)"
BASENAME="uprava-pg-${TS}.sql.gz"
OUT="${BACKUP_DIR}/${BASENAME}"
SUMFILE="${OUT}.sha256"

docker exec -u postgres "$PG_CONTAINER" pg_dumpall -U postgres | gzip -6 > "$OUT"
chmod 600 "$OUT"
gzip -t "$OUT"

(cd "$BACKUP_DIR" && sha256sum "$BASENAME" > "${BASENAME}.sha256")
chmod 600 "$SUMFILE"

SIZE_BYTES="$(stat -c %s "$OUT")"
LOCAL_SHA="$(awk '{print $1}' "$SUMFILE")"
echo "[pg-backup] local dump ready: ${OUT} (${SIZE_BYTES} bytes, sha256=${LOCAL_SHA})"

find "$BACKUP_DIR" -maxdepth 1 \( -name "uprava-pg-*.sql.gz" -o -name "uprava-pg-*.sql.gz.sha256" \) -mtime "+${LOCAL_RETENTION_DAYS}" -delete

if [[ "$OFFBOX_ENABLED" == "1" ]]; then
  if [[ ! -f "$OFFBOX_SSH_KEY" ]]; then
    echo "[pg-backup] ERROR: off-box SSH key not found at ${OFFBOX_SSH_KEY}" >&2
    exit 1
  fi

  SSH_OPTS=(
    -i "$OFFBOX_SSH_KEY"
    -o BatchMode=yes
    -o StrictHostKeyChecking=yes
    -o ConnectTimeout=15
  )

  ssh "${SSH_OPTS[@]}" "${OFFBOX_USER}@${OFFBOX_HOST}" "mkdir -p '${OFFBOX_DIR}' && chmod 700 '${OFFBOX_DIR}'"
  scp "${SSH_OPTS[@]}" -p "$OUT" "$SUMFILE" "${OFFBOX_USER}@${OFFBOX_HOST}:${OFFBOX_DIR}/"

  ssh "${SSH_OPTS[@]}" "${OFFBOX_USER}@${OFFBOX_HOST}" bash -s -- "$OFFBOX_DIR" "$BASENAME" "$OFFBOX_RETENTION_DAYS" <<'REMOTE'
set -euo pipefail
REMOTE_DIR="$1"
FILE_NAME="$2"
RETENTION_DAYS="$3"

cd "$REMOTE_DIR"
chmod 600 "$FILE_NAME" "${FILE_NAME}.sha256"
sha256sum -c --status "${FILE_NAME}.sha256"
REMOTE_SHA="$(awk '{print $1}' "${FILE_NAME}.sha256")"
REMOTE_BYTES="$(stat -c %s "$FILE_NAME")"
find "$REMOTE_DIR" -maxdepth 1 \( -name "uprava-pg-*.sql.gz" -o -name "uprava-pg-*.sql.gz.sha256" \) -mtime "+${RETENTION_DAYS}" -delete
echo "[pg-backup] off-box verified: ${REMOTE_DIR}/${FILE_NAME} (${REMOTE_BYTES} bytes, sha256=${REMOTE_SHA})"
REMOTE
fi
