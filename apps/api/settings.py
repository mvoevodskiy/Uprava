from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: str = "dev"
    app_name: str = "company-os"
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    owner_api_token: str = "dev-owner-token"
    git_sha: str = "local"
    release_id: str = "m0-dev"
    schema_version: str = "1"

    database_url: str = "postgresql+asyncpg://company:company@127.0.0.1:5434/company_os"
    database_url_sync: str = "postgresql+psycopg://company:company@127.0.0.1:5434/company_os"
    redis_url: str = "redis://127.0.0.1:6381/0"
    outbox_stream: str = "company_os:outbox"

    disable_all_external_writes: bool = True
    disable_financial_actions: bool = True
    disable_workers: bool = True
    disable_self_modification: bool = True
    disable_production_deploy: bool = True
    disable_outbound_network: bool = True

    enable_self_modification: bool = False
    enable_external_writes: bool = False
    enable_autonomous_deploy: bool = False
    enable_browser: bool = False
    enable_coding_workers: bool = False


@lru_cache
def get_settings() -> Settings:
    return Settings()
