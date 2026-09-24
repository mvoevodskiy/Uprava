#!/usr/bin/env python3
"""Bridge Telegram → Core when EDGE is unreachable from Telegram DCs.

Deletes the Bot API webhook, long-polls getUpdates, and POSTs each update to the
local Core webhook with X-Telegram-Bot-Api-Secret-Token so bind / cards work
without inbound connectivity from api.telegram.org → EDGE.

Env (same as core .env):
  TELEGRAM_BOT_TOKEN
  TELEGRAM_WEBHOOK_SECRET
  UPRAVA_WEBHOOK_URL  (default http://192.168.33.210:8000/v1/webhooks/telegram)

Stop with SIGINT/SIGTERM. Re-run setWebhook manually when EDGE is reachable again.
"""

from __future__ import annotations

import json
import os
import signal
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

_stop = False


def _env(name: str, default: str = "") -> str:
    return (os.environ.get(name) or default).strip()


def _tg(token: str, method: str, payload: dict | None = None, *, timeout: float = 60.0) -> dict:
    url = f"https://api.telegram.org/bot{token}/{method}"
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    if not body.get("ok"):
        raise RuntimeError(f"telegram {method} failed: {body}")
    return body


def _forward(webhook_url: str, secret: str, update: dict) -> int:
    data = json.dumps(update).encode("utf-8")
    req = urllib.request.Request(
        webhook_url,
        data=data,
        headers={
            "Content-Type": "application/json",
            "X-Telegram-Bot-Api-Secret-Token": secret,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return int(resp.status)
    except urllib.error.HTTPError as exc:
        return int(exc.code)


def main() -> int:
    global _stop

    token = _env("TELEGRAM_BOT_TOKEN")
    secret = _env("TELEGRAM_WEBHOOK_SECRET")
    webhook_url = _env(
        "UPRAVA_WEBHOOK_URL",
        "http://192.168.33.210:8000/v1/webhooks/telegram",
    )
    if not token or not secret:
        print("TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET required", file=sys.stderr)
        return 2

    def _handle_stop(signum: int, _frame: object) -> None:
        global _stop
        print(f"signal {signum}: stopping after current poll", flush=True)
        _stop = True

    signal.signal(signal.SIGINT, _handle_stop)
    signal.signal(signal.SIGTERM, _handle_stop)

    print("deleteWebhook (drop_pending=false)…", flush=True)
    _tg(token, "deleteWebhook", {"drop_pending_updates": False}, timeout=30)
    offset = 0
    print(f"long-poll → {webhook_url}", flush=True)

    while not _stop:
        try:
            body = _tg(
                token,
                "getUpdates",
                {
                    "offset": offset,
                    "timeout": 25,
                    "allowed_updates": ["message", "callback_query"],
                },
                timeout=35,
            )
        except Exception as exc:
            print(f"getUpdates error: {exc}; sleep 3s", flush=True)
            time.sleep(3)
            continue

        updates = body.get("result") or []
        for update in updates:
            uid = int(update.get("update_id") or 0)
            offset = max(offset, uid + 1)
            try:
                status = _forward(webhook_url, secret, update)
                print(f"forwarded update_id={uid} → HTTP {status}", flush=True)
            except Exception as exc:
                print(f"forward update_id={uid} failed: {exc}", flush=True)
                # Do not advance forever on hard forward failure — retry same offset
                offset = uid
                time.sleep(2)
                break

    print("stopped (webhook not restored; setWebhook when EDGE reachable)", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
