#!/bin/sh
# First start only (docker-entrypoint-initdb.d). Runs init-roles.sql, then adds pg_stat_statements to the uprava database.
# Passwords come from the container environment (deploy/data/.env), never from git.
set -eu

: "$<UPRAVA_APP_PASSWORD:?}" "$<UPRAVA_MIGRATOR_PASSWORD:?}" "$<UPRAVA_READONLY_PASSWORD:?}" "$<UPRAVA_MONITOR_PASSWORD:?}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v app_pw="$UPRAVA_APP_PASSWORD" -v migrator_pw="$UPRAVA_MIGRATOR_PASSWORD" \
  -v readonly_pw="$UPRAVA_READONLY_PASSWORD" -v monitor_pw="$UPRAVA_MONITOR_PASSWORD" \
  -f /opt/uprava/init-roles.sql
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname uprava -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements"
echo "uprava roles and database created"
