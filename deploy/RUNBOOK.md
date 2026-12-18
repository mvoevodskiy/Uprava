# Управа — эксплуатационный Runbook (6 ВМ)

**Контур:** Debian 12, доступ по SSH через `ProxyJump mp-gateway`, пользователь `aigent` (passwordless `sudo`).
**Сетевая особенность:** на всех 6 ВМ включён `systemd` unit `ens18-mtu.service` (`MTU 1400`), чтобы стабильно работали внешние загрузки.

## 1. Карта ВМ и расположение секретов

| Алиас / IP | Хост | Роль | Путь к стеку и `.env` (права `600`) |
|---|---|---|---|
| `vm210` / `.210` | `uprava-core` | API, OPA, Web (Caddy), Alloy | `/var/lib/uprava/uprava/deploy/core/.env` |
| `vm211` / `.211` | `uprava-data` | PostgreSQL 17, бэкапы | `/var/lib/uprava-data/uprava/deploy/data/.env` |
| `vm212` / `.212` | `uprava-runner` | Исполнитель агентов, Alloy | `/var/lib/uprava-runner/uprava/deploy/runner/.env` |
| `vm213` / `.213` | `uprava-ci-runner` | GitFlic Runner (CI), Alloy | `/var/lib/uprava-ci-runner/uprava/deploy/ci-runner/.env` |
| `vm214` / `.214` | `uprava-observe` | Prometheus, Grafana, Loki | `/var/lib/uprava-observe/uprava/deploy/observe/.env` |
| `vm215` / `.215` | `uprava-git` | GitFlic Self-Hosted Free | `/var/opt/gitlab/uprava/deploy/git/.env` |

## 2. Проверка здоровья за 10 секунд

- **Управа (`.210`):** `curl -sS http://192.168.33.210/ready` -> `{"ok":true,"checks":{"db":true,"opa":true,"execution":true}}`
- **Техническая публикация Управы:** `https://uprava-dev.mp.aaa0.ru` -> внешний TLS-прокси (nginx) -> `http://192.168.33.210:3100` (Caddy `web`, та же маршрутизация, что на `:80`: веб-интерфейс, `/api/*`, `/health`, `/ready`; `/metrics` на `:3100` всегда `404`). Проверка: `curl -sS https://uprava-dev.mp.aaa0.ru/ready` -> `200`. Порт `:3100` публикуется в `deploy/core/docker-compose.yml` только на `192.168.33.210`; LAN-вход `http://192.168.33.210/` (`:80`) и вебхуки GitFlic с `.215` продолжают работать через `:80`. Внешний прокси приходит с публичного адреса, поэтому Caddy не доверяет его `X-Forwarded-For`, и API видит адресом клиента адрес прокси; IP-allowlist вебхуков (`192.168.33.215`) через домен не проходит — вебхуки GitFlic принимаются только по LAN `:80`. Ответы через домен несут `Strict-Transport-Security` (по `X-Forwarded-Proto: https`), `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`.
- **Prometheus (`.214`):** `http://192.168.33.214:9090/targets` — все 10 целей должны быть `UP`; `http://192.168.33.214:9090/alerts` — 0 активных критичных алертов.
- **Grafana (`.214`):** `http://192.168.33.214:3000` -> дашборд **«Управа — обзор»** и Explore -> Loki.
- **GitFlic (`.215`):** `http://192.168.33.215:8080` (SSH `:2222`).

## 3. Обновление релиза `uprava-core` (`.210`)

```bash
# На vm210 в каталоге /var/lib/uprava/uprava:
cd /var/lib/uprava/uprava/deploy/core
docker compose build api web
docker compose run --rm migrate
docker compose up -d api web opa
curl -fsS http://192.168.33.210/ready
curl -fsS https://uprava-dev.mp.aaa0.ru/ready
```

## 4. Бэкапы и восстановление PostgreSQL (`.211`)

- **Расписание:** ежедневно в `03:15 MSK` через `uprava-pg-backup.timer`, хранение 14 дней в `/var/lib/uprava-data/backups/` + автоматическое off-box копирование на `vm214` (`/var/backups/uprava-pg-offbox/`, хранение 30 дней) с проверкой SHA-256.
- **Ручной бэкап:** `/var/lib/uprava-data/backups/run-backup.sh`
- **Восстановление на чистый том:**
  ```bash
  # На vm211 (остановить api на vm210 перед восстановлением!):
  gunzip -c /var/lib/uprava-data/backups/uprava-pg-<TIMESTAMP>.sql.gz \
    | docker exec -i -u postgres uprava-data-postgres-1 psql -U postgres
  ```

## 5. Аварийная остановка

- **Остановить работу агентов (`.212`):** `ssh vm212 'cd /var/lib/uprava-runner/uprava/deploy/runner && docker compose stop'`
- **Остановить API при инциденте (`.210`):** `ssh vm210 'cd /var/lib/uprava/uprava/deploy/core && docker compose stop api'`
- **Перезагрузить конфиг Prometheus без рестарта (`.214`):** `ssh vm214 'curl -X POST http://192.168.33.214:9090/-/reload'`
