# ADR-002: Core is a modular monolith

## Status

Accepted

## Decision

Company OS Core deploys as one FastAPI process with internal packages (`domain`, `storage`, `governance`, …). Separate deploy units: PostgreSQL/Redis, later OPA/LiteLLM/workers.

## Consequences

Simpler consistency and local DEV; split services only when proven necessary.
