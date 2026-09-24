"""Load long-lived forge secrets on Core only (D-19 / D-20).

Bot PAT never belongs in job sandbox env — workers strip GITLAB_BOT_TOKEN.
"""

from __future__ import annotations

import os
from typing import Any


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
