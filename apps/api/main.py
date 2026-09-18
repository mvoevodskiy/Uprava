from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from apps.api.routes.actions import router as actions_router
from apps.api.routes.api import router
from apps.api.routes.approvals import router as approvals_router
from apps.api.routes.policies import router as policies_router
from apps.api.settings import get_settings

# apps/api/main.py → repo root / apps/web (Owner Approvals static UI)
_WEB_DIR = Path(__file__).resolve().parents[2] / "apps" / "web"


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
    # Mount after API routers so /health, /approvals, etc. stay first (UI-SPEC).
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
