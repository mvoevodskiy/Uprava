# ADR-018: SOPS + age for bootstrap secrets

## Status

Accepted

## Decision

Encrypt secrets with SOPS/age before commit. Vault may replace later.

## Consequences

`.sops.yaml` at repo root; never commit age private keys or plaintext prod secrets.
