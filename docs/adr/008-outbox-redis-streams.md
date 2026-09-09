# ADR-008: Transactional Outbox + Redis Streams

## Status

Accepted

## Decision

Domain writes and outbox inserts share one DB transaction. A dispatcher publishes to Redis Streams. Kafka is out of scope for bootstrap.

## Consequences

At-least-once delivery; consumers must be idempotent (M3+).
