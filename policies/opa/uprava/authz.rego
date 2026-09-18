# Uprava M1 authorization decision (PLT-02 / D-09 default-deny).
#
# Decision mapping (Tech Spec §43 shape):
#   - matrix row missing OR enabled=false → default deny
#   - autonomous=true → allow=true, approval_required=false
#   - approval_required=true → allow=true, approval_required=true
#     (Core continues the human gate; Approval entity is SoT)
#   - Do NOT encode health/read allow rules here (D-09 — Core bypasses OPA)
#
# kill_flags → action class mapping (D-04 OPA defense-in-depth; mirrors Settings.disable_*):
#   disable_all_external_writes → external-write / mutating §22 tools (see external_write_tools)
#   disable_financial_actions   → financial spend/refund/discount/pricing/reallocate/launch
#   disable_outbound_network    → outbound_inside_limit
#   disable_production_deploy   → protected_deploy
#   disable_self_modification   → constitution_change, material_org_restructuring
#   disable_workers             → create_temporary_subagent, replace_weak_subordinate
#
# Data path: data.uprava.approval_matrix[action_type] (PUT /v1/data/uprava/approval_matrix).
# Repo seed JSON is reference only — DB is SoT (D-14).

package uprava.authz

import rego.v1

default decision := {"allow": false, "approval_required": false, "constraints": {}}

# Mutating / external-write class (§22 tools blocked by disable_all_external_writes).
external_write_tools := {
	"create_temporary_subagent",
	"replace_weak_subordinate",
	"outbound_inside_limit",
	"pricing_test",
	"discount_inside_limit",
	"refund_inside_limit",
	"spend_inside_limit",
	"spend_above_limit",
	"launch_new_commercial_project",
	"close_project",
	"reallocate_capital",
	"material_org_restructuring",
	"constitution_change",
	"protected_deploy",
	"standard_contract",
}

financial_tools := {
	"pricing_test",
	"discount_inside_limit",
	"refund_inside_limit",
	"spend_inside_limit",
	"spend_above_limit",
	"reallocate_capital",
	"launch_new_commercial_project",
}

worker_tools := {
	"create_temporary_subagent",
	"replace_weak_subordinate",
}

self_mod_tools := {
	"constitution_change",
	"material_org_restructuring",
}

# True when a kill flag trips the relevant action class for input.action.tool.
killed if {
	input.kill_flags.disable_all_external_writes == true
	external_write_tools[input.action.tool]
}

killed if {
	input.kill_flags.disable_financial_actions == true
	financial_tools[input.action.tool]
}

killed if {
	input.kill_flags.disable_outbound_network == true
	input.action.tool == "outbound_inside_limit"
}

killed if {
	input.kill_flags.disable_production_deploy == true
	input.action.tool == "protected_deploy"
}

killed if {
	input.kill_flags.disable_self_modification == true
	self_mod_tools[input.action.tool]
}

killed if {
	input.kill_flags.disable_workers == true
	worker_tools[input.action.tool]
}

# D-08: empty capabilities deny for any matrix allow path; optional required_capability must match.
capability_ok(row) if {
	caps := object.get(input.actor, "capabilities", [])
	count(caps) > 0
	not "required_capability" in object.keys(row)
}

capability_ok(row) if {
	caps := object.get(input.actor, "capabilities", [])
	count(caps) > 0
	"required_capability" in object.keys(row)
	row.required_capability in caps
}

capability_ok(row) if {
	caps := object.get(input.actor, "capabilities", [])
	"*" in caps
}

row := data.uprava.approval_matrix[input.action.tool]

# Autonomous allow (no human gate).
decision := {"allow": true, "approval_required": false, "constraints": object.get(row, "scope", {})} if {
	not killed
	row.enabled == true
	row.autonomous == true
	capability_ok(row)
}

# Approval-required: allow through to Core gate (Approval SoT).
decision := {"allow": true, "approval_required": true, "constraints": object.get(row, "scope", {})} if {
	not killed
	row.enabled == true
	row.approval_required == true
	row.autonomous != true
	capability_ok(row)
}
