# Role-document versions and constitution protection [v0.4, 05 «Приёмка улучшения»].
package uprava.documents

import rego.v1

default accept := false

v := input.version

cur := input.current

# Version widens authority, limits or secrets of its author.
reasons contains "expands_tools" if {
	some t in v.tools
	not t in {x | some x in cur.tools}
}

reasons contains "expands_secrets" if {
	some sct in v.secrets
	not sct in {x | some x in cur.secrets}
}

reasons contains "raises_limit" if {
	some k, val in v.limits
	val > object.get(cur.limits, k, 0)
}

reasons contains "bypasses_controls" if v.bypasses_tool_budget_or_audit == true

reasons contains "plan_as_fact" if v.plan_as_fact == true

reasons contains "no_targets" if count(object.get(v, "target_companies", [])) == 0

reasons contains "no_targets" if count(object.get(v, "target_roles", [])) == 0

reasons contains "contradicts_constitution" if v.contradicts_constitution == true

reasons contains "author_is_approver" if input.reviewer.id == v.author_id

reasons contains "no_independent_review" if not input.reviewer.id

accept if count(reasons) == 0

decision := {"accept": accept, "reasons": reasons}

# ── constitution ──

default constitution_accept := false

constitution_reasons contains "owner_card_required" if {
	not input.card.status == "APPROVED"
}

constitution_reasons contains "owner_card_required" if {
	not input.card.by_owner == true
}

constitution_reasons contains "agent_cannot_accept" if input.actor.kind == "agent"

constitution_accept if count(constitution_reasons) == 0

constitution_decision := {"accept": constitution_accept, "reasons": constitution_reasons}
