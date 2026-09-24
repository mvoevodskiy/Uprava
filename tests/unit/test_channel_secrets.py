"""Channel secrets URI resolve + redaction (SPEC-10 / T-06-08).

Unskipped in plan 06-02 — Settings URI map + mask helper.
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path

from apps.api.settings import Settings

_ROOT = Path(__file__).resolve().parents[2]


def test_resolve_telegram_and_vk_uris():
    from domain.secrets.store import CHANNEL_SECRET_URIS, resolve_channel_secret_uri

    settings = Settings(
        telegram_bot_token="tg-test-token-value",
        vk_bot_token="vk-test-token-value",
    )
    assert (
        resolve_channel_secret_uri(
            "secret_store://telegram/prod/bot_token", settings
        )
        == "tg-test-token-value"
    )
    assert (
        resolve_channel_secret_uri("secret_store://vk/prod/bot_token", settings)
        == "vk-test-token-value"
    )
    assert CHANNEL_SECRET_URIS["telegram"] == "secret_store://telegram/prod/bot_token"
    assert CHANNEL_SECRET_URIS["vk"] == "secret_store://vk/prod/bot_token"


def test_resolve_unknown_uri_raises():
    from domain.secrets.store import resolve_channel_secret_uri

    settings = Settings(telegram_bot_token="x")
    try:
        resolve_channel_secret_uri("secret_store://unknown/x", settings)
        raise AssertionError("expected ValueError")
    except ValueError as exc:
        assert "unknown" in str(exc).lower() or "unsupported" in str(exc).lower()


def test_mask_channel_secret_redacts_token():
    from domain.secrets.store import mask_channel_secret

    token = "123456:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw"
    masked = mask_channel_secret(token)
    assert token not in masked
    assert "***" in masked or "…" in masked or "..." in masked
    assert mask_channel_secret("") == ""
    assert mask_channel_secret(None) == ""


def test_settings_channel_kill_and_secret_fields_exist():
    s = Settings()
    assert hasattr(s, "disable_telegram")
    assert hasattr(s, "disable_vk")
    assert hasattr(s, "telegram_bot_token")
    assert hasattr(s, "vk_bot_token")
    assert hasattr(s, "channel_callback_hmac_key")
    assert hasattr(s, "telegram_webhook_secret")
    assert hasattr(s, "vk_callback_secret")
    # Safe defaults: channels killed until Owner/CI enables (parity with other disable_*).
    assert s.disable_telegram is True
    assert s.disable_vk is True


def test_secrets_yml_gitignored_and_no_live_token_in_ops():
    """Bot tokens never appear as plaintext in tracked ops sample (SPEC-10)."""
    secrets_path = _ROOT / "secrets" / "variant-a" / "secrets.yml"
    if secrets_path.exists():
        result = subprocess.run(
            ["git", "check-ignore", "-v", str(secrets_path)],
            cwd=_ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        assert result.returncode == 0, "secrets.yml must be gitignored"

    ops_path = _ROOT / "docs" / "ops" / "channels-m5.md"
    assert ops_path.is_file(), "docs/ops/channels-m5.md required"
    ops = ops_path.read_text(encoding="utf-8")
    assert "telegram_bot_token" in ops
    assert "vk_bot_token" in ops
    assert "channel_callback_hmac_key" in ops
    assert not re.search(r"\d{8,}:AA[A-Za-z0-9_-]{20,}", ops)
    assert "AAAA:" not in ops
