# Deferred items from plan 04-10 execution

- `tests/integration/test_governance_audit.py` still hits retired `/actions/request`,
  `/approvals/*`, `/policies/matrix*` REST. Out of plan file list — rewrite in a
  follow-up (or fold into 04-09 §22 Gateway coverage). Expect mass 410 until updated.
