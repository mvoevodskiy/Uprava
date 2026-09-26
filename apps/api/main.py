from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from apps.api.routes.actions import router as actions_router
from apps.api.routes.api import router
from apps.api.routes.approvals import router as approvals_router
from apps.api.routes.artifacts import router as artifacts_router
from apps.api.routes.gateway import router as gateway_router
from apps.api.routes.initiatives import router as initiatives_router
from apps.api.routes.policies import router as policies_router
from apps.api.routes.webhooks import router as webhooks_router
from apps.api.routes.workers_callbacks import router as workers_callbacks_router
from apps.api.settings import get_settings
from domain.initiatives.seed_profiles import seed_profiles
from domain.policies.matrix import sync_enabled_matrix_to_opa
from domain.policies.seed import seed_approval_matrix
from domain.tools.ops import run_idempotency_retention_cleanup
from governance.policy_client import OpaClient
from observability.audit.writer import write_audit
from orchestration.langgraph.checkpointer import setup_checkpointer, teardown_checkpointer
from storage.db.session import get_session_factory
from storage.outbox.service import enqueue_outbox

logger = logging.getLogger(__name__)

# apps/api/main.py → repo root / apps/web (Owner Approvals static UI)
_WEB_DIR = Path(__file__).resolve().parents[2] / "apps" / "web"


async def _startup_seed_pipeline_profiles() -> None:
    """Idempotent PipelineProfile seed (D-05); soft-fail so API can start without profiles."""
    factory = get_session_factory()
    try:
        async with factory() as session:
            await seed_profiles(session)
            await session.commit()
            logger.info("PipelineProfile seed completed at startup")
    except Exception:
        logger.warning(
            "PipelineProfile seed failed at startup (continuing; profiles may be missing)",
            exc_info=True,
        )


async def _startup_seed_and_sync_opa() -> None:
    """Idempotent §22 DB seed + OPA Data API PUT (D-06, D-14).

    DB is SoT: seed commits even if OPA is down. Sync failure → audit/outbox
    opa.sync_failed; never fail-open (protected actions deny when OPA unavailable).
    """
    settings = get_settings()
    factory = get_session_factory()
    opa = OpaClient(settings=settings)
    try:
        async with factory() as session:
            await seed_approval_matrix(session)
            await session.commit()
            try:
                await sync_enabled_matrix_to_opa(opa, session)
                logger.info("OPA approval_matrix sync completed at startup")
            except httpx.HTTPError as exc:
                logger.warning(
                    "OPA matrix sync failed at startup (DB SoT retained; fail-closed decides)",
                    exc_info=True,
                )
                await write_audit(
                    session,
                    event_type="opa.sync_failed",
                    actor_type="system",
                    actor_id="startup",
                    resource_type="approval_matrix",
                    resource_id="*",
                    payload={"error": str(exc), "action": "startup_sync"},
                )
                await enqueue_outbox(
                    session,
                    event_type="opa.sync_failed",
                    payload={"action": "startup_sync", "error": str(exc)},
                    actor_type="system",
                    actor_id="startup",
                )
                await session.commit()
    finally:
        await opa.aclose()


async def _startup_idempotency_retention() -> None:
    """D-28: invoke callable retention cleanup at lifespan startup (soft-fail)."""
    settings = get_settings()
    factory = get_session_factory()
    try:
        async with factory() as session:
            deleted = await run_idempotency_retention_cleanup(session, settings)
            await session.commit()
            logger.info("Gateway idempotency retention startup deleted=%s", deleted)
    except Exception:
        logger.warning(
            "Gateway idempotency retention cleanup failed at startup (continuing)",
            exc_info=True,
        )


async def _startup_checkpointer() -> None:
    """D-18: AsyncPostgresSaver.setup() once at lifespan (soft-fail; D-08 in-process)."""
    settings = get_settings()
    await setup_checkpointer(settings)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await _startup_seed_and_sync_opa()
    await _startup_seed_pipeline_profiles()
    await _startup_idempotency_retention()
    await _startup_checkpointer()
    brief_task = None
    stop_loss_task = None
    try:
        from domain.channels.brief import start_brief_tick_task

        brief_task = await start_brief_tick_task()
    except Exception:
        logger.warning("brief tick startup soft-fail (continuing)", exc_info=True)
    try:
        from domain.economics.stop_loss import (
            hydrate_commercial_hard_block,
            start_stop_loss_tick_task,
        )
        from storage.db.session import get_session_factory

        factory = get_session_factory()
        async with factory() as session:
            await hydrate_commercial_hard_block(session)
            await session.commit()
        stop_loss_task = await start_stop_loss_tick_task()
    except Exception:
        logger.warning("stop-loss tick startup soft-fail (continuing)", exc_info=True)
    try:
        yield
    finally:
        for task, label in (
            (stop_loss_task, "stop-loss"),
            (brief_task, "brief"),
        ):
            if task is not None:
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass
                except Exception:
                    logger.warning("%s tick shutdown soft-fail", label, exc_info=True)
        await teardown_checkpointer()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="Uprava", version=settings.release_id, lifespan=lifespan)
    app.include_router(router)
    app.include_router(actions_router)
    app.include_router(approvals_router)
    app.include_router(policies_router)
    app.include_router(initiatives_router)
    app.include_router(gateway_router)
    app.include_router(workers_callbacks_router)
    app.include_router(webhooks_router)
    app.include_router(artifacts_router)
    # Mount after API routers so /health, /version, etc. stay first (UI-SPEC).
    # html=True serves index.html for /ui/ ; /ui is non-protected (registry).
    if _WEB_DIR.is_dir():
        app.mount(
            "/ui",
            StaticFiles(directory=str(_WEB_DIR), html=True),
            name="owner_ui",
        )
    return app


app = create_app()


def run() -> None:
    import uvicorn

    settings = get_settings()
    uvicorn.run(
        "apps.api.main:app",
        host=settings.api_host,
        port=settings.api_port,
        reload=settings.app_env == "dev",
    )
