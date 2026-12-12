#!/bin/sh
# Runs Rego unit tests. Resolution order (same as @uprava/opa): $OPA_BIN, ../tools/opa, `opa` on PATH.
set -eu
if [ -n "${OPA_BIN:-}" ]; then OPA="$OPA_BIN"
elif [ -x ../tools/opa ]; then OPA=../tools/opa
else OPA=opa; fi
if ! command -v "$OPA" >/dev/null 2>&1; then
  echo "opa not found: install OPA >= 1.0 or set OPA_BIN" >&2
  exit 1
fi
"$OPA" fmt --list --fail opa/policies
"$OPA" check --strict opa/policies
"$OPA" test -v opa/policies
