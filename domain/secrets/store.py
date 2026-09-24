"""Load long-lived forge/channel secrets on Core only (D-19 / D-20 / SPEC-10).

Bot PAT never belongs in job sandbox env — workers strip GITLAB_BOT_TOKEN.
Channel bot tokens resolve via secret_store:// URI → Settings (not SecretReference).
"""

from __future__ import annotations

import os
from typing import Any

CHANNEL_SECRET_URIS: dict[str, str] = {
    "telegram": "secret_store://telegram/prod/bot_token",
    "vk": "secret_store://vk/prod/bot_token",
}

_URI_TO_ATTR: dict[str, str] = {
    CHANNEL_SECRET_URIS["telegram"]: "telegram_bot_token",
    CHANNEL_SECRET_URIS["vk"]: "vk_bot_token",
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
    key = (uri or "").strip()
    attr = _URI_TO_ATTR.get(key)
    if attr is None:
        raise ValueError(f"unsupported channel secret URI: {uri!r}")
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
