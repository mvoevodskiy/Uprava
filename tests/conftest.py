import pytest

from apps.api.settings import get_settings
from storage.db.session import dispose_engine


@pytest.fixture(autouse=True)
async def _fresh_db_engine():
    get_settings.cache_clear()
    await dispose_engine()
    yield
    await dispose_engine()
