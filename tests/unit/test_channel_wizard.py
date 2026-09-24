"""Channel shop wizard FSM Wave 0 stubs (CHAT-02 / unit).

Unskip when domain/channels/wizard step machine lands (plan 06-07).
Skip reason locked: `M5 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M5 Wave 0 stub — unskip in later plan")


@_SKIP
def test_channel_wizard_owner_directed_steps():
    """Wizard step transitions for OWNER_DIRECTED (CHAT-02)."""
    assert False, "unskip in plan 06-07"


@_SKIP
def test_channel_wizard_client_delivery_steps():
    """Wizard step transitions for CLIENT_DELIVERY (CHAT-02)."""
    assert False, "unskip in plan 06-07"


@_SKIP
def test_channel_wizard_autonomous_reject():
    """autonomous_pipeline intake is rejected (CHAT-02 / D-09)."""
    assert False, "unskip in plan 06-07"
