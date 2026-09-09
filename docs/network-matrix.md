# Network matrix — Variant A (core + data only)

| From | To | Allow |
|------|-----|-------|
| Owner / EDGE | company-core | HTTPS/API (443) or SSH |
| company-core | company-data | PostgreSQL 5432, Redis 6379 (private) |
| company-data | Internet | Deny (except backup egress if required) |
| Internet | company-data | Deny |
| Workers | Data | N/A (no workers VPS in A) |

Staging / workers / observe matrix: deferred until post-A infra expansion.
