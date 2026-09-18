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
