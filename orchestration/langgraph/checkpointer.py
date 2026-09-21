"""AsyncPostgresSaver pool lifecycle for in-process AgentRuntime (D-07/D-08/D-18).

No new compose service. Pool kwargs follow official aio saver guidance:
autocommit=True, prepare_threshold=None. setup() once at FastAPI lifespan.
Recreate when the running asyncio event loop changes (pytest-asyncio isolation).
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from typing import Any

from apps.api.settings import Settings, get_settings

logger = logging.getLogger(__name__)

_pool: Any | None = None
_checkpointer: Any | None = None
_setup_done: bool = False
_bound_loop_id: int | None = None


def psycopg_dsn_from_settings(settings: Settings | None = None) -> str:
    """Convert Settings.database_url_sync (SQLAlchemy) → psycopg conninfo."""
    cfg = settings if settings is not None else get_settings()
    url = cfg.database_url_sync
    # postgresql+psycopg://… → postgresql://…
    if url.startswith("postgresql+psycopg://"):
        return "postgresql://" + url.removeprefix("postgresql+psycopg://")
    if url.startswith("postgresql+asyncpg://"):
        return "postgresql://" + url.removeprefix("postgresql+asyncpg://")
    return url


def _current_loop_id() -> int | None:
    try:
        return id(asyncio.get_running_loop())
    except RuntimeError:
        return None


async def setup_checkpointer(settings: Settings | None = None) -> Any | None:
    """Open AsyncConnectionPool + AsyncPostgresSaver; await setup() once.

    Soft-fail: returns None and logs if Postgres is unavailable (API still starts).
    Recreates the saver when the running event loop identity changes (test isolation).
    """
    global _pool, _checkpointer, _setup_done, _bound_loop_id
    loop_id = _current_loop_id()
    if (
        _setup_done
        and _checkpointer is not None
        and _bound_loop_id == loop_id
    ):
        return _checkpointer

    if _checkpointer is not None or _pool is not None:
        await teardown_checkpointer()

    cfg = settings if settings is not None else get_settings()
    try:
        from psycopg.rows import dict_row
        from psycopg_pool import AsyncConnectionPool
        from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

        dsn = psycopg_dsn_from_settings(cfg)
        pool = AsyncConnectionPool(
            conninfo=dsn,
            min_size=1,
            max_size=10,
            kwargs={
                "autocommit": True,
                "prepare_threshold": None,
                "row_factory": dict_row,
            },
            open=False,
        )
        await pool.open()
        saver = AsyncPostgresSaver(pool)
        await saver.setup()
        _pool = pool
        _checkpointer = saver
        _setup_done = True
        _bound_loop_id = loop_id
        logger.info("AsyncPostgresSaver checkpointer setup completed")
        return saver
    except Exception:
        logger.warning(
            "AsyncPostgresSaver setup failed at startup (continuing; Runtime may be limited)",
            exc_info=True,
        )
        return None


async def teardown_checkpointer() -> None:
    """Close pool on lifespan shutdown."""
    global _pool, _checkpointer, _setup_done, _bound_loop_id
    pool = _pool
    _pool = None
    _checkpointer = None
    _setup_done = False
    _bound_loop_id = None
    if pool is not None:
        try:
            await pool.close()
        except Exception:
            logger.warning("checkpointer pool close failed", exc_info=True)


def get_checkpointer() -> Any | None:
    """Return the process-wide AsyncPostgresSaver, or None if not set up."""
    return _checkpointer


def get_checkpointer_factory() -> Callable[[], Any | None]:
    """Factory accessor used by AgentRuntime / tests (plan verify import)."""
    return get_checkpointer


def reset_checkpointer_for_tests() -> None:
    """Clear module globals — tests only (does not close pool)."""
    global _pool, _checkpointer, _setup_done, _bound_loop_id
    _pool = None
    _checkpointer = None
    _setup_done = False
    _bound_loop_id = None
