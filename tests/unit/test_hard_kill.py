"""Wave 0 stubs: hard-kill short-circuit before OPA (D-04).

Threat: T-02 / kill bypass — Settings.disable_* must deny without any OPA HTTP call.
Unskip when PolicyService evaluates Settings before the client.
"""

from __future__ import annotations

import pytest

SKIP = pytest.mark.skip(reason="M1 Wave 0 stub — unskip in later plan")


@SKIP
def test_disable_all_external_writes_short_circuits_before_opa():
    """D-04: Settings.disable_all_external_writes=True → deny; mock OPA call count == 0."""
    # Expected: PolicyService/hard-kill evaluates Settings.disable_* before any
    # POST /v1/data/uprava/authz/decision; kill_flags still passed when OPA is reached.
    raise NotImplementedError("unskip when PolicyService hard-kill short-circuit exists")


@SKIP
def test_hard_kill_denies_without_opa_http():
    """D-04: mapped kill flag for action class trips → no httpx request to OPA."""
    raise NotImplementedError("unskip when kill-flag → action-class mapping exists")
