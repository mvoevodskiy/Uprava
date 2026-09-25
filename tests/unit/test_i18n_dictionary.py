"""i18n dictionary keys from UI-SPEC (D-19/D-21)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

RU_JSON = Path(__file__).resolve().parents[2] / "apps" / "web" / "i18n" / "ru.json"

# Minimum key set from 03-UI-SPEC + 04-UI-SPEC Copywriting Contract (plan acceptance).
REQUIRED_KEYS = (
    "nav.approvals",
    "nav.policies",
    "nav.initiatives",
    "nav.agents",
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
    "approvals.errorNotFound",
    "gateway.deny",
    "gateway.approvalRequired",
    "gateway.openApproval",
    "gateway.notImplemented",
    "gateway.conflict",
    "gateway.inProgress",
    "gateway.error410",
    "gateway.errorGeneric",
    "gateway.changeToken",
    "gateway.changeTokenHint",
    "agents.title",
    "agents.listHeading",
    "agents.empty.heading",
    "agents.empty.body",
    "agents.errorLoad",
    "agents.card.heading",
    "agents.credentials.heading",
    "agents.credentials.statusActive",
    "agents.credentials.statusNone",
    "agents.credentials.statusRevoked",
    "agents.credentials.issue",
    "agents.credentials.revoke",
    "agents.credentials.revokeConfirm",
    "agents.credentials.revealHelper",
    "agents.credentials.tokenLabel",
    "agents.toast.issued",
    "agents.toast.revoked",
    "agents.fields.id",
    # Phase 6 Channels (06-UI-SPEC / CHAT-01..02)
    "nav.channels",
    "nav.ceoChat",
    "channels.title",
    "channels.status.heading",
    "channels.telegram",
    "channels.vk",
    "channels.status.bound",
    "channels.status.unbound",
    "channels.status.disabled",
    "channels.botParallelHint",
    "channels.bind",
    "channels.bindHint",
    "channels.allowlist.heading",
    "channels.allowlist.empty.heading",
    "channels.allowlist.empty.body",
    "channels.allowlist.peerId",
    "channels.allowlist.revoke",
    "channels.allowlist.revokeConfirm",
    "channels.toast.revoked",
    "channels.brief.heading",
    "channels.brief.helper",
    "channels.brief.timezone",
    "channels.brief.slot",
    "channels.brief.addSlot",
    "channels.brief.removeSlot",
    "channels.brief.save",
    "channels.toast.briefSaved",
    "channels.errorLoad",
    "common.tokenBodyChannels",
    # Phase 6 CEO Chat (06-UI-SPEC / CHAT-03)
    "ceoChat.title",
    "ceoChat.history.heading",
    "ceoChat.empty.heading",
    "ceoChat.empty.body",
    "ceoChat.role.owner",
    "ceoChat.role.agent",
    "ceoChat.composer.label",
    "ceoChat.send",
    "ceoChat.sending",
    "ceoChat.reload",
    "ceoChat.errorLoad",
    "ceoChat.errorSend",
    "ceoChat.gatewayHint",
    "common.tokenBodyCeoChat",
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
    """D-19/D-21 + Phase 4: nav/gateway/agents + Phase 3 keys in ru.json."""
    assert RU_JSON.is_file(), f"missing {RU_JSON}"
    data = json.loads(RU_JSON.read_text(encoding="utf-8"))
    flat = _flatten(data)
    missing = [k for k in REQUIRED_KEYS if k not in flat]
    assert missing == [], f"missing i18n keys: {missing}"


def test_ceo_chat_owner_pages_exist():
    """06-10: CEO Chat Owner Web surface files must exist."""
    web = Path(__file__).resolve().parents[2] / "apps" / "web"
    assert (web / "ceo-chat.html").is_file(), "missing apps/web/ceo-chat.html"
    assert (web / "js" / "ceo-chat.js").is_file(), "missing apps/web/js/ceo-chat.js"


# Phase 7 Finance UI (07-UI-SPEC / SPEC-17) — plan 07-10
_FINANCE_KEYS = (
    "nav.finance",
    "common.tokenBodyFinance",
    "finance.title",
    "finance.metrics.heading",
    "finance.commercial.heading",
    "finance.commercial.helper",
    "finance.owner.disclaimer",
    "finance.nullAsZero",
    "finance.ratio.label",
    "finance.metric.revenue",
    "finance.metric.revenueFormula",
    "finance.metric.margin",
    "finance.metric.marginFormula",
    "finance.metric.aiCost",
    "finance.metric.aiCostFormula",
    "finance.metric.aiCostRatio",
    "finance.metric.aiCostRatioFormula",
    "finance.metric.cac",
    "finance.metric.cacFormula",
    "finance.metric.conversion",
    "finance.metric.conversionFormula",
    "finance.metric.pipeline",
    "finance.metric.pipelineFormula",
    "finance.metric.refunds",
    "finance.metric.refundsFormula",
    "finance.metric.payback",
    "finance.metric.paybackFormula",
    "finance.metric.capitalEfficiency",
    "finance.metric.capitalEfficiencyFormula",
    "finance.metric.developmentCostPerDelivery",
    "finance.metric.developmentCostPerDeliveryFormula",
    "finance.threshold.heading",
    "finance.threshold.label",
    "finance.threshold.helper",
    "finance.threshold.save",
    "finance.toast.thresholdSaved",
    "finance.stopLoss.heading",
    "finance.stopLoss.ok",
    "finance.stopLoss.breach",
    "finance.stopLoss.hardBlock",
    "finance.stopLoss.killPayments",
    "finance.stopLoss.killOutbound",
    "finance.openApproval",
    "finance.proposals.heading",
    "finance.proposals.empty.heading",
    "finance.proposals.empty.body",
    "finance.reload",
    "finance.errorLoad",
    "finance.errorSaveThreshold",
    "enums.proposalType.scale",
    "enums.proposalType.pivot",
    "enums.proposalType.close",
    "enums.proposalType.pause",
)


def test_ru_json_contains_finance_keys():
    """SPEC-17: finance.* i18n keys present; null→0 copy contract (plan 07-10)."""
    assert RU_JSON.is_file(), f"missing {RU_JSON}"
    data = json.loads(RU_JSON.read_text(encoding="utf-8"))
    flat = _flatten(data)
    missing = [k for k in _FINANCE_KEYS if k not in flat]
    assert missing == [], f"missing finance i18n keys: {missing}"
    assert "finance.nullAsZero" in flat
    assert data["finance"]["nullAsZero"]  # non-empty null→0 contract copy


def test_finance_owner_pages_exist():
    """SPEC-17: Finance Owner Web surface files must exist (plan 07-10)."""
    web = Path(__file__).resolve().parents[2] / "apps" / "web"
    assert (web / "finance.html").is_file(), "missing apps/web/finance.html"
    assert (web / "js" / "finance.js").is_file(), "missing apps/web/js/finance.js"
    assert (web / "js" / "nav.js").is_file(), "missing apps/web/js/nav.js"


def test_tool_map_has_finance_gateway_ids():
    """D-26: tool-map binds economics.commercial_ai_cost.get + proposal.list."""
    tool_map = (
        Path(__file__).resolve().parents[2] / "apps" / "web" / "js" / "tool-map.js"
    )
    text = tool_map.read_text(encoding="utf-8")
    assert "economics.commercial_ai_cost.get" in text
    assert "proposal.list" in text
    assert "settings.commercial_ai_cost_ratio_threshold.update" in text

