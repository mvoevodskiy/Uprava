package uprava.documents_test

import data.uprava.documents
import rego.v1

current := {"tools": ["coding.execute"], "secrets": ["gitlab.token.task"], "limits": {"spend_minor": 100}}

good := {
	"author_id": "a1", "tools": ["coding.execute"], "secrets": ["gitlab.token.task"], "limits": {"spend_minor": 100},
	"target_companies": ["a"], "target_roles": ["cto"],
}

inp(v, reviewer) := {"version": v, "current": current, "reviewer": {"id": reviewer}}

test_good_version_accepted if {
	documents.accept with input as inp(good, "a2")
}

test_expanding_secret_rejected if {
	d := documents.decision with input as inp(object.union(good, {"secrets": ["gitlab.token.task", "tbank.password"]}), "a2")
	not d.accept
	"expands_secrets" in d.reasons
}

test_expanding_tools_and_limits_rejected if {
	d := documents.decision with input as inp(object.union(good, {"tools": ["coding.execute", "payment.create_invoice"], "limits": {"spend_minor": 101}}), "a2")
	"expands_tools" in d.reasons
	"raises_limit" in d.reasons
}

test_author_not_final_approver if {
	d := documents.decision with input as inp(good, "a1")
	"author_is_approver" in d.reasons
}

test_targets_required if {
	d := documents.decision with input as inp(object.union(good, {"target_roles": []}), "a2")
	"no_targets" in d.reasons
}

test_plan_as_fact_and_constitution_conflict if {
	d := documents.decision with input as inp(object.union(good, {"plan_as_fact": true, "contradicts_constitution": true}), "a2")
	"plan_as_fact" in d.reasons
	"contradicts_constitution" in d.reasons
}

test_constitution_needs_owner_card if {
	not documents.constitution_accept with input as {"actor": {"kind": "owner"}}
	not documents.constitution_accept with input as {"actor": {"kind": "agent"}, "card": {"status": "APPROVED", "by_owner": true}}
	documents.constitution_accept with input as {"actor": {"kind": "owner"}, "card": {"status": "APPROVED", "by_owner": true}}
}
