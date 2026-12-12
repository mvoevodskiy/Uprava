-- Управа v0.5 — initial schema (governance layer only).
-- Spec: v0.4 + v0.5 delta (Δ2 own DB & roles, Δ6–Δ10).
--
-- ROLES & PERMISSIONS (Δ2). Roles are cluster-level and are created by the DBA once
-- with db/roles.sql (needs CREATEROLE). This migration runs as `uprava_owner`
-- (schema owner) and, if the roles exist, applies grants at the end:
--   uprava_owner    owns the schema; migrations only (NOLOGIN, reached via SET ROLE)
--   uprava_app      runtime: SELECT/INSERT/UPDATE on working tables;
--                   append-only tables: SELECT, INSERT only (no UPDATE/DELETE/TRUNCATE)
--   uprava_readonly monitor / restore-test: SELECT only
-- Append-only is enforced twice: by REVOKE for uprava_app and by triggers that reject
-- UPDATE/DELETE/TRUNCATE for every role including the owner. Corrections are new rows.
-- Money: integer minor units (kopecks), currency RUB only in ledgers [v0.4, 04].
-- No behavioural numbers are hardcoded here: defaults live in system_settings rows (Δ8).

CREATE SCHEMA IF NOT EXISTS uprava;
SET search_path TO uprava, public;

-- ───────────────────────────── enums ─────────────────────────────
CREATE TYPE company_role      AS ENUM ('operating', 'shared');
CREATE TYPE department_scope  AS ENUM ('company', 'holding');
CREATE TYPE autonomy_level    AS ENUM ('L1', 'L2', 'L3');
CREATE TYPE repo_hosting      AS ENUM ('gitflic', 'github', 'gitlab');
CREATE TYPE card_status       AS ENUM ('PENDING', 'AWAITING_SECOND_TAP', 'APPROVED', 'REJECTED', 'RETURNED', 'EXPIRED', 'CANCELLED', 'EXECUTED');
CREATE TYPE decision_channel  AS ENUM ('web', 'telegram_bot', 'telegram_miniapp', 'system');
CREATE TYPE document_status   AS ENUM ('proposed', 'accepted', 'rejected');
CREATE TYPE initiative_type   AS ENUM ('OWNER_DIRECTED', 'OWNER_SPONSORED_COMMERCIAL', 'AUTONOMOUS_COMMERCIAL', 'CLIENT_DELIVERY', 'INTERNAL_CAPABILITY', 'PARTNER_FUNDED');
CREATE TYPE treasury_account_kind AS ENUM ('holding_cash', 'development_fund', 'company_subaccount', 'owner_payable', 'psp_clearing', 'external_expense');
CREATE TYPE setting_scope     AS ENUM ('global', 'company', 'user');
CREATE TYPE risk_direction    AS ENUM ('increase', 'decrease', 'change', 'none');
CREATE TYPE actor_kind        AS ENUM ('owner', 'observer', 'agent', 'system');
CREATE TYPE i18n_entry_status AS ENUM ('draft', 'approved', 'rejected');

-- ───────────────────────────── helpers ─────────────────────────────
CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'append-only table %: % is forbidden', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

-- Applies the append-only triggers (row-level UPDATE/DELETE, statement-level TRUNCATE).
CREATE FUNCTION make_append_only(tbl regclass) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION uprava.forbid_mutation()',
                 'append_only_row', tbl);
  EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION uprava.forbid_mutation()',
                 'append_only_truncate', tbl);
END $$;

-- ───────────────────────────── people & rights ─────────────────────────────
CREATE TABLE holdings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  psp_contract  text,                                  -- one T-Bank contract per holding [v0.4, 07]
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE people (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holding_id       uuid NOT NULL REFERENCES holdings(id),
  display_name     text NOT NULL,
  is_owner         boolean NOT NULL DEFAULT false,
  exec_identity_id text,                               -- ExecutionPort.identity, if the adapter provides one
  telegram_user_id bigint UNIQUE,
  locale           text,                               -- personal language (Δ10); NULL = portal default
  totp_secret_ref  text,                               -- reference to the secret store, never the value
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_owner_per_holding ON people(holding_id) WHERE is_owner;

-- Grant: person × action × object [v0.4, 05]. Owner implicitly has everything.
CREATE TABLE grants (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id    uuid NOT NULL REFERENCES people(id),
  action       text NOT NULL,                          -- e.g. 'read'
  object_type  text NOT NULL CHECK (object_type IN ('holding','company','department','initiative','document')),
  object_id    uuid,
  expires_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz
);

-- ───────────────────────────── organisation ─────────────────────────────
CREATE TABLE companies (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holding_id           uuid NOT NULL REFERENCES holdings(id),
  slug                 text NOT NULL UNIQUE,
  name                 text NOT NULL,
  role                 company_role NOT NULL,
  exec_company_id      text,                           -- link, not a copy [v0.4, 04]
  autonomy_level       autonomy_level NOT NULL DEFAULT 'L1',
  -- Δ8.6: no global default, the new-company wizard requires it.
  monthly_budget_minor bigint NOT NULL CHECK (monthly_budget_minor > 0),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER companies_touch BEFORE UPDATE ON companies FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE departments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holding_id  uuid NOT NULL REFERENCES holdings(id),
  company_id  uuid REFERENCES companies(id),
  name        text NOT NULL,
  scope       department_scope NOT NULL,
  CONSTRAINT dept_scope_company CHECK ((scope = 'company') = (company_id IS NOT NULL))
);

CREATE TABLE repositories (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES companies(id),
  name            text NOT NULL,
  hosting         repo_hosting NOT NULL,               -- Δ8.7, per repository
  ssh_url         text NOT NULL CHECK (ssh_url ~ '^(ssh://|git@)'),  -- SSH only
  default_branch  text NOT NULL DEFAULT 'main',
  protected_paths text[] NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, name)
);

CREATE TABLE agents (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id              uuid NOT NULL REFERENCES companies(id),
  exec_agent_id           text,
  role_key                text NOT NULL,               -- 'ceo','cto','sales_new','design_director',…
  display_name            text NOT NULL,
  is_temporary            boolean NOT NULL DEFAULT false,
  status                  text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','terminated')),
  created_at              timestamptz NOT NULL DEFAULT now()
);

-- Autonomy per company × action class (Δ7). Level is a ceiling; OPA decides.
CREATE TABLE autonomy_assignments (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id               uuid NOT NULL REFERENCES companies(id),
  action_class             text NOT NULL,
  level                    autonomy_level NOT NULL DEFAULT 'L1',
  consecutive_approvals    integer NOT NULL DEFAULT 0 CHECK (consecutive_approvals >= 0),
  consecutive_rejections   integer NOT NULL DEFAULT 0 CHECK (consecutive_rejections >= 0),
  promoted_by_card_id      uuid,                       -- FK added after decision_cards
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, action_class),
  -- L3 is only ever enabled by an owner card.
  CONSTRAINT l3_requires_card CHECK (level <> 'L3' OR promoted_by_card_id IS NOT NULL)
);
CREATE TRIGGER autonomy_touch BEFORE UPDATE ON autonomy_assignments FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE initiatives (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES companies(id),
  type            initiative_type NOT NULL,
  title           text NOT NULL,
  parent_id       uuid REFERENCES initiatives(id),
  budget_minor    bigint CHECK (budget_minor >= 0),
  exec_project_id text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────────── decisions ─────────────────────────────
CREATE TABLE decision_cards (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                text NOT NULL UNIQUE,            -- 'D-0414'
  card_type           text NOT NULL,                   -- 'money.spend','setting.raise','constitution.change',…
  company_id          uuid REFERENCES companies(id),
  initiative_id       uuid REFERENCES initiatives(id),
  action_class        text NOT NULL,
  amount_minor        bigint CHECK (amount_minor >= 0),
  params              jsonb NOT NULL,
  params_hash         text NOT NULL CHECK (params_hash ~ '^[0-9a-f]{64}$'),
  opaque_token_hash   text NOT NULL UNIQUE,            -- button token is opaque [v0.4, 06]
  status              card_status NOT NULL DEFAULT 'PENDING',
  requires_totp       boolean NOT NULL DEFAULT false,
  expires_at          timestamptz NOT NULL,
  first_tap_at        timestamptz,
  second_tap_deadline timestamptz,
  decided_by          uuid REFERENCES people(id),
  decided_via         decision_channel,
  decided_at          timestamptz,
  totp_verified_at    timestamptz,
  created_by_kind     actor_kind NOT NULL,
  created_by_id       text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT card_expiry_after_create CHECK (expires_at > created_at),
  CONSTRAINT card_totp CHECK (NOT requires_totp OR status NOT IN ('APPROVED','EXECUTED') OR decided_via <> 'telegram_miniapp' OR totp_verified_at IS NOT NULL)
);
CREATE INDEX decision_cards_pending ON decision_cards(status, expires_at) WHERE status IN ('PENDING','AWAITING_SECOND_TAP');

-- Parameters never change after creation [v0.4, 05].
CREATE FUNCTION decision_cards_freeze_params() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.params IS DISTINCT FROM OLD.params OR NEW.params_hash IS DISTINCT FROM OLD.params_hash
     OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor OR NEW.action_class IS DISTINCT FROM OLD.action_class
     OR NEW.company_id IS DISTINCT FROM OLD.company_id THEN
    RAISE EXCEPTION 'decision card % parameters are immutable', OLD.code USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status IN ('REJECTED','EXPIRED','CANCELLED','EXECUTED') THEN
    RAISE EXCEPTION 'decision card % is final (%)', OLD.code, OLD.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER decision_cards_freeze BEFORE UPDATE ON decision_cards FOR EACH ROW EXECUTE FUNCTION decision_cards_freeze_params();

ALTER TABLE autonomy_assignments
  ADD CONSTRAINT autonomy_card_fk FOREIGN KEY (promoted_by_card_id) REFERENCES decision_cards(id);

-- «Всегда разрешать» (Δ6.2): one action type in a bounded area, never global.
CREATE TABLE always_allow_rules (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           uuid NOT NULL REFERENCES companies(id),   -- no global star
  initiative_id        uuid REFERENCES initiatives(id),
  action_type          text NOT NULL CHECK (action_type !~ '[*%]'),
  max_amount_minor     bigint CHECK (max_amount_minor >= 0),
  created_by_card_id   uuid NOT NULL REFERENCES decision_cards(id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  expires_at           timestamptz NOT NULL,                     -- created_at + setting rule.ttl
  remind_at            timestamptz NOT NULL,                     -- expires_at - setting rule.remind
  reminder_sent_at     timestamptz,
  revoked_at           timestamptz,
  CONSTRAINT rule_expiry CHECK (expires_at > created_at),
  CONSTRAINT rule_remind CHECK (remind_at <= expires_at AND remind_at >= created_at)
);
CREATE INDEX always_allow_active ON always_allow_rules(company_id, action_type) WHERE revoked_at IS NULL;

-- Kill switches: default deny, live in settings, not in prompts [v0.4, 05].
CREATE TABLE switches (
  key         text PRIMARY KEY,
  is_blocking boolean NOT NULL DEFAULT true,
  changed_by  uuid REFERENCES people(id),
  card_id     uuid REFERENCES decision_cards(id),
  changed_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE idempotency_records (
  key           text PRIMARY KEY,
  tool          text NOT NULL,
  request_hash  text NOT NULL,
  response      jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────────── treasury ─────────────────────────────
CREATE TABLE treasury_accounts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holding_id  uuid NOT NULL REFERENCES holdings(id),
  kind        treasury_account_kind NOT NULL,
  company_id  uuid REFERENCES companies(id),
  name        text NOT NULL,
  allow_negative boolean NOT NULL DEFAULT false,
  CONSTRAINT subaccount_has_company CHECK ((kind = 'company_subaccount') = (company_id IS NOT NULL))
);
CREATE UNIQUE INDEX one_subaccount_per_company ON treasury_accounts(company_id) WHERE kind = 'company_subaccount';

CREATE TABLE transactions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  kind            text NOT NULL CHECK (kind IN ('client_payment','psp_fee','internal_act','capital_transfer','spend','refund','owner_payout_accrual','owner_payout_paid','reversal','float_allocation')),
  company_id      uuid REFERENCES companies(id),
  initiative_id   uuid REFERENCES initiatives(id),
  card_id         uuid REFERENCES decision_cards(id),
  reverses_id     uuid REFERENCES transactions(id),
  memo            text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Double entry: signed amounts, sum per transaction = 0.
CREATE TABLE ledger_entries (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id  uuid NOT NULL REFERENCES transactions(id),
  account_id      uuid NOT NULL REFERENCES treasury_accounts(id),
  amount_minor    bigint NOT NULL CHECK (amount_minor <> 0),
  currency        char(3) NOT NULL DEFAULT 'RUB' CHECK (currency = 'RUB'),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ledger_by_account ON ledger_entries(account_id);

CREATE FUNCTION ledger_check_transaction() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s bigint; neg record;
BEGIN
  SELECT coalesce(sum(amount_minor),0) INTO s FROM uprava.ledger_entries WHERE transaction_id = NEW.transaction_id;
  IF s <> 0 THEN
    RAISE EXCEPTION 'transaction % is unbalanced (sum=%)', NEW.transaction_id, s USING ERRCODE = 'check_violation';
  END IF;
  -- Subaccount never goes negative [v0.4, 07].
  SELECT a.id, sum(e.amount_minor) AS bal INTO neg
    FROM uprava.treasury_accounts a JOIN uprava.ledger_entries e ON e.account_id = a.id
   WHERE a.id IN (SELECT account_id FROM uprava.ledger_entries WHERE transaction_id = NEW.transaction_id)
     AND NOT a.allow_negative
   GROUP BY a.id HAVING sum(e.amount_minor) < 0 LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'account % would go negative (%)', neg.id, neg.bal USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_balanced AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_check_transaction();

CREATE TABLE payment_invoices (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          uuid NOT NULL REFERENCES companies(id),
  initiative_id       uuid NOT NULL REFERENCES initiatives(id),
  order_id            text NOT NULL UNIQUE,            -- T-Bank OrderId
  provider_payment_id text UNIQUE,
  amount_minor        bigint NOT NULL CHECK (amount_minor > 0),
  idempotency_key     text NOT NULL UNIQUE,
  status              text NOT NULL DEFAULT 'NEW',
  is_sandbox          boolean NOT NULL DEFAULT true,   -- sandbox/mock until owner accepts live money
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- Raw webhooks: append-only; replay creates no second effect (dedupe_key unique).
CREATE TABLE payment_webhooks (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider            text NOT NULL DEFAULT 'tbank',
  dedupe_key          text NOT NULL UNIQUE,            -- PaymentId:Status
  provider_payment_id text NOT NULL,
  status              text NOT NULL,
  amount_minor        bigint NOT NULL,
  signature_valid     boolean NOT NULL,
  payload             jsonb NOT NULL,                  -- secrets stripped before insert
  transaction_id      uuid REFERENCES transactions(id),
  received_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE currency_rates (
  rate_date   date NOT NULL,
  currency    char(3) NOT NULL,
  nominal     integer NOT NULL CHECK (nominal > 0),
  rate        numeric(18,4) NOT NULL CHECK (rate > 0),  -- RUB per `nominal` units
  source      text NOT NULL DEFAULT 'cbr',
  fetched_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rate_date, currency)
);

-- Cost without an initiative is not stored [v0.4, 04]; FX per Δ9.1.
CREATE TABLE cost_attributions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  initiative_id        uuid NOT NULL REFERENCES initiatives(id),
  company_id           uuid NOT NULL REFERENCES companies(id),
  category             text NOT NULL CHECK (category IN ('model','runner','preview','tool','psp_fee','subscription_estimate')),
  exec_cost_event_id   text UNIQUE,
  source_amount_minor  bigint NOT NULL CHECK (source_amount_minor >= 0),
  source_currency      char(3) NOT NULL,
  fx_rate              numeric(18,4),
  fx_rate_date         date,
  fx_coefficient       numeric(12,6),
  rub_minor            bigint NOT NULL CHECK (rub_minor >= 0),
  is_estimate          boolean NOT NULL DEFAULT true,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fx_when_foreign CHECK (source_currency = 'RUB' OR (fx_rate IS NOT NULL AND fx_rate_date IS NOT NULL AND fx_coefficient IS NOT NULL))
);

-- Share table: numbers are written by the owner; empty = no payout [v0.4, 03].
CREATE TABLE share_tables (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holding_id  uuid NOT NULL REFERENCES holdings(id),
  version     integer NOT NULL,
  card_id     uuid NOT NULL REFERENCES decision_cards(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (holding_id, version)
);
CREATE TABLE share_rows (
  share_table_id uuid NOT NULL REFERENCES share_tables(id),
  share_key      text NOT NULL,                        -- 'owner','development_fund','marketing',…
  share_bps      integer NOT NULL CHECK (share_bps BETWEEN 0 AND 10000),
  PRIMARY KEY (share_table_id, share_key)
);

-- treasury.owner_payout (Δ9.2): accrual + card; manual "paid" mark.
CREATE TABLE owner_payouts (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_transaction_id  uuid NOT NULL UNIQUE REFERENCES transactions(id),  -- one share per credit
  accrual_transaction_id uuid NOT NULL REFERENCES transactions(id),
  amount_minor           bigint NOT NULL CHECK (amount_minor > 0),
  card_id                uuid NOT NULL REFERENCES decision_cards(id),
  paid_transaction_id    uuid REFERENCES transactions(id),
  marked_paid_at         timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────────── settings (Δ8) ─────────────────────────────
CREATE TABLE system_settings (
  key             text PRIMARY KEY CHECK (key ~ '^[a-z0-9_]+(\.[a-z0-9_]+)+$'),
  section         text NOT NULL,
  value_type      text NOT NULL CHECK (value_type IN ('int','money_minor','bps','duration_s','decimal','bool','enum','time_list','time_range','string','locale','locale_list','timezone')),
  scope           setting_scope NOT NULL,
  risky           boolean NOT NULL DEFAULT false,
  risk_direction  risk_direction NOT NULL DEFAULT 'none',
  default_value   jsonb,                               -- NULL = no default (e.g. budget.month)
  value           jsonb,                               -- NULL = use default
  min_value       jsonb,
  max_value       jsonb,
  enum_values     jsonb,
  version         integer NOT NULL DEFAULT 1,
  updated_by      uuid REFERENCES people(id),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT risky_has_direction CHECK (NOT risky OR risk_direction <> 'none')
);

CREATE TABLE company_setting_overrides (
  company_id  uuid NOT NULL REFERENCES companies(id),
  key         text NOT NULL REFERENCES system_settings(key),
  value       jsonb NOT NULL,
  updated_by  uuid REFERENCES people(id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, key)
);

-- Personal settings (quiet hours, language) — scope 'user'.
CREATE TABLE user_setting_values (
  person_id   uuid NOT NULL REFERENCES people(id),
  key         text NOT NULL REFERENCES system_settings(key),
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (person_id, key)
);

CREATE FUNCTION override_scope_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sc uprava.setting_scope;
BEGIN
  SELECT scope INTO sc FROM uprava.system_settings WHERE key = NEW.key;
  IF TG_TABLE_NAME = 'company_setting_overrides' AND sc <> 'company' THEN
    RAISE EXCEPTION 'setting % cannot be overridden per company (scope %)', NEW.key, sc USING ERRCODE = 'check_violation';
  ELSIF TG_TABLE_NAME = 'user_setting_values' AND sc <> 'user' THEN
    RAISE EXCEPTION 'setting % is not a personal setting (scope %)', NEW.key, sc USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER company_override_scope BEFORE INSERT OR UPDATE ON company_setting_overrides FOR EACH ROW EXECUTE FUNCTION override_scope_check();
CREATE TRIGGER user_value_scope BEFORE INSERT OR UPDATE ON user_setting_values FOR EACH ROW EXECUTE FUNCTION override_scope_check();

CREATE TABLE setting_change_history (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key           text NOT NULL REFERENCES system_settings(key),
  scope         setting_scope NOT NULL,
  company_id    uuid REFERENCES companies(id),
  person_id     uuid REFERENCES people(id),
  old_value     jsonb,
  new_value     jsonb,
  raises_risk   boolean NOT NULL,
  card_id       uuid REFERENCES decision_cards(id),
  rollback_of   bigint REFERENCES setting_change_history(id),
  actor_id      uuid NOT NULL REFERENCES people(id),
  via           decision_channel NOT NULL,
  changed_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT risk_raise_needs_card CHECK (NOT raises_risk OR card_id IS NOT NULL)
);

-- ───────────────────────────── i18n (Δ10) ─────────────────────────────
CREATE TABLE i18n_dictionaries (
  locale       text PRIMARY KEY CHECK (locale ~ '^[a-z]{2,3}(-[A-Z]{2})?$'),
  name         text NOT NULL,
  is_enabled   boolean NOT NULL DEFAULT false,
  is_default   boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT default_is_enabled CHECK (NOT is_default OR is_enabled)
);
CREATE UNIQUE INDEX one_default_locale ON i18n_dictionaries((true)) WHERE is_default;

CREATE TABLE i18n_entries (
  locale       text NOT NULL REFERENCES i18n_dictionaries(locale),
  key          text NOT NULL CHECK (key ~ '^[a-z0-9_]+(\.[a-z0-9_]+)+$'),
  message      text NOT NULL,                          -- ICU MessageFormat
  status       i18n_entry_status NOT NULL DEFAULT 'draft',
  drafted_by   text NOT NULL,                          -- agent or person id
  approved_by  uuid REFERENCES people(id),
  version      integer NOT NULL DEFAULT 1,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (locale, key),
  CONSTRAINT approved_has_approver CHECK (status <> 'approved' OR approved_by IS NOT NULL)
);

CREATE TABLE i18n_audit (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  locale       text NOT NULL,
  key          text NOT NULL,
  old_message  text,
  new_message  text,
  old_status   i18n_entry_status,
  new_status   i18n_entry_status NOT NULL,
  actor        text NOT NULL,
  via          text NOT NULL DEFAULT 'web' CHECK (via IN ('web','telegram_miniapp','import_xliff','import_csv','agent')),
  changed_at   timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION i18n_entries_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO uprava.i18n_audit(locale, key, old_message, new_message, old_status, new_status, actor)
  VALUES (NEW.locale, NEW.key,
          CASE WHEN TG_OP = 'UPDATE' THEN OLD.message END, NEW.message,
          CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status,
          coalesce(NEW.approved_by::text, NEW.drafted_by));
  RETURN NEW;
END $$;
CREATE TRIGGER i18n_entries_audit AFTER INSERT OR UPDATE ON i18n_entries FOR EACH ROW EXECUTE FUNCTION i18n_entries_audit();

-- ───────────────────────────── documents & constitution ─────────────────────────────
CREATE TABLE role_documents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_key    text NOT NULL UNIQUE,
  title       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Immutable version of a role kit [v0.4, 04/05]. Only status/decision columns may change.
CREATE TABLE role_document_versions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id       uuid NOT NULL REFERENCES role_documents(id),
  version           integer NOT NULL,
  content           text NOT NULL,
  content_hash      text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  target_companies  uuid[] NOT NULL CHECK (cardinality(target_companies) > 0),
  target_roles      text[] NOT NULL CHECK (cardinality(target_roles) > 0),
  author_kind       actor_kind NOT NULL,
  author_id         text NOT NULL,
  status            document_status NOT NULL DEFAULT 'proposed',
  reviewer_id       text,
  opa_decision_id   text,
  decided_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, version),
  CONSTRAINT author_not_final_approver CHECK (reviewer_id IS NULL OR reviewer_id <> author_id),
  CONSTRAINT accepted_has_review CHECK (status <> 'accepted' OR (reviewer_id IS NOT NULL AND opa_decision_id IS NOT NULL))
);

CREATE FUNCTION versions_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.content IS DISTINCT FROM OLD.content OR NEW.content_hash IS DISTINCT FROM OLD.content_hash THEN
    RAISE EXCEPTION '% row content is immutable', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status <> 'proposed' THEN
    RAISE EXCEPTION '% row already decided (%)', TG_TABLE_NAME, OLD.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER role_document_versions_freeze BEFORE UPDATE ON role_document_versions FOR EACH ROW EXECUTE FUNCTION versions_freeze();
CREATE TRIGGER role_document_versions_nodelete BEFORE DELETE ON role_document_versions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE constitution_versions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holding_id         uuid NOT NULL REFERENCES holdings(id),
  version            integer NOT NULL,
  content            text NOT NULL,
  content_hash       text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  status             document_status NOT NULL DEFAULT 'proposed',
  approved_by_card_id uuid REFERENCES decision_cards(id),
  decided_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (holding_id, version),
  -- Only an owner card accepts a constitution version.
  CONSTRAINT constitution_card CHECK (status <> 'accepted' OR approved_by_card_id IS NOT NULL)
);
CREATE TRIGGER constitution_versions_freeze BEFORE UPDATE ON constitution_versions FOR EACH ROW EXECUTE FUNCTION versions_freeze();
CREATE TRIGGER constitution_versions_nodelete BEFORE DELETE ON constitution_versions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ───────────────────────────── audit (append-only, hash chain) ─────────────────────────────
CREATE TABLE audit_log (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_kind      actor_kind NOT NULL,
  actor_id        text NOT NULL,
  action          text NOT NULL,                       -- 'card.approve','setting.change','payment.confirm',…
  object_type     text NOT NULL,
  object_id       text,
  company_id      uuid,
  decision        text CHECK (decision IN ('allow','deny','card','executed','failed')),
  opa_decision_id text,
  channel         decision_channel,
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb,  -- never secrets [v0.4, 05]
  prev_hash       text NOT NULL,
  hash            text NOT NULL UNIQUE
);
CREATE INDEX audit_by_object ON audit_log(object_type, object_id);
CREATE INDEX audit_by_company ON audit_log(company_id, occurred_at);

CREATE FUNCTION audit_chain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('uprava.audit_log'));
  SELECT hash INTO last FROM uprava.audit_log ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := coalesce(last, repeat('0', 64));
  NEW.hash := encode(sha256(convert_to(
      NEW.prev_hash || '|' || NEW.occurred_at::text || '|' || NEW.actor_kind::text || '|' || NEW.actor_id || '|' ||
      NEW.action || '|' || NEW.object_type || '|' || coalesce(NEW.object_id,'') || '|' ||
      coalesce(NEW.company_id::text,'') || '|' || coalesce(NEW.decision,'') || '|' || NEW.payload::text, 'UTF8')), 'hex');
  RETURN NEW;
END $$;
CREATE TRIGGER audit_chain BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_chain();

-- Append-only tables.
SELECT make_append_only('uprava.audit_log');
SELECT make_append_only('uprava.ledger_entries');
SELECT make_append_only('uprava.payment_webhooks');
SELECT make_append_only('uprava.setting_change_history');
SELECT make_append_only('uprava.i18n_audit');

-- ───────────────────────────── grants ─────────────────────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app') THEN
    GRANT USAGE ON SCHEMA uprava TO uprava_app;
    GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA uprava TO uprava_app;
    REVOKE DELETE, TRUNCATE ON ALL TABLES IN SCHEMA uprava FROM uprava_app;
    REVOKE UPDATE ON uprava.audit_log, uprava.ledger_entries, uprava.payment_webhooks,
                     uprava.setting_change_history, uprava.i18n_audit,
                     uprava.constitution_versions, uprava.role_document_versions FROM uprava_app;
    -- decisions on versions go through SECURITY DEFINER functions in a later migration;
    -- until then uprava_app may only update the decision columns:
    GRANT UPDATE (status, reviewer_id, opa_decision_id, decided_at) ON uprava.role_document_versions TO uprava_app;
    GRANT UPDATE (status, approved_by_card_id, decided_at) ON uprava.constitution_versions TO uprava_app;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA uprava TO uprava_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN
    GRANT USAGE ON SCHEMA uprava TO uprava_readonly;
    GRANT SELECT ON ALL TABLES IN SCHEMA uprava TO uprava_readonly;
  END IF;
END $$;
