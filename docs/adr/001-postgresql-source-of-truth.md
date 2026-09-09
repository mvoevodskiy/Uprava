# ADR-001: PostgreSQL is source of truth

## Status

Accepted

## Decision

All authoritative company state lives in PostgreSQL. Agent runtimes and caches are not sources of truth.

## Consequences

Migrations via Alembic; transactional outbox bridges to Redis Streams for delivery only.
