"""Load long-lived forge/channel/PSP secrets on Core only (D-19 / D-20 / SPEC-10).

Bot PAT never belongs in job sandbox env — workers strip GITLAB_BOT_TOKEN.
Channel bot tokens and T-Bank credentials resolve via secret_store:// URI → Settings
(not SecretReference plaintext in DB).
"""

from __future__ import annotations

import os
from typing import Any

CHANNEL_SECRET_URIS: dict[str, str] = {
    "telegram": "secret_store://telegram/prod/bot_token",
    "vk": "secret_store://vk/prod/bot_token",
    # Phase 7 §16 sales (D-13..D-16) — publish/API keys via SecretReference URI map
    "avito": "secret_store://avito/prod/access_token",
    "web": "secret_store://web/prod/publish_api_key",
    "marketplace": "secret_store://marketplace/prod/api_key",
    "social": "secret_store://social/prod/api_key",
}

# Phase 7 — T-Bank Acquiring secrets (docs/ops/payments-m7.md); DB stores URI refs only.
TBANK_SECRET_URIS: dict[str, str] = {
    "terminal_key": "secret_store://tbank/prod/terminal_key",
    "password": "secret_store://tbank/prod/password",
    "token": "secret_store://tbank/prod/token",
    "webhook_secret": "secret_store://tbank/prod/webhook_secret",
}

_URI_TO_ATTR: dict[str, str] = {
    CHANNEL_SECRET_URIS["telegram"]: "telegram_bot_token",
    CHANNEL_SECRET_URIS["vk"]: "vk_bot_token",
    CHANNEL_SECRET_URIS["avito"]: "avito_access_token",
    CHANNEL_SECRET_URIS["web"]: "web_publish_api_key",
    CHANNEL_SECRET_URIS["marketplace"]: "marketplace_api_key",
    CHANNEL_SECRET_URIS["social"]: "social_api_key",
    TBANK_SECRET_URIS["terminal_key"]: "tbank_terminal_key",
    TBANK_SECRET_URIS["password"]: "tbank_password",
    TBANK_SECRET_URIS["token"]: "tbank_token",
    TBANK_SECRET_URIS["webhook_secret"]: "tbank_webhook_secret",
}


def load_gitlab_bot_token(settings: Any | None = None) -> str:
    """Return uprava-bot PAT from Settings or Core env — never from job inject.

    Precedence: ``settings.gitlab_bot_token`` → ``GITLAB_BOT_TOKEN`` env.
    Empty string means unset (caller must fail closed before mint).
    """
    if settings is not None:
        value = getattr(settings, "gitlab_bot_token", None)
        if value is not None and str(value).strip():
            return str(value).strip()
    return (os.environ.get("GITLAB_BOT_TOKEN") or "").strip()


def resolve_channel_secret_uri(uri: str, settings: Any) -> str:
    """Map ``secret_store://telegram|vk/prod/bot_token`` to Settings plaintext.

    Long-lived messenger tokens stay in Settings/env from SOPS — DB stores URI
    refs only (channel_settings.secret_uri_*). Unknown URIs fail closed.
    """
    return _resolve_secret_store_uri(uri, settings, kind="channel")


def resolve_tbank_secret_uri(uri: str, settings: Any) -> str:
    """Map ``secret_store://tbank/prod/*`` to Settings plaintext (D-08).

    PSP credentials stay in Settings/env from SOPS — never Agent/job env.
    Unknown URIs fail closed.
    """
    return _resolve_secret_store_uri(uri, settings, kind="tbank")


def _resolve_secret_store_uri(uri: str, settings: Any, *, kind: str) -> str:
    key = (uri or "").strip()
    attr = _URI_TO_ATTR.get(key)
    if attr is None:
        raise ValueError(f"unsupported {kind} secret URI: {uri!r}")
    value = getattr(settings, attr, None)
    if value is not None and str(value).strip():
        return str(value).strip()
    env_name = attr.upper()
    return (os.environ.get(env_name) or "").strip()


def mask_channel_secret(value: str | None) -> str:
    """Redact bot token / HMAC material for logs (keep short prefix only)."""
    if value is None:
        return ""
    text = str(value)
    if not text:
        return ""
    if len(text) <= 8:
        return "***"
    return f"{text[:4]}…***"


mask_tbank_secret = mask_channel_secret
