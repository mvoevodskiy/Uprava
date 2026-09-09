# ADR-011: Existing nginx remains external edge

## Status

Accepted

## Decision

TLS termination and public routing stay on the existing nginx VPS. Company OS does not take unrestricted root on EDGE.

## Consequences

Nginx changes via controlled deployment; Core only receives proxied traffic.
