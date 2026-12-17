# Развёртывание Управы на ВМ

Стек Docker Compose для контура из четырёх ВМ Debian 12 и двух новых ВМ раннеров (runner и ci-runner). На каждой ВМ корневой раздел `/` — 10 ГБ, только под ОС. Docker (`data-root`) и все данные проекта лежат на отдельном большом диске.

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
  observe/grafana/dashboards/      дашборд «Управа — обзор»
  observe/secrets/                 metrics_token.example (сам metrics_token только на сервере)
  git/docker-compose.gitflic.yml   GitFlic Free
  git/docker-compose.gitlab.yml    GitLab CE
  git/.env.example
  git/external.env                 пустой файл дополнительных настроек GitFlic
  observe/prometheus/targets/     node-runners.yml.example: цели node-exporter новых ВМ
  alloy/ship.alloy                отправка логов в Loki с core, runner и ci-runner
  runner/docker-compose.yml       uprava-runner: песочницы агентов, node-exporter, Alloy
  runner/.env.example
  ci-runner/docker-compose.gitflic-runner.yml  агент CI GitFlic
  ci-runner/docker-compose.gitlab-runner.yml   GitLab Runner для клиентов
  ci-runner/.env.example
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
   Диски: `.210` → `/var/lib/uprava`, `.211` → `/var/lib/uprava-data`, `.214` → `/var/lib/uprava-observe`, `.215` → `/var/opt/gitlab`.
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
   node-exporter на `.210`, `.211` и `.215` поднимается вместе с compose этих ВМ (см. «Метрики, логи и дашборд»).
5. **uprava-git.** После переноса data-root и очистки старого GitLab:
   ```sh
   cd deploy/git
   cp .env.example .env && chmod 600 .env
   # ключи из инструкции GitFlic «Запуск с помощью Docker Compose» положить в том gitflic_cert
   docker compose -f docker-compose.gitflic.yml up -d
   ```
   GitLab CE для клиентов: `docker compose -f docker-compose.gitlab.yml up -d`.

## Раннеры: uprava-runner и uprava-ci-runner

Для работы агентов и для CI владелец создаёт две отдельные ВМ. На старте у них скромные ресурсы, позже их можно увеличить. Адреса ниже — пример, после создания ВМ их нужно заменить в `.env` и в списке целей Prometheus.

| ВМ | Адрес (пример) | Что работает |
| --- | --- | --- |
| uprava-runner | 192.168.33.216 | песочницы для живой работы ИИ-агентов, node-exporter, Alloy |
| uprava-ci-runner | 192.168.33.217 | агент CI GitFlic (или GitLab Runner для установок у клиентов), node-exporter, Alloy |

`.214` остаётся для метрик и логов.

**Чем runner отличается от ci-runner.** `runner` — песочница, в которой ИИ-агент правит код, запускает локальные тесты и показывает превью веток. Агент считается недоверенной средой, поэтому его контейнеры работают без прав root на хосте, с ограничениями CPU, памяти и числа процессов, без ключей деплоя и секретов CI. `ci-runner` — автоматический конвейер после push или merge request: сборка образов, полный прогон тестов, публикация в реестр. Для сборки образов ему нужен доступ к Docker-демону, а это фактически права root на ВМ, и у него есть секреты реестра и деплоя. Поэтому агенты и CI не делят одну ВМ: компрометация песочницы не должна давать доступ к Docker-демону и секретам CI, а тяжёлая сборка не должна тормозить работу агентов.

### uprava-runner

```sh
sudo deploy/scripts/setup-docker-dataroot.sh /var/lib/uprava-runner
sudo mkdir -p /var/lib/uprava-runner/work
cd deploy/runner
cp .env.example .env && chmod 600 .env      # указать адрес ВМ
docker compose up -d                         # node-exporter и Alloy
docker compose --profile sandbox run --rm sandbox <команда>   # пробный запуск песочницы
```

Шаблон `sandbox` запускается по требованию для одного прогона агента. Контейнер одноразовый, на большом диске остаётся только рабочий каталог прогона `RUNNER_WORK_DIR/<прогон>`. Ограничения на старте (ВМ 2 vCPU / 4 ГБ, один прогон одновременно): `RUNNER_CPUS=1.5`, `RUNNER_MEMORY=2g` без swap, `RUNNER_PIDS=512`, `/tmp` — tmpfs 1 ГБ. Корневая файловая система контейнера только для чтения, все capabilities сняты, `no-new-privileges`, `init: true`. `RUNNER_SANDBOX_INTERNAL=true` полностью отключает сеть у прогонов агентов.

**Запуск без root на хосте.** На runner Docker работает с переназначением пользователей (userns-remap), поэтому root внутри контейнера агента на хосте соответствует непривилегированному пользователю. В `/etc/docker/daemon.json` на этой ВМ добавить и перезапустить Docker:

```json
{ "data-root": "/var/lib/uprava-runner/docker", "userns-remap": "default" }
```

```sh
sudo systemctl restart docker
docker info --format '{{json .SecurityOptions}}'   # должно быть userns
sudo ls -ld /var/lib/uprava-runner/work             # владелец — начало диапазона dockremap из /etc/subuid
```

`userns-remap` и rootless Docker взаимно исключают друг друга с некоторыми возможностями (например, с --privileged), для песочниц агентов это не нужно. Рабочий каталог должен принадлежать uid, в который отображается `RUNNER_UID` (начало диапазона `dockremap` плюс 1000). node-exporter и Alloy в этом compose запускаются с `userns_mode: host`, иначе они не увидят хост и сокет Docker. Сокет Docker в песочницу не монтируется.

### uprava-ci-runner

**GitFlic** (контур владельца, сервер GitFlic Free на `.215`):

```sh
sudo deploy/scripts/setup-docker-dataroot.sh /var/lib/uprava-ci
cd deploy/ci-runner
cp .env.example .env && chmod 600 .env
# URL и токен регистрации: GitFlic → Панель администратора → CI/CD (http://192.168.33.215:8080/admin/runners)
# вписать GITFLIC_REG_URL, GITFLIC_REG_TOKEN и адрес ВМ CI_BIND_IP
docker compose -f docker-compose.gitflic-runner.yml up -d
docker compose -f docker-compose.gitflic-runner.yml logs gitflic-runner
```

На скромных стартовых ресурсах задачи выполняются по одной (`GITFLIC_CONCURRENCY_MODE=DEFAULT`). Когда ресурсов станет больше, можно поставить `CUSTOM` и `GITFLIC_CONCURRENCY_LIMIT=2..4`.

Доступ к Docker для задач CI:
- **По умолчанию** в контейнер агента смонтирован сокет Docker хоста, `GITFLIC_DIND=false` и `GITFLIC_PRIVILEGED=false`. Задачи запускают соседние контейнеры на этом демоне. Доступ к сокету равносилен root на этой ВМ, поэтому ci-runner — отдельная ВМ без нагрузок агентов, а userns-remap на ней не включается.
- **Docker-in-Docker:** `GITFLIC_DIND=true` и `GITFLIC_PRIVILEGED=true`, контейнеры задач становятся привилегированными. Только для доверенных проектов.

**GitLab Runner** (установки у клиентов с GitLab CE):

```sh
cd deploy/ci-runner
# токен glrt-… из GitLab → Admin → CI/CD → Runners → New instance runner вписать в GITLAB_RUNNER_TOKEN, задать GITLAB_URL
docker compose -f docker-compose.gitlab-runner.yml --profile register run --rm register
docker compose -f docker-compose.gitlab-runner.yml up -d
```

Исполнитель docker, одна задача одновременно (`concurrent = 1` в новом `config.toml`), память и CPU задачи — `GITLAB_RUNNER_JOB_MEMORY` и `GITLAB_RUNNER_JOB_CPUS`. По умолчанию задачи работают с демоном хоста через сокет. Для сервисов `docker:dind` задать `GITLAB_RUNNER_PRIVILEGED=true` до регистрации.

### Метрики и логи раннеров

node-exporter на обеих ВМ публикует `:9100` только на внутреннем адресе своей ВМ. Чтобы Prometheus на `.214` начал его собирать, на `.214` скопировать пример и вписать реальные адреса:

```sh
cd deploy/observe/prometheus/targets
cp node-runners.yml.example node-runners.yml
# отредактировать адреса; Prometheus перечитывает targets/*.yml раз в минуту, перезапуск не нужен
```

Файлы `targets/*.yml` хранятся только на сервере и в git не попадают, в репозитории лежит только `node-runners.yml.example`.

Alloy на runner и ci-runner отправляет логи контейнеров compose-проекта `uprava-ci-runner` / `uprava-runner` в Loki на `.214`. Логи контейнеров прогонов агентов и задач CI по умолчанию не собираются; чтобы собирать их, добавить их проекты в `RUNNER_LOG_PROJECTS` / `CI_LOG_PROJECTS` (регулярное выражение).

## Сеть и порты

Порты опубликованы на адресе своей ВМ, а не на `0.0.0.0`. Опубликованные Docker порты обходят ufw, поэтому привязка к адресу важна.

| Порт | Где | Кто ходит |
| --- | --- | --- |
| 80, 443 | .210 | пользователи кабинета в сети |
| 5432 | .211 | .210 (API и миграции) |
| 9187 | .211 | .214 (Prometheus) |
| 3000, 9090, 3100 | .214 | администратор, отправители логов |
| 8080, 2222 | .215 | веб и SSH GitFlic |
| 9100 | runner, ci-runner | .214 (Prometheus) |

## Метрики, логи и дашборд

**`/metrics` API.** API отдаёт метрики в формате Prometheus на `GET /metrics`: запросы и задержка по шаблонам маршрутов (`uprava_http_requests_total`, `uprava_http_request_duration_seconds`), решения OPA по классу действия и исходу allow / card / deny (`uprava_opa_decisions_total`), карточки решений по статусу, живой подсчёт из базы (`uprava_decision_cards_total`), операции банка sync / import / payment (`uprava_bank_operations_total`), события форджей webhook / gate_check / merge (`uprava_forge_events_total`), доступность базы (`uprava_db_ready`) и показатели процесса. Внешних библиотек для этого нет.

Защита `/metrics`:
- **Caddy** на .210 пропускает `/metrics` только от адреса `METRICS_SCRAPE_IP` (по умолчанию `192.168.33.214`), всем остальным отвечает 404. Prometheus на .214 собирает `http://192.168.33.210/metrics` через Caddy, порт API 3100 наружу не публикуется.
- **`UPRAVA_METRICS_TOKEN`** (deploy/core/.env, необязательно): если задан, API требует заголовок `Authorization: Bearer <токен>`. То же значение кладётся на .214 в `deploy/observe/secrets/metrics_token` (`chmod 600`); Prometheus отправляет его сам. Каталог `secrets/` в git не попадает: в репозитории лежит только `metrics_token.example`. Создать файл:
  ```sh
  cd deploy/observe
  cp secrets/metrics_token.example secrets/metrics_token && chmod 600 secrets/metrics_token
  # если токен задан, вписать его одной строкой: printf '%s' "$TOKEN" > secrets/metrics_token
  ```
  Если токен не используется, оставьте `metrics_token` пустым: Prometheus тогда не шлёт заголовок.
- **`UPRAVA_METRICS_ALLOW`** (необязательно): список IP или IPv4-подсетей через запятую, которым разрешён `/metrics`. Нужен при прямом доступе к порту API, например при локальном запуске. За Caddy оставьте пустым: API видит адрес контейнера Caddy, а не клиента.

**Логи.** API пишет в stdout по одной строке JSON на запрос: `timestamp`, `level`, `msg`, `request_id`, `method`, `route`, `path`, `status`, `duration_ms`. Строка запроса, заголовки, тела и токены в лог не попадают. `UPRAVA_LOG_REQUESTS=0` отключает эти записи. Входящий `X-Request-Id` сохраняется, если состоит из безопасных символов, и возвращается в ответе. Логи контейнеров .210 (API, OPA, Caddy, migrate) отправляет в Loki на .214 сервис `alloy` в compose core. Он использует общий конфиг `deploy/alloy/ship.alloy` и адрес `OBSERVE_HOST_IP`, портов не публикует, интерфейс Alloy слушает только внутри контейнера. В Loki логи различаются метками `vm`, `service` и `container`.

**node-exporter** работает на всех ВМ контура, включая runner и ci-runner, и публикует `:9100` только на внутреннем адресе своей ВМ: .210, .211 и .215 — сервисы в compose core, data и git (оба шаблона), .214 — в compose observe. Prometheus уже перечисляет все четыре цели в задании `node`, а также `postgres-exporter` на .211:9187 и API. Раннеры добавляются через `targets/*.yml` (см. «Метрики и логи раннеров»).

**Дашборд Grafana** «Управа — обзор» (`deploy/observe/grafana/dashboards/uprava-overview.json`) подключается автоматически из папки Uprava: RPS, задержка p50/p95/p99 и 5xx API, решения OPA и карточки, ждущие владельца, операции банка и события форджей, CPU / RAM / диски всех ВМ и состояние целей сбора.

## Бот Telegram: карточки решений

Бот присылает владельцу каждую открытую карточку решения в личный чат с кнопками «Одобрить», «Отклонить» и «Вернуть на доработку». Одобрение в боте — двумя нажатиями в окне `confirm.two_tap.window`. Когда карточка решена в любом канале или истекла, сообщение переписывается с итогом, кнопки убираются. Карточки с суммой выше порога TOTP в боте одобрить нельзя: только в Mini App с кодом TOTP или в кабинете; отклонить и вернуть их из бота можно.

1. Токен бота передаётся только через защищённую карточку секрета в приложении, не через Telegram. На сервере вписать его в `deploy/core/.env` как `TELEGRAM_BOT_TOKEN`.
2. Задать `TELEGRAM_WEBHOOK_SECRET`: 16–256 символов из `A-Z a-z 0-9 _ -`, например `openssl rand -hex 32`. Канал включается, только если заданы и токен, и секрет.
3. Задать `UPRAVA_OWNER_TG_ID` (Telegram ID владельца). `UPRAVA_OWNER_TG_CHAT_ID` нужен, только если чат отличается от этого ID.
4. Задать `UPRAVA_PUBLIC_URL` — публичный адрес HTTPS, по которому Telegram доставляет вебхук.
5. Перезапустить API: `docker compose up -d api` в `deploy/core`.
6. Владелец входит в кабинет, открывает «Настройки» → «Telegram», нажимает «Зарегистрировать вебхук», затем пишет боту `/start`.

**Публичный доступ для вебхука.** Caddy на `.210` доступен только внутри сети, а Telegram доставляет вебхуки только на публичный HTTPS-адрес. Нужен внешний прокси с действующим сертификатом, который пересылает на API **только** `POST /api/v1/telegram/webhook` и отвечает 404 на все остальные пути. Кабинет, API и `/metrics` наружу не публикуются. Сам запрос вебхука проверяется в API: заголовок `X-Telegram-Bot-Api-Secret-Token` сравнивается с `TELEGRAM_WEBHOOK_SECRET` за постоянное время, нажатия кнопок принимаются только от Telegram ID владельца в его чате, повторные доставки отсеиваются по `update_id`. Состояние канала и последняя ошибка отправки видны на вкладке «Telegram» и в `GET /api/v1/telegram/status`. Отправку можно запустить вручную кнопкой «Отправить ожидающие карточки»; уведомления выключаются настройкой `telegram.notify.cards`.

## Секреты

Все пароли и токены задаются только в `.env` на сервере (`chmod 600`). В git попадают только `.env.example` с заглушками. Секреты нельзя пересылать в Telegram. Токен T-API передаётся через защищённую карточку секрета в приложении.

## Проверка без Docker

На машине без демона Docker файлы compose проверяются командой `docker compose -f <файл> config` (нужен только CLI compose), а `Dockerfile` — через `hadolint`.
