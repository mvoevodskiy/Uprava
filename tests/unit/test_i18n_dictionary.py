"""Wave 0 Nyquist stubs — i18n dictionary keys from UI-SPEC (D-19/D-21).

Threat: T-03-05 accepted for XSS (textContent in UI plan); Wave 0 only key presence.
Unskip in Wave 4 when apps/web/i18n/ru.json exists.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

SKIP_REASON = "M2 Wave 0 stub — unskip in later plan"

RU_JSON = Path(__file__).resolve().parents[2] / "apps" / "web" / "i18n" / "ru.json"

# Minimum key set from 03-UI-SPEC Copywriting Contract (plan acceptance).
REQUIRED_KEYS = (
    "nav.approvals",
    "nav.policies",
    "nav.initiatives",
    "initiatives.title",
    "initiatives.create.submit",
    "initiatives.empty.heading",
    "enums.initiative_type.OWNER_DIRECTED",
    "enums.initiative_type.CLIENT_DELIVERY",
    "enums.client_source.owner_provided",
    "enums.client_source.inbound",
    "approvals.title",
)


def _flatten(obj: dict, prefix: str = "") -> set[str]:
    keys: set[str] = set()
    for k, v in obj.items():
        path = f"{prefix}.{k}" if prefix else k
        if isinstance(v, dict):
            keys |= _flatten(v, path)
        else:
            keys.add(path)
    return keys


@pytest.mark.skip(reason=SKIP_REASON)
def test_ru_json_contains_required_ui_spec_keys():
    """D-19/D-21: required nav.*, initiatives.*, enums.*, approvals.* keys in ru.json."""
    assert RU_JSON.is_file(), f"missing {RU_JSON}"
    data = json.loads(RU_JSON.read_text(encoding="utf-8"))
    flat = _flatten(data)
    missing = [k for k in REQUIRED_KEYS if k not in flat]
    assert missing == [], f"missing i18n keys: {missing}"
