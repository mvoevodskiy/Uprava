# Управа — монорепо (v0.5, этапы 1–2: бэкенд + кабинет)

Слой управления холдинга: конституция, карточки решений, OPA (default deny), казна, аудит, настройки, словари.
Слой исполнения — за интерфейсом `ExecutionPort` (Paperclip-адаптер или свой движок; решение — после спайка).

Спецификация: `../v0.4/` + **`../v0.5/SPEC-v0.5-delta.md`** (дельта побеждает при расхождении).
Разделы дельты (Δ1–Δ12) упоминаются в комментариях кода.

## Структура

```text
db/
  roles.sql                     роли кластера (DBA, один раз): uprava_owner / uprava_app / uprava_readonly
  migrations/001_init.sql       схема `uprava`: audit_log (append-only + цепочка SHA-256), companies, repositories
                                (hosting: gitflic|github|gitlab, только SSH), agents, autonomy_assignments (L1–L3,
                                L3 только с карточкой), decision_cards (параметры заморожены), always_allow_rules
                                (без глобальной звёздочки), treasury_accounts / transactions / ledger_entries (двойная
                                запись, субсчёт не уходит в минус), payment_invoices, payment_webhooks, currency_rates,
                                cost_attributions, share_tables, owner_payouts, system_settings +
                                company_setting_overrides + user_setting_values + setting_change_history,
                                i18n_dictionaries + i18n_entries + i18n_audit, role_documents (+ versions),
                                constitution_versions
  migrations/002_settings_seed.sql  СГЕНЕРИРОВАН из реестра настроек (pnpm gen:seed)
  migrations/004_timezones.sql    часовой пояс: тип `timezone` в настройках, `i18n.timezone` (портал, Europe/Moscow),
                                `i18n.user_timezone` (личный, пусто = портал)
  migrations/003_sessions_and_hardening.sql  сессии (хранится только SHA-256 токена), номера карточек D-0001,
                                утверждённый текст словаря, хэш аудита в UTC (проверяется с любого соединения)
  test/migrations.test.ts       применяет миграции в PGlite (PostgreSQL в WASM) и проверяет инварианты
opa/policies/
  authz.rego                    действия: L1–L3, лимиты из настроек, ratio, рубильники, TOTP, «Всегда разрешать»
  settings.rego                 изменение настроек: только владелец, повышение риска → карточка, откат так же
  documents.rego                версии документов ролей и конституция
  *_test.rego                   unit-тесты Rego
packages/execution-port/        контракт ExecutionPort (RunRequest, RunEvent, AgentSpec, ToolPolicy, порт) + MockExecutionAdapter
packages/core/
  src/settings/                 реестр (≈60 параметров, ключи как в макетах), резолвер (пользователь → компания →
                                общее → умолчание), проверка повышения риска, история и откат, генератор seed
  src/fx/cbr.ts                 курс ЦБ × коэффициент (BigInt, до копейки), парсер XML_daily, провайдер с кэшем
  src/tbank/mock.ts             токен Т-Банка, мок-адаптер (идемпотентность), обработчик webhook (дедуп, доля владельца)
  src/i18n/loader.ts            словари ICU, язык пользователя / портала / запасной, деньги ru/en, CSV и XLIFF
  src/decisions/                карточки (hash параметров, два нажатия, TOTP RFC 6238, initData Mini App, сессия),
                                «Всегда разрешать», автономность (повышение/автопонижение), ratio
  locales/ru.json, en.json      словари-образцы
packages/db/                    доступ к данным для pg и PGlite: миграции, аудит + verifyAuditChain, компании и репозитории,
                                агенты и автономность, карточки и «Всегда разрешать», казна (двойная запись, webhooks Т-Банка,
                                право на выплату владельцу), настройки (план → карточка/применение, история, откат), словари
packages/opa/                   вычислитель OPA: CLI (OPA_BIN → ../tools/opa → PATH) или HTTP (OPA_URL);
                                любая ошибка или таймаут = отказ
packages/api/                   HTTP API на Hono: src/app.ts (ошибки, сессии, RBAC), src/routes.ts (все /api/v1),
                                src/main.ts (dev-сервер), test/ (сквозные тесты: PGlite + настоящий OPA)
packages/web/                   кабинет и Telegram Mini App: React 19 + Vite + Astryx 0.7.22 (тема «Кабинет», светлая/тёмная),
                                Lucide, ECharts; все данные — из /api/v1, весь текст — из утверждённых словарей /api/v1/i18n;
                                public/ — логотип «Подпись», favicon, manifest; e2e/smoke.mjs — сквозной тест в Playwright
scripts/opa-test.sh             opa fmt + check --strict + test
scripts/ui-strings.py           тексты интерфейса (ui.*, ru/en) → packages/core/locales; при старте API попадают в словари
scripts/dev.mjs                 pnpm dev: API + web вместе
```

## Команды

Нужны Node ≥ 24 и pnpm 10. OPA ≥ 1.0 — для Rego-тестов (не npm-зависимость).

```bash
pnpm install
pnpm typecheck        # tsc --noEmit, strict
pnpm test             # vitest: core, execution-port, db, opa, сквозные тесты API (PGlite + настоящий OPA)
pnpm test:opa         # OPA_BIN, ../tools/opa или `opa` в PATH
pnpm --filter @uprava/api dev   # API на 127.0.0.1:3100 (PORT, HOST); DATABASE_URL → PostgreSQL, иначе PGlite
                                # (UPRAVA_PGLITE_DIR — каталог, без него в памяти); OPA_URL — OPA-сервер
pnpm check            # всё вместе
pnpm gen:seed         # перегенерировать db/migrations/002_settings_seed.sql после правки реестра
```

Миграции на настоящем PostgreSQL 17:

```bash
psql -v ON_ERROR_STOP=1 -d postgres -f db/roles.sql          # суперпользователь/DBA
createdb -O uprava_owner uprava                               # отдельная БД, не база Paperclip
psql -v ON_ERROR_STOP=1 -d uprava -c 'SET ROLE uprava_owner' -f db/migrations/001_init.sql -f db/migrations/002_settings_seed.sql -f db/migrations/003_sessions_and_hardening.sql
```

(или `migrate(db)` из `@uprava/db` — ведёт учёт в `public.uprava_migrations`).

## Запуск локально (API + кабинет)

```bash
pnpm install
pnpm dev                  # API :3100 (PGlite в памяти + демо-данные) и кабинет http://127.0.0.1:5173
```

- Вход в кабинет: владелец «Михаил Воеводский» / `owner-dev`, наблюдатель «Анна Ким» (только «Лучина») / `observer-dev`.
  Демо-учётки и пароли существуют только при `UPRAVA_DEV_SEED=1` (так запускает `pnpm dev`).
- Mini App без Telegram: http://127.0.0.1:5173/?tg=1 — мобильный вид, сессия канала `telegram_miniapp`
  (два нажатия за 60 с и TOTP для сумм выше порога). Кнопка «Демо-код» показывает текущий TOTP — только в dev.
  В настоящем Telegram initData берётся из `tgWebAppData` и отправляется в `/api/v1/auth/telegram`.
- Демо-данные: 3 компании, репозитории на GitFlic/GitHub/GitLab, агенты, оплаты через мок Т-Банка, карточки
  в очереди (одна на 600 000 ₽ — для TOTP), правило «Всегда разрешать», изменения настроек, прогон, черновики словаря.
- По отдельности: `UPRAVA_DEV_SEED=1 pnpm --filter @uprava/api dev` и `pnpm --filter @uprava/web dev`
  (`UPRAVA_API_URL` — адрес API для прокси Vite).

Проверки:

```bash
pnpm typecheck && pnpm build && pnpm test && pnpm test:opa
pnpm e2e                  # после pnpm build: поднимает API и vite preview, гоняет Chrome без окна (CHROME_PATH),
                          # кладёт снимки в .verify-shots/ (не в git)
```

## API (этапы 1–2)

Все ответы с ошибкой: `{"error":{"code","message","details"}}`; `message` — из словаря `errors.<code>` на языке
`Accept-Language`/пользователя. Сессии: `Authorization: Bearer <token>`, срок из `session.web` / `session.miniapp` (12 ч).
Наблюдатель — только чтение (кроме своего языка и личных настроек).

| Группа | Маршруты |
|---|---|
| служебные | `GET /health`, `GET /ready` (БД, OPA, слой исполнения) |
| вход | `POST /api/v1/auth/login`, `POST /api/v1/auth/telegram` (initData Mini App), `GET /auth/me`, `POST /auth/logout`, `POST /auth/totp/verify` |
| компании | `GET/POST /companies` (бюджет обязателен), `GET/PATCH /companies/:id`, `GET/POST /repos`, `PATCH /repos/:id` (только SSH), `GET/POST /initiatives` |
| агенты | `GET/POST /agents`, `GET/PATCH /agents/:id`, `POST /agents/:id/token`, `GET /autonomy`, `POST /autonomy/level` (повышение → карточка) |
| действия | `POST /actions` (OPA: 200 / 202 карточка / 403), `GET /switches`, `PUT /switches/:key` (снятие блокировки → карточка) |
| карточки | `GET /cards`, `GET /cards/:id`, `POST /cards/:id/confirm` (1-е нажатие), `POST /cards/:id/decide` (2-е нажатие ≤ 60 с, TOTP > 500 000 ₽ в Mini App), `POST /cards/:id/always-allow`, `GET /rules`, `DELETE /rules/:id` |
| казна | `GET /treasury/balances`, `GET /treasury/ledger`, `POST /treasury/invoices`, `POST /treasury/webhooks/tbank`, `GET /treasury/payouts/eligibility` |
| настройки | `GET /settings`, `GET /settings/overrides`, `GET /settings/history`, `PUT /settings/:key`, `PUT /settings/me/:key`, `POST /settings/history/:id/rollback` |
| словари | `GET/PUT /i18n/languages[/:locale]`, `PUT /i18n/me/language`, `GET /i18n/dictionaries/:locale`, `GET /i18n/entries`, `PUT /i18n/entries/:locale/:key`, `POST …/approve`, `POST …/reject`, `GET /i18n/audit`, `GET /i18n/export`, `POST /i18n/import` (json/csv/xliff) |
| аудит | `GET /audit`, `GET /audit/verify` |
| запуски | `GET /runs`, `POST /runs`, `GET /runs/:id` (через `ExecutionPort`; сейчас `MockExecutionAdapter`) |
| модели и подписки | `GET/POST /providers`, `GET/PUT/DELETE /providers/:id` (DELETE = отключить), `GET/POST /agents/:id/providers`, `DELETE /agents/:id/providers/:providerId`. Несколько экземпляров одного типа (`grok_build`, `cursor_agent`, `codex`, `claude`, `qwen`, `openai_compatible`); доступ `subscription` / `cli_profile` / `api_key`; только `secretRef` (vault://…, env:…), значения похожие на ключ отклоняются; запись — владелец, наблюдатель — чтение |
| хостинг репозиториев | `hosting`: `gitflic_cloud`, `gitflic_self_hosted`, `gitlab_self_hosted`, `github` (+ старые `gitflic`/`gitlab`); для self-hosted обязателен `baseUrl`, хост SSH-адреса должен с ним совпадать |
| часовой пояс | `PUT /api/v1/i18n/me/timezone` `{timezone}` (владелец и наблюдатель; `null` — по умолчанию портала); `GET /auth/me` → `timezone`, `effectiveTimezone` |
| для кабинета | `GET /settings/definitions`, `GET /treasury/invoices`, `POST /treasury/webhooks/tbank/simulate` (тестер, только мок), `GET /constitution` |
| только dev | `GET /dev/accounts`, `POST /dev/miniapp-login`, `GET /dev/totp` — 404, если сервер запущен без `UPRAVA_DEV_SEED=1` |

Без входа доступны только `GET /i18n/dictionaries/:locale` и `GET /i18n/languages` (утверждённые тексты для экрана входа).

Пока моки: Т-Банк (`MockTBankAdapter`), хранилище секретов (в памяти). Слой исполнения: по умолчанию `MockExecutionAdapter`;
`UPRAVA_EXEC_ADAPTER=paperclip` включает `PaperclipExecutionAdapter` (`PAPERCLIP_URL`, ключ — по ссылке `PAPERCLIP_API_TOKEN_REF`,
`PAPERCLIP_TIMEOUT_MS`, `PAPERCLIP_COMPANY_PREFIX`). Адаптер: синхронизация компаний/агентов, запуск через `POST /agents/{id}/wakeup`
с ключом идемпотентности, статус/отмена `heartbeat-runs`, события SSE `companies/{id}/events/stream` с откатом на опрос;
перед отправкой проверяет `ToolPolicy` и не пропускает реквизиты БД и секреты к исполнителю.

## Правила, которые код держит

- Ни одного зашитого числа поведения: всё читается из `SettingsService`; умолчания — данные реестра (seed).
- Деньги — целые копейки, только RUB в журналах; валюта наблюдения переводится по Δ9.1.
- Отсутствующее значение (рубильник, флаг, `owner_id`) закрывает действие, а не открывает.
- Секреты не лежат в репозитории; в таблицах — только ссылки (`*_secret_ref`).

## Удалённый репозиторий

`origin` = `git@gitflic.ru:mvoevodskiy/uprava.git`, ветка `v0.5`. Push выполняется только с разрешения владельца.

Дальше: worker (истечение карточек, напоминания правил за 7 дней, курс ЦБ, сводки), Tool Gateway, настоящий адаптер
Т-Банка и хранилище секретов, web на Astryx по утверждённым макетам, Telegram-бот и Mini App,
адаптер Paperclip — только после «да» на спайк.
