# Network matrix — Variant A (core + data only)

| Host | SSH | Private IP | Hostname |
|------|-----|------------|----------|
| core | `vm210` | 192.168.33.210 | `uklad-core` |
| data | `vm211` | 192.168.33.211 | `uklad-data` |

External (EDGE): `uklad-dev.mp.aaa0.ru` → `http://192.168.33.210:8000`

| From | To | Allow |
|------|-----|-------|
| Owner / EDGE | uklad-core | HTTPS via EDGE (pending) or LAN `:8000` / SSH |
| uklad-core | uklad-data | PostgreSQL 5432, Redis 6379 (private bind) |
| uklad-data | Internet | Deny (except backup egress if required) |
| Internet | uklad-data | Deny |
| Workers | Data | N/A (no workers VPS in A) |

Staging / workers / observe matrix: deferred until post-A infra expansion.
