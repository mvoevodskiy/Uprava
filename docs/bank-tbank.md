# Банк: Т-Бизнес (T-API) — подключение

Документация: https://developer.tbank.ru/docs/api · OpenAPI: https://business.tbank.ru/openapi/docs/openapi.yaml

## Архитектура
- `packages/bank` — `BankPort` (не зависит от банка), `MockBankAdapter` (по умолчанию), `TBankBusinessAdapter`.
- `packages/bank-import` — внешний слой «загрузки»: разбор выписок 1С (1CClientBankExchange) и CSV; не знает про банк.
- Выбор адаптера: настройка `bank.adapter` (mock | tbank_business) или env `UPRAVA_BANK_ADAPTER`. Смена — через карточку (risky).
- Секреты только ссылками (`vault://…`): `bank.tbank.token_ref`, `mtls_cert_ref`, `mtls_key_ref`, `ca_ref`.

## Эндпоинты T-API
| Назначение | Метод | Scope |
|---|---|---|
| Счета | GET /api/v4/bank-accounts | opensme/inn/[{inn}]/kpp/[{kpp}]/bank-accounts/get |
| Выписка | GET /api/v1/statement | выписка по счёту |
| Черновик платёжки | POST /api/v1/payment/create | создание платёжки |
| Статус | POST /api/v1/payment/status | — |
| Проведение (только режим pay, mTLS) | POST /api/v1/payment/ruble-transfer/pay | .../payments/rub-pay |
| Платёж по id (mTLS) | GET /api/v1/payment/{paymentId} | — |
| Выставить счёт | POST /api/v1/invoice/send | — |
| Статус счёта | GET /api/v1/openapi/invoice/{invoiceId}/info | — |

Хосты: прод `https://business.tbank.ru/openapi`, защищённый (mTLS) `https://secured-openapi.tbank.ru`; песочница `https://business.tbank.ru/openapi/sandbox` с токеном `TBankSandboxToken` (без сертификата).

## Что нужно для боевого режима
1. Токен T-API (Т-Бизнес → Интеграции → T-API) с нужными scope: счета, выписка, создание платёжек, для режима `pay` — rub-pay. Выпускающий должен иметь роль в продукте. Токен гаснет через 90 дней без использования.
2. Список IP токена: статический IP управляющей ВМ (IP этой машины 104.28.226.37 — прокси и может меняться).
3. mTLS-сертификат и ключ — только для режима `pay` в проде (методы на secured-хосте).
4. Доверие российскому корневому УЦ (серверные сертификаты Т-Банка): `bank.tbank.ca_ref` или `NODE_EXTRA_CA_CERTS`.
5. Режим платежей `bank.payment_mode`: `draft` (по умолчанию — платёжка уходит черновиком, подпись в банке) или `pay`.

## Безопасность платежей
- Платёж уходит в банк только после одобрения: карточка владельца (`bank.payment.autolimit` = 0 → всегда карточка) либо свежее решение OPA в пределах лимита.
- Одобрение перепроверяется в момент отправки; вызов банка — вне транзакции БД; ключ идемпотентности = id платежа.
- Все вызовы банка пишутся в аудит без секретов.

## Баланс и овердрафт
- В ответе `GET /api/v4/bank-accounts` поле `balance.otb` включает кредитный лимит овердрафта, тогда как `balance.realOtb` и `balance.balance` отражают собственные средства.
- Адаптер всегда записывает собственные средства в `balanceMinor` / `availableMinor` (из `realOtb` с запасным вариантом `balance.balance`, никогда не используя `otb`).
- Овердрафт вычисляется отдельно (`overdraftMinor = max(0, otb - realOtb)`) и не включается в сводный баланс и лимиты.
