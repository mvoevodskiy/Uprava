"""T-Bank (Т‑Банк) Acquiring httpx adapter — Init / GetState (D-08).

Amount at PSP boundary is kopecks (= Core amount_minor for RUB).
Token = SHA-256 of sorted root scalar params + Password (official eacq docs).
Sandbox default: rest-api-test.tinkoff.ru when Settings.tbank_sandbox is true.
"""

from __future__ import annotations

import hashlib
import hmac
from dataclasses import dataclass
from typing import Any

import httpx

TBANK_ACQUIRING_HOST = "securepay.tinkoff.ru"
TBANK_ACQUIRING_TEST_HOST = "rest-api-test.tinkoff.ru"


class TBankClientError(Exception):
    """T-Bank Acquiring API error with optional HTTP / ErrorCode."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        error_code: str | None = None,
        payload: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.error_code = error_code
        self.payload = payload or {}


@dataclass(frozen=True)
class InitPaymentResult:
    """Successful Acquiring Init response (PaymentId + payment URL)."""

    payment_id: str
    payment_url: str
    status: str
    raw: dict[str, Any]


# Notification statuses that mean money path succeeded → ledger confirm (D-11).
TBANK_CONFIRM_STATUSES = frozenset({"CONFIRMED", "AUTHORIZED"})


def _scalar_str(value: Any) -> str:
    """Stringify root scalars for Token — bools as lowercase per eacq Notification."""
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def compute_token(params: dict[str, Any], password: str) -> str:
    """Build T-Bank request/notification Token (SHA-256 hex) per eacq docs.

    Root-level scalars only; exclude Token / nested Receipt / DATA;
    append Password; sort keys; concatenate values; SHA-256 UTF-8.
    """
    pairs: dict[str, str] = {}
    for key, value in params.items():
        if key in {"Token", "Receipt", "DATA"}:
            continue
        if isinstance(value, (dict, list)):
            continue
        if value is None:
            continue
        pairs[str(key)] = _scalar_str(value)
    pairs["Password"] = password
    concat = "".join(pairs[k] for k in sorted(pairs.keys()))
    return hashlib.sha256(concat.encode("utf-8")).hexdigest()


def verify_notification_token(payload: dict[str, Any], password: str) -> bool:
    """Return True if Notification ``Token`` matches Password-derived digest.

    Constant-time compare. Does not log Token or Password (T-07-05-INFO).
    """
    if not password or not isinstance(payload, dict):
        return False
    provided = payload.get("Token")
    if provided is None or not str(provided).strip():
        return False
    expected = compute_token(payload, password)
    return hmac.compare_digest(str(provided).strip().lower(), expected.lower())


class TBankClient:
    """Thin T-Bank Acquiring client (Init / GetState) with injectable httpx."""

    psp_id: str = "tbank"

    def __init__(
        self,
        *,
        terminal_key: str,
        password: str,
        sandbox: bool = True,
        bearer_token: str = "",
        timeout: float = 30.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.terminal_key = (terminal_key or "").strip()
        self.password = (password or "").strip()
        self.sandbox = bool(sandbox)
        self.bearer_token = (bearer_token or "").strip()
        self._timeout = timeout
        self._client = client

    @classmethod
    def from_settings(cls, settings: Any, **kwargs: Any) -> TBankClient:
        """Build from Settings; TerminalKey+Password from Core SOPS/env only."""
        terminal_key = kwargs.pop("terminal_key", None)
        if terminal_key is None:
            terminal_key = getattr(settings, "tbank_terminal_key", None) or ""
        password = kwargs.pop("password", None)
        if password is None:
            password = getattr(settings, "tbank_password", None) or ""
        sandbox = kwargs.pop("sandbox", None)
        if sandbox is None:
            sandbox = bool(getattr(settings, "tbank_sandbox", True))
        bearer = kwargs.pop("bearer_token", None)
        if bearer is None:
            bearer = getattr(settings, "tbank_token", None) or ""
        return cls(
            terminal_key=str(terminal_key),
            password=str(password),
            sandbox=bool(sandbox),
            bearer_token=str(bearer),
            **kwargs,
        )

    @property
    def base_host(self) -> str:
        return TBANK_ACQUIRING_TEST_HOST if self.sandbox else TBANK_ACQUIRING_HOST

    @property
    def base_url(self) -> str:
        return f"https://{self.base_host}"

    def _api_url(self, method: str) -> str:
        path = method if method.startswith("/") else f"/v2/{method}"
        return f"{self.base_url}{path}"

    async def _request(self, method: str, body: dict[str, Any]) -> dict[str, Any]:
        if not self.terminal_key:
            raise TBankClientError("tbank terminal_key missing")
        if not self.password:
            raise TBankClientError("tbank password missing")
        payload = dict(body)
        payload.setdefault("TerminalKey", self.terminal_key)
        payload["Token"] = compute_token(payload, self.password)
        url = self._api_url(method)
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if self.bearer_token:
            headers["Authorization"] = f"Bearer {self.bearer_token}"
        kwargs: dict[str, Any] = {
            "method": "POST",
            "url": url,
            "json": payload,
            "headers": headers,
            "timeout": self._timeout,
        }
        if self._client is not None:
            response = await self._client.request(**kwargs)
        else:
            async with httpx.AsyncClient(timeout=self._timeout) as client:
                response = await client.request(**kwargs)
        try:
            data = response.json()
        except Exception as exc:  # noqa: BLE001 — surface non-JSON PSP body
            raise TBankClientError(
                f"tbank {method} non-JSON response",
                status_code=response.status_code,
            ) from exc
        if not isinstance(data, dict):
            raise TBankClientError(
                f"tbank {method} unexpected payload",
                status_code=response.status_code,
                payload={"raw": data},
            )
        if response.status_code >= 400 or not data.get("Success", False):
            raise TBankClientError(
                str(data.get("Message") or data.get("Details") or f"tbank {method} failed"),
                status_code=response.status_code,
                error_code=str(data.get("ErrorCode")) if data.get("ErrorCode") is not None else None,
                payload=data,
            )
        return data

    async def init_payment(
        self,
        *,
        amount_minor: int,
        order_id: str,
        description: str | None = None,
        notification_url: str | None = None,
        success_url: str | None = None,
        fail_url: str | None = None,
    ) -> InitPaymentResult:
        """Acquiring Init — Amount in kopecks (= amount_minor for RUB)."""
        if amount_minor < 0:
            raise TBankClientError("amount_minor must be >= 0")
        if not order_id or not str(order_id).strip():
            raise TBankClientError("order_id is required")
        body: dict[str, Any] = {
            "Amount": int(amount_minor),
            "OrderId": str(order_id).strip()[:64],
        }
        if description:
            body["Description"] = str(description)[:250]
        if notification_url:
            body["NotificationURL"] = str(notification_url)
        if success_url:
            body["SuccessURL"] = str(success_url)
        if fail_url:
            body["FailURL"] = str(fail_url)
        data = await self._request("Init", body)
        payment_id = data.get("PaymentId")
        payment_url = data.get("PaymentURL") or data.get("PaymentUrl")
        if payment_id is None or not payment_url:
            raise TBankClientError(
                "tbank Init missing PaymentId/PaymentURL",
                payload=data,
            )
        return InitPaymentResult(
            payment_id=str(payment_id),
            payment_url=str(payment_url),
            status=str(data.get("Status") or "NEW"),
            raw=data,
        )

    async def get_state(self, *, payment_id: str) -> dict[str, Any]:
        """Acquiring GetState for PaymentId."""
        if not payment_id:
            raise TBankClientError("payment_id is required")
        return await self._request("GetState", {"PaymentId": str(payment_id)})
