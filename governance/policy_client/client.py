"""httpx OPA client — Decision + Data API, fail-closed (D-03)."""

from __future__ import annotations

import logging
from typing import Any

import httpx

from apps.api.settings import Settings
from governance.policy_client.types import Decision, deny

logger = logging.getLogger(__name__)

OPA_DECISION_PATH = "/v1/data/uprava/authz/decision"
OPA_MATRIX_PATH = "/v1/data/uprava/approval_matrix"

# RESEARCH: connect ≤1s, total ≤2s
_DEFAULT_TIMEOUT = httpx.Timeout(2.0, connect=1.0)


class OpaClient:
    """Server-side OPA HTTP client. Uses Settings.opa_url only (T-02-05 SSRF)."""

    def __init__(
        self,
        *,
        opa_url: str | None = None,
        settings: Settings | None = None,
        http_client: httpx.AsyncClient | None = None,
        timeout: httpx.Timeout | None = None,
    ) -> None:
        if opa_url is not None:
            self._opa_url = opa_url.rstrip("/")
        elif settings is not None:
            self._opa_url = settings.opa_url.rstrip("/")
        else:
            raise ValueError("OpaClient requires opa_url or settings")
        self._http = http_client
        self._timeout = timeout or _DEFAULT_TIMEOUT
        self._owns_client = http_client is None

    async def aclose(self) -> None:
        if self._owns_client and self._http is not None:
            await self._http.aclose()
            self._http = None

    def _client(self) -> httpx.AsyncClient:
        if self._http is None:
            # Constructed lazily; caller should prefer injecting MockTransport client in tests.
            self._http = httpx.AsyncClient(base_url=self._opa_url, timeout=self._timeout)
            self._owns_client = True
        return self._http

    def _decision_url(self) -> str:
        return f"{self._opa_url}{OPA_DECISION_PATH}"

    def _matrix_url(self) -> str:
        return f"{self._opa_url}{OPA_MATRIX_PATH}"

    async def decide(self, input_doc: dict[str, Any]) -> Decision:
        """POST Decision API. Always returns a Decision — never fail-open."""
        try:
            response = await self._client().post(
                self._decision_url(),
                json={"input": input_doc},
                timeout=self._timeout,
            )
            response.raise_for_status()
            try:
                body = response.json()
            except ValueError:
                return deny(error="opa_undefined")
        except httpx.HTTPError:
            logger.warning("OPA decide unavailable", exc_info=True)
            return deny(error="opa_unavailable")

        if not isinstance(body, dict):
            return deny(error="opa_undefined")

        result = body.get("result")
        if not isinstance(result, dict):
            return deny(error="opa_undefined")

        return Decision(
            allow=bool(result.get("allow")),
            approval_required=bool(result.get("approval_required")),
            constraints=result.get("constraints") or {},
            error=None,
        )

    async def sync_matrix(self, matrix_doc: dict[str, Any]) -> None:
        """PUT Data API document. Raises on failure so caller can audit (no fail-open)."""
        response = await self._client().put(
            self._matrix_url(),
            json=matrix_doc,
            timeout=self._timeout,
        )
        response.raise_for_status()


async def decide(
    client: httpx.AsyncClient,
    opa_url: str,
    input_doc: dict[str, Any],
) -> Decision:
    """Module-level helper matching RESEARCH sketch."""
    return await OpaClient(opa_url=opa_url, http_client=client).decide(input_doc)


async def sync_matrix(
    client: httpx.AsyncClient,
    opa_url: str,
    matrix_doc: dict[str, Any],
) -> None:
    """Module-level helper matching RESEARCH sketch."""
    await OpaClient(opa_url=opa_url, http_client=client).sync_matrix(matrix_doc)
