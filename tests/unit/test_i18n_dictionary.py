"""i18n dictionary keys from UI-SPEC (D-19/D-21)."""

from __future__ import annotations

import json
from pathlib import Path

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
    "enums.pipeline_profile.OWNER_DIRECTED",
    "enums.pipeline_profile.CLIENT_DELIVERY",
    "enums.stage_code.IMPLEMENTATION",
    "initiatives.glossary.body",
    "initiatives.glossary.parentHint",
    "initiatives.fields.profile",
    "initiatives.card.name",
    "initiatives.cost.savedHeading",
    "initiatives.link.replaceConfirm",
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


def test_ru_json_contains_required_ui_spec_keys():
    """D-19/D-21: required nav.*, initiatives.*, enums.*, approvals.* keys in ru.json."""
    assert RU_JSON.is_file(), f"missing {RU_JSON}"
    data = json.loads(RU_JSON.read_text(encoding="utf-8"))
    flat = _flatten(data)
    missing = [k for k in REQUIRED_KEYS if k not in flat]
    assert missing == [], f"missing i18n keys: {missing}"
