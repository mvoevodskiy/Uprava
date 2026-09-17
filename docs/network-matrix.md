# Network matrix — Variant A (core + data only)

| Host | SSH | Private IP | Hostname |
|------|-----|------------|----------|
| core | `vm210` | 192.168.33.210 | `uprava-core` |
| data | `vm211` | 192.168.33.211 | `uprava-data` |

External (EDGE): `uprava-dev.mp.aaa0.ru` → `http://192.168.33.210:8000`

| From | To | Allow |
|------|-----|-------|
| Owner / EDGE | uprava-core | HTTPS via EDGE (pending) or LAN `:8000` / SSH |
| uprava-core | uprava-data | PostgreSQL 5432, Redis 6379 (private bind) |
| uprava-data | Internet | Deny (except backup egress if required) |
| Internet | uprava-data | Deny |
| Workers | Data | N/A (no workers VPS in A) |

Staging / workers / observe matrix: deferred until post-A infra expansion.
