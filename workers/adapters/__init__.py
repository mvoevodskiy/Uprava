"""Coding adapters package (stub / OpenHands / browser)."""

from workers.adapters.browser import BrowserRuntime
from workers.adapters.openhands import OpenHandsRuntime
from workers.adapters.protocol import ArtifactRef, CodingHandle, CodingRuntime, CodingRuntimeError
from workers.adapters.stub import StubCodingRuntime

__all__ = [
    "ArtifactRef",
    "CodingHandle",
    "CodingRuntime",
    "CodingRuntimeError",
    "StubCodingRuntime",
    "OpenHandsRuntime",
    "BrowserRuntime",
]
