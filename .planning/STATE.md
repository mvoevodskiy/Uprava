# STATE — Company OS

## Status

M0 implemented locally. Domain decisions on work modes / CLIENT_DELIVERY / shared coding kernel / always-on development cost **locked in specs + ADR-021 + this planning set** (2026-09-09).

## Now

- Ready for Variant A deploy (needs Owner SSH) or Phase 3 schema design when prioritized
- GSD: run `/gsd-plan-phase` for Phase 1 or Phase 3 when starting execution

## Blocked

- Production deploy waiting on Owner SSH / Ansible host access

## Decisions log (recent)

| Date | Decision |
|------|----------|
| 2026-09-09 | Four product modes; external clients own or pipeline-found; one coding kernel; always track dev cost; P&L isolation kept |
| 2026-09-09 | ADR-021 accepted; Bootstrap §8/§10/§15/§44, Technical Spec §13A/§69, настройки §3 updated |
| 2026-09-09 | Orch mechanics → worker/integration layer, not Core SoT |

## Open questions

- Prefer OpenHands-first vs Node orch-sidecar-first for CODE-02 (decide at Phase 5 plan)
- Whether CLIENT_DELIVERY is always separate Initiative vs stage-only under AUTONOMOUS (both allowed; default TBD per case)

## References

- `.planning/PROJECT.md`, `REQUIREMENTS.md`, `ROADMAP.md`
- `docs/adr/021-initiative-modes-coding-kernel.md`
- `spec/Company_OS_v0.2_Bootstrap_Specification.md`
- `spec/Company_OS_TECHNICAL_SPEC_v0.2.md`
- `spec/CompanyOS — настройки проекта.md`

---
*Last updated: 2026-09-09*
