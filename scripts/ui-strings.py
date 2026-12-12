# UI copy for the web cabinet (ui.* keys) → packages/core/locales/{ru,en}.json. Run: python3 scripts/ui-strings.py
import json, re, pathlib, sys
S = {
 'ui.app.holding': ('Холдинг «Вега»', 'Vega holding'),
 'ui.role.owner': ('Владелец', 'Owner'), 'ui.role.observer': ('Наблюдатель', 'Observer'),
 'ui.nav.main': ('Главное', 'Main'), 'ui.nav.manage': ('Управление', 'Governance'), 'ui.nav.more': ('Ещё', 'More'),
 'ui.nav.overview': ('Обзор холдинга', 'Holding overview'), 'ui.nav.decisions': ('Решения', 'Decisions'), 'ui.nav.companies': ('Компании', 'Companies'),
 'ui.nav.treasury': ('Касса', 'Treasury'), 'ui.nav.constitution': ('Конституция и рубильники', 'Constitution & switches'), 'ui.nav.settings': ('Настройки системы', 'System settings'),
 'ui.nav.dictionaries': ('Словари', 'Dictionaries'), 'ui.nav.audit': ('Аудит и прогоны', 'Audit & runs'),
 'ui.top.language': ('Язык', 'Language'), 'ui.top.dark': ('Тёмная тема', 'Dark theme'), 'ui.top.light': ('Светлая тема', 'Light theme'), 'ui.top.logout': ('Выйти', 'Sign out'),
 'ui.login.title': ('Вход в кабинет', 'Sign in to the cabinet'), 'ui.login.title_mini': ('Управа в Telegram', 'Uprava in Telegram'),
 'ui.login.subtitle': ('Сессия действует 12 часов', 'The session lasts 12 hours'), 'ui.login.account': ('Учётная запись', 'Account'),
 'ui.login.person_id': ('ID пользователя', 'User ID'), 'ui.login.password': ('Пароль', 'Password'), 'ui.login.submit': ('Войти', 'Sign in'),
 'ui.login.demo_hint': ('Локальная разработка: пароль владельца «{owner}», наблюдателя «{observer}»', 'Local development: owner password “{owner}”, observer “{observer}”'),
 'ui.error.generic': ('Что-то пошло не так', 'Something went wrong'),
 'ui.common.open': ('Открыть', 'Open'), 'ui.common.back': ('Назад', 'Back'), 'ui.common.all': ('Все', 'All'), 'ui.common.cancel': ('Отмена', 'Cancel'),
 'ui.common.create': ('Создать', 'Create'), 'ui.common.add': ('Добавить', 'Add'), 'ui.common.save': ('Сохранить', 'Save'), 'ui.common.edit': ('Изменить', 'Edit'),
 'ui.common.company': ('Компания', 'Company'), 'ui.common.search': ('Поиск', 'Search'), 'ui.common.yes': ('да', 'yes'), 'ui.common.no': ('нет', 'no'),
 'ui.unit.days': ('{n, plural, one {# день} few {# дня} many {# дней} other {# дня}}', '{n, plural, one {# day} other {# days}}'),
 'ui.unit.hours': ('{n, plural, one {# час} few {# часа} many {# часов} other {# часа}}', '{n, plural, one {# hour} other {# hours}}'),
 'ui.unit.minutes': ('{n} мин', '{n} min'), 'ui.unit.seconds': ('{n} с', '{n} s'),
 'ui.overview.title': ('Обзор холдинга', 'Holding overview'),
 'ui.overview.subtitle': ('{count, plural, =0 {Решений не ждёт} one {# решение ждёт вас} few {# решения ждут вас} many {# решений ждут вас} other {# решения ждут вас}}', '{count, plural, =0 {Nothing is waiting} one {# decision is waiting for you} other {# decisions are waiting for you}}'),
 'ui.overview.pending': ('Ждут решения', 'Pending decisions'), 'ui.overview.cash': ('Деньги на субсчетах', 'Cash on subaccounts'), 'ui.overview.health': ('Состояние системы', 'System health'),
 'ui.overview.waiting': ('Ждёт вас', 'Waiting for you'), 'ui.overview.all_decisions': ('Все решения', 'All decisions'), 'ui.overview.balances': ('Остатки по компаниям', 'Balances by company'), 'ui.overview.companies': ('Компании', 'Companies'),
 'ui.health.db': ('БД', 'DB'), 'ui.health.opa': ('OPA', 'OPA'), 'ui.health.execution': ('Исполнение', 'Execution'),
 'ui.switches.title': ('Рубильники', 'Kill switches'), 'ui.switches.hint': ('Блокировка — сразу, снятие — карточкой', 'Blocking is instant, unlocking needs a card'),
 'ui.switches.finance': ('Финансы', 'Finance'), 'ui.switches.payments': ('Платежи Т-Банка', 'T-Bank payments'), 'ui.switches.external_writes': ('Внешние записи', 'External writes'),
 'ui.switches.blocked': ('запрещено', 'blocked'), 'ui.switches.allowed': ('разрешено', 'allowed'), 'ui.switches.card_created': ('Создана карточка {code} — нужно ваше решение', 'Card {code} created — your decision is needed'),
 'ui.decisions.title': ('Решения', 'Decisions'), 'ui.decisions.subtitle': ('Карточки с замороженными параметрами; OPA проверяет каждое решение', 'Cards with frozen parameters; OPA checks every decision'),
 'ui.decisions.filter': ('Статус', 'Status'), 'ui.decisions.empty': ('Решений нет — всё идёт само', 'No decisions — everything runs on its own'),
 'ui.decisions.col_card': ('Карточка', 'Card'), 'ui.decisions.col_amount': ('Сумма', 'Amount'), 'ui.decisions.col_expires': ('Истекает', 'Expires'), 'ui.decisions.col_status': ('Статус', 'Status'),
 'ui.decisions.opa_card': ('OPA: нужна карточка', 'OPA: card required'), 'ui.decisions.totp_badge': ('нужен TOTP', 'TOTP required'),
 'ui.decisions.created': ('Создана', 'Created'), 'ui.decisions.expires': ('Истекает', 'Expires'), 'ui.decisions.decided': ('Решение', 'Decided'), 'ui.decisions.params_hash': ('Хэш параметров', 'Params hash'),
 'ui.decisions.frozen_params': ('Замороженные параметры', 'Frozen parameters'),
 'ui.decisions.totp_rule': ('Сумма выше порога {threshold}: в Mini App нужен код TOTP', 'Amount above {threshold}: a TOTP code is required in the Mini App'),
 'ui.decisions.totp_label': ('Код TOTP', 'TOTP code'), 'ui.decisions.dev_code': ('Демо-код', 'Demo code'),
 'ui.decisions.approve_first': ('Одобрить', 'Approve'), 'ui.decisions.return': ('Вернуть на доработку', 'Return for rework'), 'ui.decisions.reject': ('Отклонить', 'Reject'),
 'ui.decisions.second_tap': ('Нажмите ещё раз в течение {seconds, number} с, чтобы подтвердить', 'Tap again within {seconds, number} s to confirm'),
 'ui.decisions.window_hint': ('Окно второго нажатия', 'Second-tap window'), 'ui.decisions.approve_second': ('Подтвердить ({seconds} с)', 'Confirm ({seconds} s)'),
 'ui.decisions.done': ('Готово: {status}', 'Done: {status}'), 'ui.decisions.always_allow': ('Всегда разрешать', 'Always allow'),
 'ui.decisions.always_allow_hint': ('Правило на срок из настроек, с напоминанием до истечения', 'A rule for the configured term, with a reminder before it expires'),
 'ui.rules.title': ('Правила «Всегда разрешать»', '“Always allow” rules'), 'ui.rules.empty': ('Активных правил нет', 'No active rules'),
 'ui.rules.until': ('до {date}', 'until {date}'), 'ui.rules.revoked': ('отозвано', 'revoked'), 'ui.rules.revoke': ('Отозвать', 'Revoke'), 'ui.rules.created': ('Правило создано, действует до {date}', 'Rule created, valid until {date}'),
 'ui.companies.title': ('Компании, репозитории и агенты', 'Companies, repositories & agents'), 'ui.companies.subtitle': ('Бюджет месяца задаётся при создании — общего значения нет', 'The monthly budget is set at creation — there is no global default'),
 'ui.companies.tab_companies': ('Компании', 'Companies'), 'ui.companies.tab_repos': ('Репозитории', 'Repositories'), 'ui.companies.tab_agents': ('Агенты', 'Agents'), 'ui.companies.tab_autonomy': ('Автономность', 'Autonomy'),
 'ui.companies.new': ('Новая компания', 'New company'), 'ui.companies.wizard': ('Новая компания', 'New company'), 'ui.companies.name': ('Название', 'Name'),
 'ui.companies.slug': ('Код', 'Slug'), 'ui.companies.slug_hint': ('латиница, цифры, дефис', 'latin letters, digits, hyphen'),
 'ui.companies.budget': ('Бюджет месяца, ₽', 'Monthly budget, RUB'), 'ui.companies.budget_hint': ('Обязательно', 'Required'), 'ui.companies.subaccount': ('Субсчёт', 'Subaccount'),
 'ui.repos.name': ('Репозиторий', 'Repository'), 'ui.repos.hosting': ('Хостинг', 'Hosting'), 'ui.repos.add': ('Добавить репозиторий', 'Add repository'),
 'ui.repos.ssh_url': ('SSH-адрес', 'SSH URL'), 'ui.repos.ssh_only': ('Только SSH: git@… или ssh://…', 'SSH only: git@… or ssh://…'),
 'ui.hosting.gitflic': ('GitFlic', 'GitFlic'), 'ui.hosting.github': ('GitHub', 'GitHub'), 'ui.hosting.gitlab': ('GitLab', 'GitLab'),
 'ui.agents.name': ('Агент', 'Agent'), 'ui.agents.role': ('Роль', 'Role'), 'ui.agents.status': ('Статус', 'Status'), 'ui.agents.add': ('Нанять агента', 'Hire an agent'),
 'ui.autonomy.rule': ('Повышение уровня — только карточкой владельца; понижение — сразу', 'Raising a level needs an owner card; lowering applies at once'),
 'ui.autonomy.streaks': ('Серии одобрений и отказов подсказывают повышение и автопонижение', 'Approval and rejection streaks suggest promotion and auto-demotion'),
 'ui.autonomy.class': ('Класс действий', 'Action class'), 'ui.autonomy.level': ('Уровень', 'Level'), 'ui.autonomy.streak': ('Серия подряд', 'Streak'),
 'ui.autonomy.l1': ('L1 · каждое действие — карточка', 'L1 · every action is a card'), 'ui.autonomy.l2': ('L2 · в пределах лимитов', 'L2 · within limits'),
 'ui.autonomy.l3_by_rule': ('доступно по правилу', 'available by rule'),
 'ui.treasury.title': ('Касса', 'Treasury'), 'ui.treasury.subtitle': ('Двойная запись: каждая проводка сбалансирована', 'Double entry: every transaction balances'),
 'ui.treasury.balanced': ('Журнал сбалансирован', 'Ledger balanced'), 'ui.treasury.unbalanced': ('Журнал не сходится', 'Ledger unbalanced'),
 'ui.treasury.account': ('Счёт', 'Account'), 'ui.treasury.balance': ('Остаток', 'Balance'), 'ui.treasury.ledger': ('Журнал проводок', 'Ledger'),
 'ui.treasury.tx': ('Операция', 'Transaction'), 'ui.treasury.entries': ('Проводки', 'Entries'), 'ui.treasury.check_payout': ('Выплата владельцу?', 'Owner payout?'),
 'ui.treasury.payout_ok': ('Можно начислить выплату владельцу', 'Owner payout can be accrued'), 'ui.treasury.payout_no': ('Выплата недоступна: {reason}', 'Payout not available: {reason}'),
 'ui.treasury.invoices': ('Счета и вебхуки Т-Банка (мок)', 'Invoices & T-Bank webhooks (mock)'), 'ui.treasury.send_webhook': ('Вебхук CONFIRMED', 'CONFIRMED webhook'), 'ui.treasury.forged': ('Поддельный', 'Forged'),
 'ui.treasury.webhook_result': ('Ответ {status}: {response}', 'Response {status}: {response}'), 'ui.treasury.new_invoice': ('Новый счёт', 'New invoice'),
 'ui.treasury.amount_rub': ('Сумма, ₽', 'Amount, RUB'), 'ui.treasury.description': ('Назначение', 'Description'),
 'ui.account.holding_cash': ('касса холдинга', 'holding cash'), 'ui.account.development_fund': ('фонд развития', 'development fund'), 'ui.account.owner_payable': ('к выплате владельцу', 'owner payable'),
 'ui.account.psp_clearing': ('расчёты с Т-Банком', 'T-Bank clearing'), 'ui.account.external_expense': ('внешние расходы', 'external expenses'), 'ui.account.company_subaccount': ('субсчёт компании', 'company subaccount'),
 'ui.tx_kind.client_payment': ('Оплата клиента', 'Client payment'), 'ui.tx_kind.spend': ('Расход', 'Spend'), 'ui.tx_kind.transfer': ('Перевод', 'Transfer'), 'ui.tx_kind.owner_payout': ('Выплата владельцу', 'Owner payout'),
 'ui.payout_reason.transaction_not_found': ('операция не найдена', 'transaction not found'), 'ui.payout_reason.not_a_credit': ('это не поступление', 'not a credit'),
 'ui.payout_reason.already_accrued': ('уже начислено', 'already accrued'), 'ui.payout_reason.shares_not_set': ('доли не заданы', 'shares not set'),
 'ui.payout_reason.zero_share': ('доля владельца 0', 'owner share is zero'), 'ui.payout_reason.monthly_cap': ('достигнут месячный предел', 'monthly cap reached'),
 'ui.settings.title': ('Настройки системы', 'System settings'), 'ui.settings.subtitle': ('Все пороги и лимиты — здесь; повышение риска — через карточку', 'All thresholds and limits live here; raising risk goes through a card'),
 'ui.settings.read_only': ('Только чтение', 'Read-only'), 'ui.settings.tab_all': ('Все параметры', 'All parameters'), 'ui.settings.tab_company': ('По компаниям', 'Per company'), 'ui.settings.tab_history': ('История', 'History'),
 'ui.settings.search': ('Поиск параметра', 'Find a parameter'), 'ui.settings.count': ('{count, plural, one {# параметр} few {# параметра} many {# параметров} other {# параметра}}', '{count, plural, one {# parameter} other {# parameters}}'),
 'ui.settings.card_required': ('Повышение риска: создана карточка {code}', 'Risk raise: card {code} created'), 'ui.settings.card_required_hint': ('Значение изменится после вашего одобрения', 'The value changes after your approval'),
 'ui.settings.applied': ('Изменение применено и записано в аудит', 'Change applied and written to the audit log'),
 'ui.settings.key': ('Параметр', 'Parameter'), 'ui.settings.value': ('Значение', 'Value'), 'ui.settings.risk': ('Риск', 'Risk'), 'ui.settings.changed': ('изменено', 'changed'),
 'ui.settings.per_company': ('по компании', 'per company'), 'ui.settings.reset': ('Сбросить', 'Reset'), 'ui.settings.change': ('Изменение', 'Change'), 'ui.settings.raises': ('повышает риск', 'raises risk'),
 'ui.settings.rollback': ('Откатить', 'Roll back'), 'ui.settings.change_link': ('изменить в настройках', 'change in settings'),
 'ui.risk.increase': ('риск при повышении', 'riskier when raised'), 'ui.risk.decrease': ('риск при снижении', 'riskier when lowered'), 'ui.risk.change': ('любое изменение', 'any change'), 'ui.risk.none': ('—', '—'),
 'ui.dict.title': ('Словари', 'Dictionaries'), 'ui.dict.subtitle': ('Агенты готовят черновики, владелец утверждает; интерфейс показывает только утверждённое', 'Agents draft, the owner approves; the UI shows approved text only'),
 'ui.dict.portal_default': ('Язык портала по умолчанию', 'Portal default language'), 'ui.dict.locale': ('Словарь', 'Dictionary'), 'ui.dict.status': ('Статус', 'Status'),
 'ui.dict.key': ('Ключ', 'Key'), 'ui.dict.message': ('Текст (ICU)', 'Text (ICU)'), 'ui.dict.shown_now': ('сейчас показывается', 'shown now'),
 'ui.dict.approve': ('Утвердить', 'Approve'), 'ui.dict.reject': ('Отклонить', 'Reject'), 'ui.dict.draft_title': ('Черновик', 'Draft'),
 'ui.dict.draft_hint': ('Новый текст станет виден после утверждения', 'New text becomes visible after approval'), 'ui.dict.save_draft': ('Сохранить черновик', 'Save draft'),
 'ui.dict.exchange': ('Экспорт и импорт', 'Export & import'), 'ui.dict.format': ('Формат', 'Format'), 'ui.dict.export': ('Скачать ru + en', 'Download ru + en'),
 'ui.dict.import': ('Файл для импорта', 'File to import'), 'ui.dict.import_hint': ('Изменённые строки придут черновиками', 'Changed strings arrive as drafts'), 'ui.dict.import_btn': ('Импортировать', 'Import'),
 'ui.dict.imported': ('{count, plural, =0 {Изменений нет} one {# черновик создан} few {# черновика создано} many {# черновиков создано} other {# черновика создано}}', '{count, plural, =0 {No changes} one {# draft created} other {# drafts created}}'),
 'ui.dict.audit': ('Журнал словарей', 'Dictionary log'),
 'ui.audit.title': ('Аудит и прогоны', 'Audit & runs'), 'ui.audit.subtitle': ('Журнал только дописывается; записи связаны цепочкой SHA-256', 'Append-only log chained with SHA-256'),
 'ui.audit.verify': ('Проверить целостность', 'Verify integrity'), 'ui.audit.verified': ('Цепочка цела: {count} записей', 'Chain intact: {count} records'), 'ui.audit.broken': ('Цепочка нарушена на записи {id}', 'Chain broken at record {id}'),
 'ui.audit.action': ('Действие', 'Action'), 'ui.audit.actor': ('Кто', 'Actor'), 'ui.audit.time': ('Время', 'Time'),
 'ui.tz.label': ('Часовой пояс', 'Time zone'), 'ui.tz.portal_default': ('По умолчанию портала', 'Portal default'), 'ui.tz.portal_default_tz': ('По умолчанию портала ({tz})', 'Portal default ({tz})'), 'ui.tz.effective': ('Сейчас показывается: {tz} ({label})', 'Currently shown in {tz} ({label})'),
 'ui.runs.title': ('Прогоны', 'Runs'), 'ui.runs.submit': ('Запустить прогон', 'Start a run'), 'ui.runs.mock_hint': ('Слой исполнения: MockExecutionAdapter', 'Execution layer: MockExecutionAdapter'),
 'ui.runs.agent': ('Агент', 'Agent'), 'ui.runs.prompt': ('Задание', 'Prompt'), 'ui.runs.start': ('Запустить', 'Start'),
 'ui.constitution.title': ('Конституция и рубильники', 'Constitution & switches'), 'ui.constitution.subtitle': ('Границы полномочий холдинга и компаний', 'Authority boundaries of the holding and its companies'),
 'ui.constitution.version': ('Версия {v}', 'Version {v}'), 'ui.constitution.empty': ('Конституция ещё не принята', 'No constitution accepted yet'),
 'ui.constitution.empty_hint': ('Версия принимается только карточкой владельца', 'A version is accepted only by an owner card'),
 'ui.constitution.scope': ('Рамки компаний', 'Company scope'), 'ui.constitution.budget': ('бюджет {amount} в месяц', 'budget {amount} per month'),
 'ui.company_role.operating': ('операционная', 'operating'), 'ui.company_role.service': ('общая служба', 'shared service'), 'ui.company_role.holding': ('холдинг', 'holding'),
}
for s, (ru, en) in {'PENDING': ('ждёт', 'pending'), 'AWAITING_SECOND_TAP': ('ждёт второго нажатия', 'awaiting second tap'), 'APPROVED': ('одобрено', 'approved'), 'EXECUTED': ('исполнено', 'executed'),
  'REJECTED': ('отклонено', 'rejected'), 'RETURNED': ('возвращено', 'returned'), 'EXPIRED': ('истекло', 'expired'), 'CANCELLED': ('отменено', 'cancelled'), 'FAILED': ('ошибка', 'failed'),
  'draft': ('черновик', 'draft'), 'approved': ('утверждено', 'approved'), 'rejected': ('отклонено', 'rejected'), 'finished': ('завершён', 'finished'), 'running': ('идёт', 'running'),
  'queued': ('в очереди', 'queued'), 'failed': ('ошибка', 'failed'), 'NEW': ('новый', 'new'), 'CONFIRMED': ('оплачен', 'paid')}.items():
  S.setdefault(f'ui.status.{s.lower()}', (ru, en))
for k, (ru, en) in {'action': ('Действие агента', 'Agent action'), 'setting.change': ('Изменение настройки', 'Setting change'), 'autonomy.promote': ('Повышение автономности', 'Autonomy promotion'),
  'switch.unlock': ('Снятие блокировки', 'Switch unlock'), 'spend': ('Расход', 'Spend'), 'spend.over_limit': ('Расход сверх лимита', 'Spend over limit')}.items():
  S[f'ui.card_type.{k}'] = (ru, en)
for k, (ru, en) in {'decisions': ('Решения', 'Decisions'), 'confirm': ('Подтверждения', 'Confirmations'), 'rules': ('Правила', 'Rules'), 'autonomy': ('Автономность', 'Autonomy'),
  'money': ('Деньги', 'Money'), 'budget': ('Бюджеты', 'Budgets'), 'payments': ('Платежи', 'Payments'), 'treasury': ('Касса', 'Treasury'), 'agents': ('Агенты', 'Agents'),
  'session': ('Сессии', 'Sessions'), 'notifications': ('Уведомления', 'Notifications'), 'i18n': ('Язык', 'Language'), 'repos': ('Репозитории', 'Repositories'),
  'fx': ('Курсы валют', 'FX rates'), 'review': ('Ревью', 'Review'), 'ratio': ('Соотношения', 'Ratios'), 'audit': ('Аудит', 'Audit'), 'security': ('Безопасность', 'Security'), 'currency': ('Валюта', 'Currency'), 'economy': ('Экономика', 'Economy'), 'notify': ('Уведомления', 'Notifications'), 'rights': ('Права', 'Rights'), 'sales': ('Продажи', 'Sales'), 'subs': ('Подписки', 'Subscriptions'), 'system': ('Система', 'System'), 'workshop': ('Цех', 'Workshop')}.items():
  S[f'ui.section.{k}'] = (ru, en)

root = pathlib.Path(__file__).resolve().parent.parent
# sections actually used by the registry
reg = (root / 'packages/core/src/settings/registry.ts').read_text()
missing_sections = sorted({m for m in re.findall(r"def\('([a-z_]+)'", reg)} - {k.split('.')[-1] for k in S if k.startswith('ui.section.')})
for m in missing_sections: S[f'ui.section.{m}'] = (m, m)
# keys referenced literally in the web code
used = set()
for f in (root / 'packages/web/src').rglob('*.tsx'):
  used |= set(re.findall(r"t\('(ui\.[a-z0-9_.]+)'", f.read_text()))
miss = sorted(k for k in used if k not in S)
if miss: print('MISSING', miss); sys.exit(1)
for i, lang in enumerate(['ru', 'en']):
  p = root / f'packages/core/locales/{lang}.json'
  d = json.loads(p.read_text()); d = {k: v for k, v in d.items() if not k.startswith('ui.')}
  d.update({k: v[i] for k, v in S.items()})
  p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
print('ok', len(S), 'ui keys; sections added raw:', missing_sections)
