# STATE — Уклад

## Status

Phase 1 Variant A **deployed including EDGE** (2026-09-11): `https://uklad-dev.mp.aaa0.ru` → uklad-core LAN `:8000`. Health/ready/version return 200.

## Now

- Close Phase 1 / proceed to Phase 2 (OPA) or Phase 3 (Initiative schema)
- Optional: off-box encrypted backup destination (still TODO)

## Blocked

- (none for Variant A ingress)

## Decisions log (recent)

| Date | Decision |
|------|----------|
| 2026-09-10 | vm210→uklad-core (192.168.33.210), vm211→uklad-data (192.168.33.211) |
| 2026-09-10 | API LAN-only `:8000`; no EDGE in this pass |
| 2026-09-10 | On-box backup+restore-test on data; off-box encrypted storage still TODO |
| 2026-09-09 | Four product modes; external clients own or pipeline-found; one coding kernel; always track dev cost; P&L isolation kept |
| 2026-09-09 | ADR-021 accepted |

## Open questions

- Prefer OpenHands-first vs Node orch-sidecar-first for CODE-02 (decide at Phase 5 plan)
- Whether CLIENT_DELIVERY is always separate Initiative vs stage-only under AUTONOMOUS (both allowed; default TBD per case)

## References

- `infra/ansible/README.md`
- `.planning/phases/01-variant-a-production-spine/CONTEXT.md`
- `.planning/PROJECT.md`, `REQUIREMENTS.md`, `ROADMAP.md`

---
*Last updated: 2026-09-10*
