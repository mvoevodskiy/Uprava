# Phase 01-02 SUMMARY

Completed internal Variant A deploy (no EDGE):

- Postgres+Redis on uklad-data (LAN bind)
- API+migrations on uklad-core (`192.168.33.210:8000`)
- Kill switches ON
- On-box backup + restore-test `verified_restore=true`

Deferred: nginx for `dev.mp.aaa0.ru`.
