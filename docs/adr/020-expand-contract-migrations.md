# ADR-020: Expand/contract DB migrations

## Status

Accepted

## Decision

Schema changes use expand/contract (additive first, then remove) to allow zero-downtime deploys and rollback.

## Consequences

Alembic migrations must be reversible where practical; avoid destructive one-step changes in prod.
