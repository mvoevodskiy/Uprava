# Payments M7 — T-Bank (Т-Банк) secrets & kills (Phase 7 D-08..D-12)

**Updated:** 2026-09-25 (07-12 Nyquist close — dual live smoke **finalized**; CI stays `-m "not lan"`)  
**Host:** Core (`uprava-core`) — PSP plaintext only in runtime env from SOPS, never in Git / Agent / workers.

## Owner decisions

| Decision | Lock |
|----------|------|
| PSP | **T-Bank** (Т-Банк) Acquiring / Business API |
| CI / default | **Sandbox/test** (`tbank_sandbox: "true"`) |
| Live money UAT | Separate Owner contour later (SPEC still requires live path capability) |
| Secrets | Empty keys in gitignored `secrets.yml`; Owner fills |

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
| `tbank_sandbox` | `TBANK_SANDBOX` | `"true"` → test/acquiring sandbox host; `"false"` → production |
| `tbank_terminal_key` | `TBANK_TERMINAL_KEY` | Acquiring TerminalKey (primary create path) |
| `tbank_password` | `TBANK_PASSWORD` | Acquiring Password (Token = SHA-256 of sorted params + Password) |
| `tbank_token` | `TBANK_TOKEN` | Optional Business/Open API bearer if used beyond Kassa |
| `tbank_webhook_secret` | `TBANK_WEBHOOK_SECRET` | Optional dedicated notify secret; often same as Password for Token verify |
| `tbank_merchant_id` | `TBANK_MERCHANT_ID` | Optional merchant / shop id |
| `tbank_customer_code` | `TBANK_CUSTOMER_CODE` | Optional multi-account / customer code |
| `tbank_account_id` | `TBANK_ACCOUNT_ID` | Optional default account |
| `tbank_oauth_client_id` | `TBANK_OAUTH_CLIENT_ID` | Optional OAuth app (if Business API needs it) |
| `tbank_oauth_client_secret` | `TBANK_OAUTH_CLIENT_SECRET` | Optional OAuth secret |
| `tbank_oauth_refresh_token` | `TBANK_OAUTH_REFRESH_TOKEN` | Optional OAuth refresh |
| `tbank_sbp_member_id` | `TBANK_SBP_MEMBER_ID` | Optional SBP member |

**Never** commit plaintext secrets, paste them into chat, or store in Alembic/DB columns. Prefer `secret_store://tbank/...` URI refs in DB.

## secret_store:// URI contract (proposed)

| URI | Resolves to |
|-----|-------------|
| `secret_store://tbank/prod/terminal_key` | `Settings.tbank_terminal_key` |
| `secret_store://tbank/prod/password` | `Settings.tbank_password` |
| `secret_store://tbank/prod/token` | `Settings.tbank_token` |
| `secret_store://tbank/prod/webhook_secret` | `Settings.tbank_webhook_secret` |

## EDGE webhook (D-11)

| Path | Auth | Response |
|------|------|----------|
| `POST /v1/webhooks/payments/tbank` | Notification **Token** = SHA-256(sorted root scalars + Password); optional `tbank_webhook_secret` alias — **no** Owner Bearer | Plain text `OK` |

Public EDGE URL (same hostname as channels):

```text
https://uprava-dev.mp.aaa0.ru/v1/webhooks/payments/tbank
```

Confirm statuses (`CONFIRMED` / `AUTHORIZED`) → domain `confirm_payment` → Project `paid`. Dedupe on `PaymentId` (idempotent ledger). Invalid Token → 401; no ledger write.

## Primary create path (locked for planner)

- Gateway `payment.create_invoice` → T-Bank Acquiring **`Init`** (payment URL / PaymentId)
- Confirm via Notification webhook → `payment.confirm` → Project paid
- Amounts at PSP boundary: follow T-Bank docs (**kopecks** for classic Acquiring `Amount`) — convert from Core `*_minor` only in adapter
- CI: `httpx.MockTransport`; never live charge by default

Official docs (confirm at implement): [developer.tbank.ru](https://developer.tbank.ru/) / Kassa Acquiring API (hosts historically `securepay.tinkoff.ru` / test host — verify current base URLs in docs).

## Smoke / CI (D-30 dual live UAT)

| Mode | Flag / mark | Notes |
|------|-------------|-------|
| CI default | `pytest -m "not lan"` | MockTransport / fixtures; **never** live T-Bank |
| Opt-in LAN smoke | `UPRAVA_PAYMENTS_SMOKE=1` + `@pytest.mark.lan` | Sandbox TerminalKey+Password; small amount only |
| Default sandbox | `tbank_sandbox: "true"` | Until Owner flips for live money UAT |

**Both live UAT paths are implemented and collectable** (SPEC-06 / D-30). CI never runs them (`-m "not lan"`). Owner runs opt-in smoke after secrets + EDGE Notification URL:

1. **AUTONOMOUS commercial** — Gateway `payment.create_invoice` on `AUTONOMOUS_COMMERCIAL` Project → Core Notification webhook confirm → Project `paid`  
   Test: `tests/integration/test_gateway_payments.py::test_gateway_payments_smoke_autonomous_lan`
2. **Child CLIENT_DELIVERY** (`client_source=autonomous_pipeline`) — system-path `create_autonomous_pipeline_child` → invoice on child Project → same webhook → Project `paid`  
   Test: `tests/integration/test_gateway_payments.py::test_gateway_payments_smoke_child_client_delivery_lan`  
   Shop wizard still rejects manual `autonomous_pipeline`.

Smoke requires `TBANK_TERMINAL_KEY` + `TBANK_PASSWORD` (sandbox preferred via `TBANK_SANDBOX=true`). Amount: **1000 minor (10 RUB)**. Tests perform Init + Token-verified webhook confirm in-process (no Owner click required for Core path); for true PSP settlement Owner can still pay the returned `payment_url` on the sandbox contour.

```bash
# CI (safe — MockTransport only)
.venv/bin/pytest tests/integration/test_payments_webhook.py tests/integration/test_gateway_payments.py -q -m "not lan"

# Opt-in dual live smoke (Owner secrets exported / Core env from SOPS)
UPRAVA_PAYMENTS_SMOKE=1 .venv/bin/pytest tests/integration/test_gateway_payments.py -q -m lan
```

### Delivery gate (07-08)

- AUTONOMOUS + `CLIENT_DELIVERY`/`autonomous_pipeline` coding denied until Project `paid` (`delivery_gate` + `coding.execute`)
- `OWNER_SPONSORED_COMMERCIAL` may start unpaid
- Child spawn is **system/Gateway only** — not Owner wizard

## Owner checklist

- [ ] Fill empty `tbank_*` keys in `secrets/variant-a/secrets.yml` (at least `terminal_key` + `password` for Acquiring)
- [ ] Confirm `git check-ignore -v secrets/variant-a/secrets.yml`
- [ ] Keep `tbank_sandbox: "true"` until ready for live money UAT
- [ ] Register Notification URL → EDGE `/v1/webhooks/payments/tbank`
- [ ] After Ansible/env deploy: verify webhook reachable via EDGE
- [ ] Dual smoke: `UPRAVA_PAYMENTS_SMOKE=1` + `-m lan` — AUTONOMOUS **and** child CLIENT_DELIVERY both green
- [x] Automated CI path never live-charges (default `-m "not lan"`; sandbox Settings default)
