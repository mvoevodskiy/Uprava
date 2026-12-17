package uprava.authz_test

import data.uprava.authz
import rego.v1

now := 1000

base_settings := {
	"spend_single_minor": 3000000, "refund_limit_minor": 0, "invoice_autolimit_minor": 50000000,
	"hire_temp_max_minor": 0, "discount_limit_bps": 1000, "totp_threshold_minor": 50000000, "merge_reviews": 2,
}

open_switches := {"finance_blocked": false, "payments_blocked": false, "external_writes_blocked": false}

req(action) := {
	"actor": {"kind": "agent", "id": "a1"}, "action": action, "settings": base_settings,
	"switches": open_switches, "metrics": {"ratio_state": "ok"}, "rules": [], "now_ns": now,
}

spend(level, amount) := {"class": "spend", "level": level, "amount_minor": amount, "company_id": "a", "portfolio": "commercial"}

test_default_deny_unknown_class if {
	d := authz.decision with input as req({"class": "rm.rf", "level": "L3"})
	not d.allow
	"unknown_class" in d.reasons
}

test_l1_spend_needs_card if {
	d := authz.decision with input as req(spend("L1", 100))
	not d.allow
	d.require_card
}

test_l2_spend_within_limit_runs_itself if {
	authz.allow with input as req(spend("L2", 3000000))
}

test_l2_spend_over_limit_needs_card if {
	d := authz.decision with input as req(spend("L2", 3000001))
	d.require_card
}

test_empty_refund_limit_keeps_card if {
	d := authz.decision with input as req({"class": "refund", "level": "L3", "amount_minor": 1, "company_id": "a"})
	d.require_card
}

test_switch_beats_level if {
	r := object.union(req(spend("L3", 1)), {"switches": {"finance_blocked": true}})
	d := authz.decision with input as r
	not d.allow
	not d.require_card
	"switch_finance" in d.reasons
}

test_missing_switch_state_fails_closed if {
	r := json.remove(req(spend("L2", 1)), ["switches"])
	d := authz.decision with input as r
	"switch_finance" in d.reasons
}

test_ratio_exceeded_blocks_commercial_spend if {
	r := object.union(req(spend("L2", 1)), {"metrics": {"ratio_state": "exceeded"}})
	d := authz.decision with input as r
	"ratio_exceeded" in d.reasons
}

test_owner_only_never_autonomous_even_l3 if {
	d := authz.decision with input as req({"class": "constitution.change", "level": "L3", "company_id": "a"})
	not d.allow
	d.require_card
}

owner_card := {"status": "APPROVED", "by_owner": true, "params_hash_matches": true, "expires_at_ns": 2000, "channel": "web"}

test_owner_card_allows if {
	r := object.union(req({"class": "capital.transfer", "level": "L1", "amount_minor": 100, "company_id": "a"}), {"card": owner_card})
	authz.allow with input as r
}

test_expired_card_denied if {
	c := object.union(owner_card, {"expires_at_ns": 999})
	r := object.union(req({"class": "capital.transfer", "level": "L1", "amount_minor": 1, "company_id": "a"}), {"card": c})
	d := authz.decision with input as r
	"card_expired" in d.reasons
}

test_params_substitution_denied if {
	c := object.union(owner_card, {"params_hash_matches": false})
	r := object.union(req({"class": "capital.transfer", "level": "L1", "amount_minor": 1, "company_id": "a"}), {"card": c})
	d := authz.decision with input as r
	"card_params_changed" in d.reasons
}

test_miniapp_money_above_threshold_needs_totp if {
	c := object.union(owner_card, {"channel": "telegram_miniapp"})
	a := {"class": "capital.transfer", "level": "L1", "amount_minor": 50000001, "company_id": "a"}
	d := authz.decision with input as object.union(req(a), {"card": c})
	"totp_required" in d.reasons
	authz.allow with input as object.union(req(a), {"card": object.union(c, {"totp_verified": true})})
}

test_miniapp_money_at_threshold_no_totp if {
	c := object.union(owner_card, {"channel": "telegram_miniapp"})
	a := {"class": "capital.transfer", "level": "L1", "amount_minor": 50000000, "company_id": "a"}
	authz.allow with input as object.union(req(a), {"card": c})
}

test_bot_money_above_threshold_denied_without_totp if {
	c := object.union(owner_card, {"channel": "telegram_bot"})
	a := {"class": "payment.outgoing", "level": "L1", "amount_minor": 50000001, "company_id": "a"}
	d := authz.decision with input as object.union(req(a), {"card": c})
	"totp_required" in d.reasons
	not authz.allow with input as object.union(req(a), {"card": c})
}

test_bot_money_at_threshold_allowed if {
	c := object.union(owner_card, {"channel": "telegram_bot"})
	a := {"class": "payment.outgoing", "level": "L1", "amount_minor": 50000000, "company_id": "a"}
	authz.allow with input as object.union(req(a), {"card": c})
}

rule := {"company_id": "a", "action_type": "spend", "max_amount_minor": 9000000, "expires_at_ns": 5000}

test_always_allow_rule_applies_only_at_l3 if {
	authz.allow with input as object.union(req(spend("L3", 5000000)), {"rules": [rule]})
	d := authz.decision with input as object.union(req(spend("L2", 5000000)), {"rules": [rule]})
	d.require_card
}

test_always_allow_rule_other_company_or_expired_ignored if {
	d1 := authz.decision with input as object.union(req(object.union(spend("L3", 5000000), {"company_id": "b"})), {"rules": [rule]})
	d1.require_card
	d2 := authz.decision with input as object.union(req(spend("L3", 5000000)), {"rules": [object.union(rule, {"expires_at_ns": 1000})]})
	d2.require_card
}

merge(level, protected) := {"class": "merge.main", "level": level, "protected_paths_touched": protected, "tests_green": true, "independent_reviews": 2}

test_merge_main_self_only_l3_non_protected if {
	authz.allow with input as req(merge("L3", false))
	d := authz.decision with input as req(merge("L2", false))
	d.require_card
	d2 := authz.decision with input as req(merge("L3", true))
	d2.require_card
}

# Forge merge gate (GitFlic / GitLab): a red pipeline or too few independent reviews always needs an owner card, even at L3.
test_merge_main_needs_green_and_reviews if {
	d1 := authz.decision with input as req(object.union(merge("L3", false), {"tests_green": false}))
	d1.require_card
	not d1.allow
	d2 := authz.decision with input as req(object.union(merge("L3", false), {"independent_reviews": 0}))
	d2.require_card
}

test_observer_cannot_act if {
	r := object.union(req({"class": "research", "within_budget": true}), {"actor": {"kind": "observer", "id": "o"}})
	d := authz.decision with input as r
	"observer_read_only" in d.reasons
}

test_agent_cannot_change_settings if {
	d := authz.decision with input as req({"class": "setting.change", "level": "L3"})
	"agent_cannot_change_settings" in d.reasons
}

test_internal_act_needs_accepted_order if {
	d := authz.decision with input as req({"class": "internal_act"})
	"service_order_not_accepted" in d.reasons
	authz.allow with input as req({"class": "internal_act", "order_accepted": true})
}

test_research_in_budget_any_level if {
	authz.allow with input as req({"class": "research", "level": "L1", "within_budget": true})
}

# ── outgoing bank payments (T-Bank): empty autolimit = every payment needs an owner card ──

pay(level, amount) := {"class": "payment.outgoing", "level": level, "amount_minor": amount, "company_id": "a", "portfolio": "commercial"}

test_outgoing_payment_zero_autolimit_needs_card if {
	d := authz.decision with input as req(pay("L3", 1))
	not d.allow
	d.require_card
}

test_outgoing_payment_within_autolimit_at_l2 if {
	r := object.union(req(pay("L2", 5000)), {"settings": object.union(base_settings, {"bank_payment_autolimit_minor": 10000})})
	authz.allow with input as r
}

test_outgoing_payment_over_autolimit_needs_card if {
	r := object.union(req(pay("L2", 10001)), {"settings": object.union(base_settings, {"bank_payment_autolimit_minor": 10000})})
	d := authz.decision with input as r
	d.require_card
}

test_outgoing_payment_blocked_by_payments_switch if {
	r := object.union(req(pay("L3", 1)), {"switches": {"finance_blocked": false, "payments_blocked": true, "external_writes_blocked": false}})
	d := authz.decision with input as r
	"switch_payments" in d.reasons
	not d.require_card
}
