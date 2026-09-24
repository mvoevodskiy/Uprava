"""Opaque channel callback tokens Wave 0 stubs (SPEC-3 / T-6-01).

Unskip when domain/channels/callbacks mint/verify lands (plan 06-05).
Skip reason locked: `M5 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M5 Wave 0 stub — unskip in later plan")


@_SKIP
def test_channel_callback_forge_denied():
    """Forged opaque callback token is denied (SPEC-3)."""
    assert False, "unskip in plan 06-05"


@_SKIP
def test_channel_callback_replay_denied():
    """Replayed opaque callback token is denied (SPEC-3)."""
    assert False, "unskip in plan 06-05"


@_SKIP
def test_channel_callback_tamper_denied():
    """Tampered opaque callback token is denied (SPEC-3)."""
    assert False, "unskip in plan 06-05"
