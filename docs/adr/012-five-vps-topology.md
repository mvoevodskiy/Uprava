# ADR-012: Five VPS topology (target)

## Status

Accepted (full topology); Variant A deploys subset

## Decision

Target hosts: core, data, staging, workers, observe. Variant A provisions only core + data.

## Consequences

Network isolation between trust zones; expand to five hosts after M0 gate.
