#!/bin/sh
# Runs Rego unit tests. Uses `opa` from PATH, or $OPA_BIN.
set -eu
OPA="${OPA_BIN:-opa}"
if ! command -v "$OPA" >/dev/null 2>&1; then
  echo "opa not found: install OPA >= 1.0 or set OPA_BIN" >&2
  exit 1
fi
"$OPA" fmt --list --fail opa/policies
"$OPA" check --strict opa/policies
"$OPA" test -v opa/policies
