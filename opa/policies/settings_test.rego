package uprava.settings_test

import data.uprava.settings
import rego.v1

owner := {"kind": "owner", "id": "m"}

totp := {"key": "confirm.totp.threshold", "scope": "company", "risky": true, "risk_direction": "increase"}

reviews := {"key": "merge.reviews", "scope": "company", "risky": true, "risk_direction": "decrease"}

ch(actor, setting, from, to) := {"actor": actor, "owner_id": "m", "setting": setting, "target_scope": "global", "from": from, "to": to}

test_lowering_risky_applies_now if {
	d := settings.decision with input as ch(owner, totp, 50000000, 30000000)
	d.allow
	not d.raises_risk
}

test_raising_risky_needs_card if {
	d := settings.decision with input as ch(owner, totp, 50000000, 100000000)
	not d.allow
	d.require_card
	settings.allow with input as object.union(ch(owner, totp, 50000000, 100000000), {"card": {"status": "APPROVED", "by_owner": true}})
}

test_decrease_direction if {
	d := settings.decision with input as ch(owner, reviews, 2, 1)
	d.require_card
}

test_observer_read_only if {
	d := settings.decision with input as ch({"kind": "observer", "id": "o"}, totp, 1, 0)
	not d.allow
	"not_owner" in d.reasons
}

test_agent_denied if {
	d := settings.decision with input as ch({"kind": "agent", "id": "a"}, totp, 1, 0)
	"not_owner" in d.reasons
}

test_override_only_for_company_scope if {
	s := {"key": "payments.daily", "scope": "global", "risky": true, "risk_direction": "increase"}
	d := settings.decision with input as object.union(ch(owner, s, 2, 1), {"target_scope": "company"})
	"override_not_allowed" in d.reasons
}

test_personal_setting_only_by_person if {
	s := {"key": "quiet.hours", "scope": "user", "risky": false, "risk_direction": "none"}
	d := settings.decision with input as object.union(ch(owner, s, null, "x"), {"target_person_id": "obs"})
	"not_own_personal_setting" in d.reasons
	settings.allow with input as object.union(ch({"kind": "observer", "id": "obs"}, s, null, "x"), {"target_person_id": "obs", "target_scope": "user"})
}

test_empty_limit_counts_as_zero if {
	s := {"key": "refund.limit", "scope": "company", "risky": true, "risk_direction": "increase"}
	d := settings.decision with input as ch(owner, s, null, 100)
	d.require_card
}

test_rollback_raising_risk_needs_card if {
	# rollback from 300 000 ₽ back to the old 500 000 ₽ is a raise
	d := settings.decision with input as ch(owner, totp, 30000000, 50000000)
	d.require_card
}

test_missing_owner_id_fails_closed if {
	d := settings.decision with input as json.remove(ch(owner, totp, 1, 0), ["owner_id"])
	not d.allow
	"not_owner" in d.reasons
}
