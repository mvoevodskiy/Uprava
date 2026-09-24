"""CI MockTransport helpers for Telegram + VK channel adapters (D-20)."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import parse_qs

import httpx

from integrations.channels.telegram import TELEGRAM_API_HOST
from integrations.channels.vk import VK_API_HOST


@dataclass
class MockTelegramTransport:
    """Records sendMessage / answerCallbackQuery calls to api.telegram.org."""

    bot_token: str = "test-tg-token"
    send_calls: list[dict[str, Any]] = field(default_factory=list)
    answer_calls: list[dict[str, Any]] = field(default_factory=list)
    next_message_id: int = 1000

    def handler(self, request: httpx.Request) -> httpx.Response:
        host = request.url.host or ""
        if host != TELEGRAM_API_HOST:
            return httpx.Response(404, json={"ok": False, "description": f"host {host}"})
        path = request.url.path
        method = request.method.upper()
        if method != "POST":
            return httpx.Response(405, json={"ok": False, "description": "method"})

        prefix = f"/bot{self.bot_token}/"
        if not path.startswith(prefix):
            return httpx.Response(401, json={"ok": False, "description": "Unauthorized"})

        action = path[len(prefix) :]
        try:
            body = json.loads(request.content.decode("utf-8") or "{}")
        except (json.JSONDecodeError, UnicodeDecodeError):
            body = {}

        if action == "sendMessage":
            self.send_calls.append(dict(body))
            mid = self.next_message_id
            self.next_message_id += 1
            return httpx.Response(
                200,
                json={
                    "ok": True,
                    "result": {
                        "message_id": mid,
                        "chat": {"id": body.get("chat_id")},
                        "text": body.get("text"),
                    },
                },
            )
        if action == "answerCallbackQuery":
            self.answer_calls.append(dict(body))
            return httpx.Response(200, json={"ok": True, "result": True})
        return httpx.Response(
            404, json={"ok": False, "description": f"unknown method {action}"}
        )


@dataclass
class MockVkTransport:
    """Records messages.send calls to api.vk.ru."""

    bot_token: str = "test-vk-token"
    send_calls: list[dict[str, Any]] = field(default_factory=list)
    next_message_id: int = 2000

    def handler(self, request: httpx.Request) -> httpx.Response:
        host = request.url.host or ""
        if host != VK_API_HOST:
            return httpx.Response(404, json={"error": {"error_msg": f"host {host}"}})
        path = request.url.path
        method = request.method.upper()
        if method != "POST":
            return httpx.Response(405, json={"error": {"error_msg": "method"}})

        if path.rstrip("/") != "/method/messages.send":
            return httpx.Response(
                404, json={"error": {"error_msg": f"unknown path {path}"}}
            )

        content_type = request.headers.get("content-type", "")
        raw = request.content.decode("utf-8") if request.content else ""
        if "application/x-www-form-urlencoded" in content_type or "=" in raw:
            form = {k: v[0] if v else "" for k, v in parse_qs(raw).items()}
        else:
            try:
                form = json.loads(raw or "{}")
            except (json.JSONDecodeError, UnicodeDecodeError):
                form = {}

        token = form.get("access_token", "")
        if token != self.bot_token:
            return httpx.Response(
                200,
                json={"error": {"error_code": 5, "error_msg": "User authorization failed"}},
            )

        self.send_calls.append(dict(form))
        mid = self.next_message_id
        self.next_message_id += 1
        return httpx.Response(200, json={"response": mid})


def make_telegram_client(
    mock: MockTelegramTransport | None = None,
) -> tuple[httpx.AsyncClient, MockTelegramTransport]:
    """Injectable AsyncClient bound to MockTelegramTransport."""
    transport_mock = mock or MockTelegramTransport()
    client = httpx.AsyncClient(
        transport=httpx.MockTransport(transport_mock.handler),
        base_url=f"https://{TELEGRAM_API_HOST}",
    )
    return client, transport_mock


def make_vk_client(
    mock: MockVkTransport | None = None,
) -> tuple[httpx.AsyncClient, MockVkTransport]:
    """Injectable AsyncClient bound to MockVkTransport."""
    transport_mock = mock or MockVkTransport()
    client = httpx.AsyncClient(
        transport=httpx.MockTransport(transport_mock.handler),
        base_url=f"https://{VK_API_HOST}",
    )
    return client, transport_mock


def make_combined_handler(
    telegram: MockTelegramTransport | None = None,
    vk: MockVkTransport | None = None,
) -> tuple[Any, MockTelegramTransport, MockVkTransport]:
    """Single MockTransport handler routing by host (TG + VK)."""
    tg = telegram or MockTelegramTransport()
    vk_mock = vk or MockVkTransport()

    def handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host or ""
        if host == TELEGRAM_API_HOST:
            return tg.handler(request)
        if host == VK_API_HOST:
            return vk_mock.handler(request)
        return httpx.Response(404, json={"error": f"unexpected host {host}"})

    return handler, tg, vk_mock
