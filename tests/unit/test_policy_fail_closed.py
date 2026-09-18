"""Wave 0 stubs: OPA transport fail-closed (D-03).

Threat: T-fail-open — connect timeout / 5xx / HTTPError → deny, never allow.
Unskip when PolicyService HTTP client is wired.
"""

from __future__ import annotations

import pytest

SKIP = pytest.mark.skip(reason="M1 Wave 0 stub — unskip in later plan")


@SKIP
def test_connect_timeout_denies_with_opa_unavailable():
    """D-03: httpx.ConnectTimeout / ReadTimeout → deny with _error=opa_unavailable."""
    raise NotImplementedError("unskip when PolicyService fail-closed path exists")


@SKIP
def test_http_5xx_denies_with_opa_unavailable():
    """D-03: OPA returns 5xx → deny with _error=opa_unavailable (no fail-open)."""
    raise NotImplementedError("unskip when PolicyService maps 5xx to deny")


@SKIP
def test_http_error_denies_with_opa_unavailable():
    """D-03: httpx.HTTPError (and subclasses) → deny with _error=opa_unavailable."""
    raise NotImplementedError("unskip when PolicyService catches HTTPError")
