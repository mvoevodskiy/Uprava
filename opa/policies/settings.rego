# Risky setting changes (v0.5 Δ8). Only the owner edits global/company settings;
# observers are read-only; personal settings only by the person; risk-raising → card.
package uprava.settings

import rego.v1

default allow := false

default require_card := false

s := input.setting

reasons contains "not_owner" if {
	s.scope in {"global", "company"}
	not input.actor.kind == "owner"
}

reasons contains "not_owner" if {
	s.scope in {"global", "company"}
	not input.actor.id == input.owner_id
}

reasons contains "not_own_personal_setting" if {
	s.scope == "user"
	not input.actor.id == input.target_person_id
}

reasons contains "override_not_allowed" if {
	input.target_scope == "company"
	s.scope != "company"
}

raises_risk if {
	s.risky
	s.risk_direction == "change"
	input.from != input.to
}

raises_risk if {
	s.risky
	s.risk_direction == "increase"
	num(input.to) > num(input.from)
}

raises_risk if {
	s.risky
	s.risk_direction == "decrease"
	num(input.to) < num(input.from)
}

# null / missing counts as 0 (e.g. empty refund limit = closed)
num(x) := x if is_number(x)

else := 0

card_ok if {
	input.card.status == "APPROVED"
	input.card.by_owner == true
}

allow if {
	count(reasons) == 0
	not raises_risk
}

allow if {
	count(reasons) == 0
	raises_risk
	card_ok
}

require_card if {
	count(reasons) == 0
	raises_risk
	not card_ok
}

# A rollback is evaluated exactly like a change (from = current, to = old value).
decision := {"allow": allow, "require_card": require_card, "raises_risk": raises_risk_bool, "reasons": reasons}

raises_risk_bool if raises_risk

else := false
