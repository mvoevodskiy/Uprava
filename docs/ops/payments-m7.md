# Payments M7 — Tochka secrets & kills (Phase 7 D-08..D-12)

**Updated:** 2026-09-25 (plan-phase prep)  
**Host:** Core (`uprava-core`) — PSP plaintext only in runtime env from SOPS, never in Git / Agent / workers.

## Owner decisions (discuss / plan-phase)

| Decision | Lock |
|----------|------|
| PSP | Tochka Bank API |
| CI / default | **Sandbox** (`tochka_sandbox: "true"`) |
| Live money UAT | Separate Owner contour later (SPEC still requires live path capability) |
| Secrets | Keys added empty in gitignored `secrets.yml`; Owner fills values |

## Kill flags (Settings — implement in Phase 7)

| Settings field | Env | Default | Notes |
|----------------|-----|---------|-------|
| `disable_payments` | `DISABLE_PAYMENTS` | `true` | Dedicated kill (D-12); not reuse outbound |
| `disable_outbound_network` | `DISABLE_OUTBOUND_NETWORK` | (existing) | Blocks commercial outbound sends |
| `disable_financial_actions` | (existing) | — | Keep; payments also gated by `disable_payments` |

## SOPS / secrets.yml keys (values never in Git)

Store under gitignored `secrets/variant-a/secrets.yml`.  
Confirm ignore: `git check-ignore -v secrets/variant-a/secrets.yml`

| secrets.yml key | Suggested Settings / env | Purpose |
|-----------------|--------------------------|---------|
| `tochka_sandbox` | `TOCHKA_SANDBOX` | `"true"` → sandbox base URL; `"false"` → production |
| `tochka_token` | `TOCHKA_TOKEN` | Personal JWT Bearer (acquiring / day-to-day) |
| `tochka_customer_code` | `TOCHKA_CUSTOMER_CODE` | Customer code for API calls |
| `tochka_account_id` | `TOCHKA_ACCOUNT_ID` | Default account id |
| `tochka_oauth_client_id` | `TOCHKA_OAUTH_CLIENT_ID` | OAuth app (Invoice / Open Banking if needed) |
| `tochka_oauth_client_secret` | `TOCHKA_OAUTH_CLIENT_SECRET` | OAuth client secret |
| `tochka_oauth_refresh_token` | `TOCHKA_OAUTH_REFRESH_TOKEN` | OAuth refresh |
| `tochka_webhook_secret` | `TOCHKA_WEBHOOK_SECRET` | Payment webhook verify material |
| `tochka_merchant_id` | `TOCHKA_MERCHANT_ID` | Optional acquiring merchant |
| `tochka_sbp_member_id` | `TOCHKA_SBP_MEMBER_ID` | Optional SBP member |

**Never** commit plaintext tokens, paste them into chat, or put them in Alembic/DB columns. Prefer `secret_store://tochka/...` URI refs in DB (planner wires resolver like channels).

## secret_store:// URI contract (proposed)

| URI | Resolves to |
|-----|-------------|
| `secret_store://tochka/prod/token` | `Settings.tochka_token` |
| `secret_store://tochka/prod/webhook_secret` | `Settings.tochka_webhook_secret` |

Exact URI set is Claude discretion for planner; long-lived PSP secrets stay Settings/env from SOPS (same pattern as bot tokens).

## EDGE webhook (D-11)

| Path | Auth |
|------|------|
| `/v1/webhooks/payments/tochka` | Platform webhook secret / JWS verify — **no** Owner Bearer |

Public via EDGE hostname (same as channels).

## Smoke / CI

| Mode | Flag |
|------|------|
| CI | MockTransport / fixtures; no live Tochka |
| Opt-in LAN smoke | `UPRAVA_PAYMENTS_SMOKE=1` |
| Default sandbox | `tochka_sandbox: "true"` until Owner flips for live UAT |

## Owner checklist

- [ ] Fill empty `tochka_*` keys in `secrets/variant-a/secrets.yml`
- [ ] Confirm `git check-ignore -v secrets/variant-a/secrets.yml`
- [ ] Keep `tochka_sandbox: "true"` until ready for live UAT
- [ ] For Invoice API / full statement: complete Tochka OAuth app + Consent (see Tochka skill)
- [ ] After Ansible/env deploy: verify `/v1/webhooks/payments/tochka` reachable via EDGE
