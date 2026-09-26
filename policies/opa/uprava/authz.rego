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
#   disable_outbound_network    → outbound_inside_limit + §16 sales tools (SPEC-11)
#   disable_production_deploy   → protected_deploy
#   disable_self_modification   → constitution_change, material_org_restructuring
#   disable_workers             → create_temporary_subagent, replace_weak_subordinate
#   disable_telegram            → telegram.send (Phase 6 / D-18)
#   disable_vk                  → vk.send (Phase 6 / D-18)
#   disable_payments            → payment.* (Phase 7 / D-12; distinct from disable_financial_actions)
#   commercial_external_spend_blocked → financial + payment + outbound (Phase 7 stop-loss Q3/D-21)
#
# Data path: data.uprava.approval_matrix[action_type] (PUT /v1/data/uprava/approval_matrix).
# Repo seed JSON is reference only — DB is SoT (D-14).
#
# Gateway domain tools (D-21/D-22/D-23): keyed by action.tool + action.risk + subject.type.
# Do NOT expand §22 ACTION_TYPES for initiative.* etc. — see policies/opa/data/gateway_tools.seed.json.

package uprava.authz

import rego.v1

default decision := {"allow": false, "approval_required": false, "constraints": {}}

# Domain / runtime / approval / policy Gateway tools (not §22 matrix rows).
# Keep in sync with policies/opa/data/gateway_tools.seed.json + domain/tools/registry.py.
gateway_domain_tools := {
	"gateway.echo",
	"gateway.echo_write",
	"initiative.list",
	"initiative.get",
	"initiative.create",
	"initiative.update",
	"initiative.profile.assign",
	"initiative.stage.toggle",
	"cost.list",
	"cost.create",
	"project.list",
	"project.link_initiative",
	"project.economics.update",
	"task.list",
	"task.get",
	"task.create",
	"task.transition",
	"pipeline_profile.list",
	"economics.commercial_ai_cost.get",
	"runtime.inspect",
	"runtime.start",
	"runtime.resume",
	"runtime.cancel",
	"approval.list",
	"approval.get",
	"approval.approve",
	"approval.reject",
	"policy.list",
	"policy.always_allow",
	"policy.revoke",
	"agent.list",
	"agent.credential.list",
	"agent.credential.issue",
	"agent.credential.revoke",
	"http.get_allowlisted",
	"coding.execute",
	"coding.job.get",
	"coding.job.list",
	"coding.job.cancel",
	"browser.execute",
	"preview.create",
	"preview.get",
	"preview.destroy",
	"coding.merge.request",
	"coding.merge.execute",
	"telegram.send",
	"vk.send",
	"channel.status.get",
	"channel.allowlist.list",
	"channel.allowlist.bind_link",
	"channel.allowlist.revoke",
	"settings.brief.get",
	"settings.brief.update",
	"ceo_chat.message.list",
	"ceo_chat.ensure_session",
	"payment.create_invoice",
	"payment.confirm",
	"payment.ledger.refund",
	"payment.status.get",
	"avito.send",
	"web.publish",
	"marketplace.send",
	"social.send",
	"proposal.create",
	"proposal.apply",
	"proposal.list",
	"proposal.get",
	"proposal.execute",
}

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
	"telegram.send",
	"vk.send",
	"payment.create_invoice",
	"payment.confirm",
	"payment.ledger.refund",
	"avito.send",
	"web.publish",
	"marketplace.send",
	"social.send",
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

# Phase 7 payment Gateway money-path tools (D-12) — keep in sync with
# gateway_tools.seed.json PAYMENT_TOOLS. R0 `payment.status.get` excluded so
# status reads stay allowed under disable_payments / commercial_external_spend_blocked.
payment_tools := {
	"payment.create_invoice",
	"payment.confirm",
	"payment.ledger.refund",
}

# Phase 7 §16 commercial outbound (SPEC-11 / Pitfall 5) + legacy §22 outbound_inside_limit
outbound_network_tools := {
	"outbound_inside_limit",
	"avito.send",
	"web.publish",
	"marketplace.send",
	"social.send",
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
	outbound_network_tools[input.action.tool]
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

# Phase 6 messenger dedicated kills (D-18) — defense-in-depth with Core hard_kill
killed if {
	input.kill_flags.disable_telegram == true
	input.action.tool == "telegram.send"
}

killed if {
	input.kill_flags.disable_vk == true
	input.action.tool == "vk.send"
}

# Phase 7 payments dedicated kill (D-12) — Core Settings.disable_payments + Rego
# Distinct from disable_financial_actions (Pitfall 4). payment.* tool ids in seed.
killed if {
	input.kill_flags.disable_payments == true
	payment_tools[input.action.tool]
}

# Phase 7 stop-loss hard-block (Q3 / D-21) — fail-closed commercial spends + outbound
killed if {
	input.kill_flags.commercial_external_spend_blocked == true
	financial_tools[input.action.tool]
}

killed if {
	input.kill_flags.commercial_external_spend_blocked == true
	payment_tools[input.action.tool]
}

killed if {
	input.kill_flags.commercial_external_spend_blocked == true
	outbound_network_tools[input.action.tool]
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

# D-21/D-22/D-23: Owner Gateway domain tools — allow R0/R1/R2 when tool is known.
# coding.merge.execute is stage-gated separately (D-22 / CODE-04).
owner_gateway_domain_allow if {
	input.subject.type == "owner"
	gateway_domain_tools[input.action.tool]
	input.action.tool != "coding.merge.execute"
	input.action.risk in {"R0", "R1", "R2"}
	caps := object.get(input.actor, "capabilities", [])
	count(caps) > 0
}

# D-22: Agent Gateway tools — allow only when tool is in server-derived capabilities.
# Owner-only tools (agent.credential.*, policy.*) are absent from Agent caps → deny.
agent_gateway_domain_allow if {
	input.subject.type == "agent"
	gateway_domain_tools[input.action.tool]
	input.action.tool != "coding.merge.execute"
	input.action.risk in {"R0", "R1", "R2"}
	caps := object.get(input.actor, "capabilities", [])
	input.action.tool in caps
}

# CODE-04 / D-22: merge stage from resource.stage (IMPLEMENTATION auto; protected → Approval).
merge_stage := upper(object.get(input.resource, "stage", ""))

merge_stage_auto if {
	merge_stage == "IMPLEMENTATION"
}

merge_stage_approval_required if {
	merge_stage in {"ACCEPTANCE", "DELIVERY", "PROD", "PRODUCTION"}
}

owner_merge_execute_ok if {
	input.subject.type == "owner"
	input.action.tool == "coding.merge.execute"
	input.action.risk in {"R0", "R1", "R2"}
	caps := object.get(input.actor, "capabilities", [])
	count(caps) > 0
}

agent_merge_execute_ok if {
	input.subject.type == "agent"
	input.action.tool == "coding.merge.execute"
	input.action.risk in {"R0", "R1", "R2"}
	caps := object.get(input.actor, "capabilities", [])
	input.action.tool in caps
}

decision := {"allow": true, "approval_required": false, "constraints": {}} if {
	not killed
	owner_gateway_domain_allow
}

decision := {"allow": true, "approval_required": false, "constraints": {}} if {
	not killed
	agent_gateway_domain_allow
}

# IMPLEMENTATION — autonomous merge (no Approval).
decision := {"allow": true, "approval_required": false, "constraints": {"stage": merge_stage}} if {
	not killed
	owner_merge_execute_ok
	merge_stage_auto
}

decision := {"allow": true, "approval_required": false, "constraints": {"stage": merge_stage}} if {
	not killed
	agent_merge_execute_ok
	merge_stage_auto
}

# ACCEPTANCE / DELIVERY / prod — allow through to Core Approval gate.
decision := {"allow": true, "approval_required": true, "constraints": {"stage": merge_stage}} if {
	not killed
	owner_merge_execute_ok
	merge_stage_approval_required
}

decision := {"allow": true, "approval_required": true, "constraints": {"stage": merge_stage}} if {
	not killed
	agent_merge_execute_ok
	merge_stage_approval_required
}

# Autonomous allow (no human gate) — §22 matrix path.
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
