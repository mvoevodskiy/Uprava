# Управа — монорепо (v0.5, каркас)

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
scripts/opa-test.sh             opa fmt + check --strict + test
```

## Команды

Нужны Node ≥ 24 и pnpm 10. OPA ≥ 1.0 — для Rego-тестов (не npm-зависимость).

```bash
pnpm install
pnpm typecheck        # tsc --noEmit, strict
pnpm test             # vitest: core, execution-port, миграции в PGlite
pnpm test:opa         # нужен `opa` в PATH или OPA_BIN=/path/to/opa
pnpm check            # всё вместе
pnpm gen:seed         # перегенерировать db/migrations/002_settings_seed.sql после правки реестра
```

Миграции на настоящем PostgreSQL 17:

```bash
psql -v ON_ERROR_STOP=1 -d postgres -f db/roles.sql          # суперпользователь/DBA
createdb -O uprava_owner uprava                               # отдельная БД, не база Paperclip
psql -v ON_ERROR_STOP=1 -d uprava -c 'SET ROLE uprava_owner' -f db/migrations/001_init.sql -f db/migrations/002_settings_seed.sql
```

## Правила, которые код держит

- Ни одного зашитого числа поведения: всё читается из `SettingsService`; умолчания — данные реестра (seed).
- Деньги — целые копейки, только RUB в журналах; валюта наблюдения переводится по Δ9.1.
- Отсутствующее значение (рубильник, флаг, `owner_id`) закрывает действие, а не открывает.
- Секреты не лежат в репозитории; в таблицах — только ссылки (`*_secret_ref`).

## Когда будет удалённый репозиторий на GitFlic

Удалённого репозитория сейчас нет, push не выполнялся. Когда владелец создаст репозиторий и добавит SSH-ключ:

```bash
git remote add origin git@gitflic.ru:<owner>/<repo>.git
git push -u origin main
```

Дальше по плану (после подтверждения владельцем вопросов Δ12): `apps/api` (Fastify + zod), `apps/worker`
(graphile-worker: истечение карточек, напоминания правил, курс ЦБ, сводки), Tool Gateway, Postgres-реализации
хранилищ (`SettingsStore` и др.), web на Astryx по утверждённым макетам, Telegram-бот и Mini App,
адаптер Paperclip — только после «да» на спайк.
