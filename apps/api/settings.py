from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: str = "dev"
    app_name: str = "uprava"
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    owner_api_token: str = "dev-owner-token"
    git_sha: str = "local"
    release_id: str = "m0-dev"
    schema_version: str = "1"

    database_url: str = "postgresql+asyncpg://uprava:uprava@127.0.0.1:5434/uprava"
    database_url_sync: str = "postgresql+psycopg://uprava:uprava@127.0.0.1:5434/uprava"
    redis_url: str = "redis://127.0.0.1:6381/0"
    outbox_stream: str = "uprava:outbox"

    # OPA Decision API base URL — from env OPA_URL only (never request body; T-02-05 SSRF).
    # Dev default: local OPA; compose sets OPA_URL=http://opa:8181 on uprava_core.
    opa_url: str = "http://127.0.0.1:8181"

    disable_all_external_writes: bool = True
    disable_financial_actions: bool = True
    disable_workers: bool = True
    disable_self_modification: bool = True
    disable_production_deploy: bool = True
    disable_outbound_network: bool = True
    # Phase 6 — messenger kills (D-18); PolicyService wiring in 06-04
    disable_telegram: bool = True
    disable_vk: bool = True

    enable_self_modification: bool = False
    enable_external_writes: bool = False
    enable_autonomous_deploy: bool = False
    enable_browser: bool = False
    enable_coding_workers: bool = False

    # Phase 4 — Gateway / LiteLLM / pricing (D-06/D-24/D-28)
    model_prices_path: str = "llm/pricing/model_prices.yaml"
    # Phase 5 — provisional worker/infra rates (OWNER-PREP §8.1 / D-27)
    worker_prices_path: str = "llm/pricing/worker_prices.yaml"
    litellm_api_base: str | None = None
    gateway_idempotency_retention_days: int = 7
    # fixture = CI/tests; http = allowlisted outbound reads
    external_read_mode: str = "fixture"
    # Comma-separated hostnames allowed for http.get_allowlisted (SSRF guard T-04-04)
    external_read_allowlist: str = "example.com,httpbin.org"

    # Phase 5 — GitLab CE LAN forge (05-04 health; 05-10 token/MR)
    gitlab_base_url: str = "http://192.168.33.215"
    # uprava-bot PAT — Core only (secrets.yml / GITLAB_BOT_TOKEN); never job env (D-20/D-42)
    gitlab_bot_token: str = ""

    # Phase 6 — messenger bot tokens / webhook secrets (SOPS → env only; never Git)
    telegram_bot_token: str = ""
    vk_bot_token: str = ""
    telegram_webhook_secret: str = ""
    vk_callback_secret: str = ""
    vk_confirmation_code: str = ""
    channel_callback_hmac_key: str = ""
    telegram_bot_username: str = ""
    vk_group_id: str = ""

    # Phase 5 — Worker Controller thin client (D-01/D-03); Core has no container socket
    wc_base_url: str = "https://192.168.33.212:8443"
    wc_service_token: str = ""

    # Phase 5 — orch sidecar on uprava-staging (D-09); not core localhost SoT
    orch_base_url: str = "http://192.168.33.213:9090"
    preview_lan_base: str = "http://192.168.33.213"

    # Phase 5 — Core local volume artifacts (D-14 / OWNER-PREP §8 lock 1)
    artifacts_root: str = "/var/lib/uprava/artifacts"
    artifacts_presign_ttl_sec: int = 300


@lru_cache
def get_settings() -> Settings:
    return Settings()
