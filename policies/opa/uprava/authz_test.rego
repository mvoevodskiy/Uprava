package uprava.authz_test

import rego.v1

import data.uprava.authz

# (1) Missing matrix row → default deny
test_missing_matrix_row_denies if {
	result := authz.decision with input as {
		"actor": {"id": "owner", "capabilities": ["owner"]},
		"action": {"tool": "unknown_action"},
		"kill_flags": {},
	}
		with data.uprava.approval_matrix as {}

	result == {"allow": false, "approval_required": false, "constraints": {}}
}

# (2) kill_flags.disable_all_external_writes + external-write tool → deny even if matrix would allow
test_kill_flags_disable_all_external_writes_denies if {
	result := authz.decision with input as {
		"actor": {"id": "owner", "capabilities": ["owner"]},
		"action": {"tool": "outbound_inside_limit"},
		"kill_flags": {"disable_all_external_writes": true},
	}
		with data.uprava.approval_matrix as {"outbound_inside_limit": {
			"enabled": true,
			"autonomous": true,
			"approval_required": false,
			"scope": {},
		}}

	result.allow == false
	result.approval_required == false
}

# Sanity: same matrix row allows when kill flag is off
test_autonomous_allows_when_not_killed if {
	result := authz.decision with input as {
		"actor": {"id": "owner", "capabilities": ["owner"]},
		"action": {"tool": "outbound_inside_limit"},
		"kill_flags": {"disable_all_external_writes": false},
	}
		with data.uprava.approval_matrix as {"outbound_inside_limit": {
			"enabled": true,
			"autonomous": true,
			"approval_required": false,
			"scope": {},
		}}

	result == {"allow": true, "approval_required": false, "constraints": {}}
}

# Empty capabilities → deny (D-08)
test_empty_capabilities_denies if {
	result := authz.decision with input as {
		"actor": {"id": "agent", "capabilities": []},
		"action": {"tool": "research_inside_task_budget"},
		"kill_flags": {},
	}
		with data.uprava.approval_matrix as {"research_inside_task_budget": {
			"enabled": true,
			"autonomous": true,
			"approval_required": false,
			"scope": {},
		}}

	result.allow == false
}

# D-21/D-22: Owner + initiative.create R2 → allow (domain path, not §22 matrix)
test_owner_gateway_domain_allows if {
	result := authz.decision with input as {
		"actor": {"id": "owner", "capabilities": ["initiative.create"]},
		"subject": {"type": "owner", "id": "owner"},
		"action": {"tool": "initiative.create", "risk": "R2"},
		"kill_flags": {},
	}
		with data.uprava.approval_matrix as {}

	result == {"allow": true, "approval_required": false, "constraints": {}}
}

# D-22: agent subject with empty caps → deny on domain tool
test_agent_gateway_domain_denies_without_caps if {
	result := authz.decision with input as {
		"actor": {"id": "agent-1", "capabilities": []},
		"subject": {"type": "agent", "id": "agent-1"},
		"action": {"tool": "initiative.create", "risk": "R2"},
		"kill_flags": {},
	}
		with data.uprava.approval_matrix as {}

	result.allow == false
}

# Unknown domain tool → default deny
test_unknown_gateway_tool_denies if {
	result := authz.decision with input as {
		"actor": {"id": "owner", "capabilities": ["initiative.create"]},
		"subject": {"type": "owner", "id": "owner"},
		"action": {"tool": "initiative.explode", "risk": "R2"},
		"kill_flags": {},
	}
		with data.uprava.approval_matrix as {}

	result.allow == false
}

# CODE-04 / D-22: IMPLEMENTATION merge → allow without Approval
test_coding_merge_implementation_auto if {
	result := authz.decision with input as {
		"actor": {"id": "owner", "capabilities": ["coding.merge.execute"]},
		"subject": {"type": "owner", "id": "owner"},
		"action": {"tool": "coding.merge.execute", "risk": "R2"},
		"resource": {"stage": "IMPLEMENTATION"},
		"kill_flags": {},
	}
		with data.uprava.approval_matrix as {}

	result.allow == true
	result.approval_required == false
}

# CODE-04 / D-22: ACCEPTANCE merge → approval_required
test_coding_merge_acceptance_requires_approval if {
	result := authz.decision with input as {
		"actor": {"id": "owner", "capabilities": ["coding.merge.execute"]},
		"subject": {"type": "owner", "id": "owner"},
		"action": {"tool": "coding.merge.execute", "risk": "R2"},
		"resource": {"stage": "ACCEPTANCE"},
		"kill_flags": {},
	}
		with data.uprava.approval_matrix as {}

	result.allow == true
	result.approval_required == true
}
