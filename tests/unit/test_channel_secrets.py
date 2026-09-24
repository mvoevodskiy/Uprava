"""Channel secrets / redaction Wave 0 stubs (SPEC-10 / T-6-08).

Unskip when Settings/SOPS URI resolve + redaction land (plan 06-02).
Skip reason locked: `M5 Wave 0 stub — unskip in later plan`
"""

from __future__ import annotations

import pytest

_SKIP = pytest.mark.skip(reason="M5 Wave 0 stub — unskip in later plan")


@_SKIP
def test_channel_secrets_no_plaintext():
    """Bot tokens never appear as plaintext in git/config dumps (SPEC-10)."""
    assert False, "unskip in plan 06-02"
