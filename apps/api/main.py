from contextlib import asynccontextmanager

from fastapi import FastAPI

from apps.api.routes.actions import router as actions_router
from apps.api.routes.api import router
from apps.api.routes.approvals import router as approvals_router
from apps.api.routes.policies import router as policies_router
from apps.api.settings import get_settings


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="Uprava", version=settings.release_id, lifespan=lifespan)
    app.include_router(router)
    app.include_router(actions_router)
    app.include_router(approvals_router)
    app.include_router(policies_router)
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
