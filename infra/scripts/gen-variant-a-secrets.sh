#!/usr/bin/env bash
# Generate Variant A secrets (local, gitignored). Does not overwrite existing.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT_DIR="${ROOT}/secrets/variant-a"
OUT="${OUT_DIR}/secrets.yml"

mkdir -p "${OUT_DIR}"
touch "${OUT_DIR}/.gitkeep"

if [[ -f "${OUT}" ]]; then
  echo "Already exists: ${OUT} (not overwriting)" >&2
  exit 0
fi

rand() {
  openssl rand -base64 32 | tr -d '\n/+' | head -c 40
}

POSTGRES_PASSWORD="$(rand)"
REDIS_PASSWORD="$(rand)"
OWNER_API_TOKEN="$(rand)"

umask 077
cat > "${OUT}" <<EOF
# Generated $(date -u +%Y-%m-%dT%H:%M:%SZ) — DO NOT COMMIT
postgres_password: "${POSTGRES_PASSWORD}"
redis_password: "${REDIS_PASSWORD}"
owner_api_token: "${OWNER_API_TOKEN}"
EOF

chmod 600 "${OUT}"
echo "Wrote ${OUT}" >&2
