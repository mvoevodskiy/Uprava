# Развёртывание Управы на ВМ

Стек Docker Compose для контура из четырёх ВМ Debian 12. На каждой ВМ корневой раздел `/` — 10 ГБ, только под ОС. Docker (`data-root`) и все данные проекта лежат на отдельном большом диске.

| ВМ | Адрес | Ресурсы | Большой диск | Что работает |
| --- | --- | --- | --- | --- |
| uprava-core | 192.168.33.210 | 6 vCPU / 8 ГБ | `/var/lib/uprava` (50 ГБ) | Caddy (кабинет и reverse proxy), API, OPA, разовый контейнер миграций |
| uprava-data | 192.168.33.211 | 4 vCPU / 10 ГБ | `/var/lib/uprava-data` (120 ГБ) | PostgreSQL 17, postgres-exporter |
| uprava-observe | 192.168.33.214 | 4 vCPU / 6 ГБ | `/var/lib/uprava-observe` (50 ГБ) | Prometheus, Grafana, Loki, Grafana Alloy, node-exporter, cAdvisor |
| uprava-git | 192.168.33.215 | 6 vCPU / 16 ГБ | `/var/opt/gitlab` (120 ГБ) | GitFlic Free (выбран для этого контура); шаблон GitLab CE оставлен для установок у клиентов |

Резервные копии делаются вне контура, на уровне гипервизора, поэтому локально копии не хранятся.

## Каталоги

```
Dockerfile                         образы: target api, target web (Caddy + кабинет), target opa (политики внутри)
.dockerignore
deploy/
  core/docker-compose.yml          uprava-core
  core/.env.example
  core/Caddyfile
  data/docker-compose.yml          uprava-data
  data/.env.example
  data/postgresql.conf             настройки под 10 ГБ RAM
  data/pg_hba.conf                 доступ только с .210 и из сети compose этой ВМ
  data/init-roles.sql              роли и база uprava (первый запуск)
  data/init-roles.sh               запускает init-roles.sql с паролями из .env
  observe/docker-compose.yml       uprava-observe
  observe/.env.example
  observe/prometheus/prometheus.yml
  observe/loki/loki.yml            хранение 14 дней
  observe/alloy/config.alloy       логи контейнеров → Loki
  observe/grafana/provisioning/    источники Prometheus и Loki
  git/docker-compose.gitflic.yml   GitFlic Free
  git/docker-compose.gitlab.yml    GitLab CE
  git/.env.example
  git/external.env                 пустой файл дополнительных настроек GitFlic
  scripts/setup-docker-dataroot.sh перенос data-root Docker на большой диск
```

## Роли базы данных

- `uprava_owner` — владелец базы и схемы, без входа; миграции идут от его имени через `SET ROLE`.
- `uprava_migrator` — вход для миграций, член `uprava_owner`. Используется только разовым контейнером `migrate`.
- `uprava_app` — рабочая роль API: чтение, вставка и изменение рабочих таблиц, без прав на изменение схемы.
- `uprava_readonly` — только чтение, для проверок и тестов восстановления.
- `uprava_monitor` — роль `pg_monitor` для postgres-exporter.

API при старте сам применяет миграции через `DATABASE_MIGRATE_URL`, а работает через `DATABASE_URL` от `uprava_app`. Контейнер `migrate` делает то же отдельно и должен завершиться успешно до запуска API.

## Порядок развёртывания

1. **На каждой ВМ: Docker на большой диск.** Сначала посмотреть план, затем выполнить:
   ```sh
   sudo deploy/scripts/setup-docker-dataroot.sh /var/lib/uprava --dry-run
   sudo deploy/scripts/setup-docker-dataroot.sh /var/lib/uprava
   docker info --format '{{.DockerRootDir}}'
   ```
   Диски: @.210@ → `/var/lib/uprava`, @.211@ → `/var/lib/uprava-data`, @.214@ → `/var/lib/uprava-observe`, @.215@ → `/var/opt/gitlab`.
   Скрипт можно запускать повторно. Старый `/var/lib/docker` он переименовывает в `/var/lib/docker.moved-<дата>`; удалить его можно после проверки, что контейнеры работают.
2. **uprava-data.** Скопировать `deploy/data` на ВМ, создать `.env` из `.env.example`, задать пароли, `chmod 600 .env`.
   ```sh
   docker compose up -d
   docker compose ps
   ```
   Роли и база создаются только при первом запуске на пустом томе. Если пароль нужно поменять позже, это делается через `ALTER ROLE` в psql.
3. **uprava-core.** Скопировать репозиторий, создать `deploy/core/.env`, указать те же пароли `UPRAVA_APP_PASSWORD` и `UPRAVA_MIGRATOR_PASSWORD`, задать `UPRAVA_OWNER_PASSWORD`.
   ```sh
   cd deploy/core
   docker compose build
   docker compose up -d
   docker compose logs migrate
   curl -s http://192.168.33.210/ready
   ```
   Кабинет открывается по `http://192.168.33.210/`. Для HTTPS внутри сети задать `UPRAVA_SITE` и `UPRAVA_TLS="tls internal"`.
4. **uprava-observe.** Создать `deploy/observe/.env`, задать пароль Grafana.
   ```sh
   docker compose up -d
   ```
   Grafana: `http://192.168.33.214:3000`, Prometheus: `:9090`, Loki принимает логи на `:3100`.
   Сбор метрик узла с других ВМ (`:9100` в `prometheus.yml`) заработает после установки node-exporter на @.210@, @.211@ и @.215@; до этого эти цели будут в состоянии down, на остальное это не влияет.
5. **uprava-git.** После переноса data-root и очистки старого GitLab:
   ```sh
   cd deploy/git
   cp .env.example .env && chmod 600 .env
   # ключи из инструкции GitFlic «Запуск с помощью Docker Compose» положить в том gitflic_cert
   docker compose -f docker-compose.gitflic.yml up -d
   ```
   GitLab CE для клиентов: `docker compose -f docker-compose.gitlab.yml up -d`.

## Сеть и порты

Порты опубликованы на адресе своей ВМ, а не на `0.0.0.0`. Опубликованные Docker порты обходят ufw, поэтому привязка к адресу важна.

| Порт | Где | Кто ходит |
| --- | --- | --- |
| 80, 443 | .210 | пользователи кабинета в сети |
| 5432 | .211 | .210 (API и миграции) |
| 9187 | .211 | .214 (Prometheus) |
| 3000, 9090, 3100 | .214 | администратор, отправители логов |
| 8080, 2222 | .215 | веб и SSH GitFlic |

## Секреты

Все пароли и токены задаются только в `.env` на сервере (`chmod 600`). В git попадают только `.env.example` с заглушками. Секреты нельзя пересылать в Telegram. Токен T-API передаётся через защищённую карточку секрета в приложении.

## Проверка без Docker

На машине без демона Docker файлы compose проверяются командой `docker compose -f <файл> config` (нужен только CLI compose), а `Dockerfile` — через `hadolint`.
