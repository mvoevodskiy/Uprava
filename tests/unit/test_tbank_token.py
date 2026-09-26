"""T-Bank Notification Token scalar encoding (eacq / CR-01).

Bools must serialize as lowercase ``true``/``false`` — not Python ``True``/``False``.
"""

from __future__ import annotations

import hashlib

from integrations.payments.tbank import compute_token, verify_notification_token


def test_compute_token_bool_success_lowercase_true():
    """JSON ``Success: true`` must match PSP digest built with lowercase ``true``."""
    password = "test-password"
    # Official-style concat: sorted keys → values + Password (Success → "true")
    expected_concat = "".join(
        [
            "10000",  # Amount
            "Order1",  # OrderId
            "pay-1",  # PaymentId
            password,  # Password
            "CONFIRMED",  # Status
            "true",  # Success
            "DemoTerminal",  # TerminalKey
        ]
    )
    expected = hashlib.sha256(expected_concat.encode("utf-8")).hexdigest()

    payload = {
        "TerminalKey": "DemoTerminal",
        "OrderId": "Order1",
        "Success": True,  # Python bool from JSON true
        "Status": "CONFIRMED",
        "PaymentId": "pay-1",
        "Amount": 10000,
    }
    assert compute_token(payload, password) == expected
    payload["Token"] = expected
    assert verify_notification_token(payload, password) is True


def test_compute_token_bool_false_lowercase():
    password = "pw"
    expected_concat = "".join(["false", password, "T"])
    expected = hashlib.sha256(expected_concat.encode("utf-8")).hexdigest()
    assert compute_token({"Success": False, "TerminalKey": "T"}, password) == expected
