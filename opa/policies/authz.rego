# Uprava action authorization — default deny (v0.4 05, v0.5 Δ6/Δ7).
# Output: data.uprava.authz.decision = {"allow", "require_card", "reasons"}.
# The level is a ceiling, switches beat any level, doubt closes with a refusal.
package uprava.authz

import rego.v1

# Action classes that always need the owner regardless of level (Δ7).
owner_only_classes := {
	"capital.transfer", "unit.create", "company.close", "department.scope_change",
	"constitution.change", "protected.deploy", "merge.protected", "switch.unlock",
	"authority.expand", "treasury.owner_payout", "legal.nonstandard", "spend.over_limit",
}

# Classes an agent may run itself at L2+ when inside the limit from settings.
# Value = settings field with the limit; an empty/absent limit keeps the class at L1.
limited_classes := {
	"spend": "spend_single_minor",
	"refund": "refund_limit_minor",
	"invoice.create": "invoice_autolimit_minor",
	"hire.temp": "hire_temp_max_minor",
	"payment.outgoing": "bank_payment_autolimit_minor",
}

money_classes := {"spend", "refund", "invoice.create", "hire.temp", "capital.transfer", "treasury.owner_payout", "spend.over_limit", "payment.outgoing"}

# Channels where money above the TOTP threshold needs a verified TOTP code. The bot cannot take a code at all, so for
# telegram_bot such an approval is always denied and the owner finishes it in the Mini App or the web cabinet.
totp_channels := {"telegram_miniapp", "telegram_bot"}

commercial_external := {"spend", "sales.outbound", "hire.temp", "marketing.paid"}

level_rank := {"L1": 1, "L2": 2, "L3": 3}

act := input.action

level := act.level if level_rank[act.level]

else := "L1"

# ── hard denials ──
# Note: absent switch/flag values fail closed (`not x == false`), never open.

reasons contains "unknown_actor" if not input.actor.kind in {"owner", "agent", "system", "observer"}

reasons contains "observer_read_only" if input.actor.kind == "observer"

reasons contains "agent_cannot_change_settings" if {
	input.actor.kind == "agent"
	startswith(act.class, "setting.")
}

reasons contains "switch_finance" if {
	act.class in money_classes
	not input.switches.finance_blocked == false
}

reasons contains "switch_payments" if {
	startswith(act.class, "payment.")
	not input.switches.payments_blocked == false
}

reasons contains "switch_external_writes" if {
	act.external == true
	not input.switches.external_writes_blocked == false
}

reasons contains "ratio_exceeded" if {
	act.class in commercial_external
	act.portfolio == "commercial"
	input.metrics.ratio_state == "exceeded"
}

reasons contains "card_expired" if {
	input.card
	input.card.status == "APPROVED"
	input.card.expires_at_ns <= input.now_ns
}

reasons contains "card_params_changed" if {
	input.card
	not input.card.params_hash_matches == true
}

reasons contains "totp_required" if {
	input.card.status == "APPROVED"
	input.card.channel in totp_channels
	act.class in money_classes
	act.amount_minor > input.settings.totp_threshold_minor
	not input.card.totp_verified == true
}

reasons contains "service_order_not_accepted" if {
	act.class == "internal_act"
	not act.order_accepted == true
}

reasons contains "unknown_class" if not known_class

known_class if act.class in owner_only_classes

known_class if limited_classes[act.class]

known_class if act.class in {"research", "sales.outbound", "discount", "merge.main", "internal_act", "contract.standard"}

known_class if startswith(act.class, "payment.")

known_class if startswith(act.class, "setting.")

# ── paths to allow ──

owner_card_approved if {
	input.card.status == "APPROVED"
	input.card.by_owner == true
	input.card.params_hash_matches == true
	input.card.expires_at_ns > input.now_ns
}

# Research inside budget runs itself at any level.
autonomous if {
	act.class == "research"
	act.within_budget == true
}

autonomous if {
	act.class == "contract.standard"
	level_rank[level] >= 2
}

# Internal act: accepted service order is the confirmation [v0.4, 05].
autonomous if act.class == "internal_act"

autonomous if {
	field := limited_classes[act.class]
	level_rank[level] >= 2
	limit := input.settings[field]
	is_number(limit)
	limit > 0
	act.amount_minor <= limit
}

autonomous if {
	act.class == "discount"
	level_rank[level] >= 2
	input.settings.discount_limit_bps > 0
	act.discount_bps <= input.settings.discount_limit_bps
}

autonomous if {
	act.class == "sales.outbound"
	level_rank[level] >= 2
	act.within_touch_limits == true
	act.quiet_hours == false
}

# L3: non-protected merge after independent reviews and green tests.
autonomous if {
	act.class == "merge.main"
	level == "L3"
	act.protected_paths_touched == false
	act.tests_green == true
	act.independent_reviews >= input.settings.merge_reviews
}

# L3: delegated «Всегда разрешать» rule — one action type, company-bound, not expired.
autonomous if {
	level == "L3"
	some r in input.rules
	r.company_id == act.company_id
	r.action_type == act.class
	not r.revoked
	r.expires_at_ns > input.now_ns
	rule_amount_ok(r)
}

rule_amount_ok(_) if not act.amount_minor

rule_amount_ok(r) if act.amount_minor <= r.max_amount_minor

# ── decision ──

default allow := false

allow if {
	count(reasons) == 0
	owner_card_approved
}

allow if {
	count(reasons) == 0
	input.actor.kind in {"agent", "system"}
	not act.class in owner_only_classes
	autonomous
}

require_card if {
	count(reasons) == 0
	not allow
}

decision := {
	"allow": allow,
	"require_card": require_card,
	"reasons": reasons,
}

default require_card := false
