-- Bank integration (T-Bank Business T-API) and statement-file imports (decision 2026-12-14).
-- Raw bank operations from both sources (API and imported files) dedupe on one fingerprint; outgoing payments are
-- requests that need an approval before the adapter is called; no secrets live here (token / certificate are secret_refs in settings).
SET search_path TO uprava, public;

CREATE SEQUENCE bank_document_seq MINVALUE 1 MAXVALUE 999999 START 1 CYCLE;   -- payment order number, T-API ^\d{1,6}$
CREATE SEQUENCE bank_invoice_seq MINVALUE 1 MAXVALUE 999999999999999 START 1;   -- invoice number, T-API ^\d{1,15}$

CREATE TABLE bank_imports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_sha256   text NOT NULL UNIQUE CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  format        text NOT NULL CHECK (format IN ('1c','csv')),
  filename      text,
  encoding      text NOT NULL,
  accounts      jsonb NOT NULL DEFAULT '[]'::jsonb,
  ops_total     integer NOT NULL CHECK (ops_total >= 0),
  ops_new       integer NOT NULL CHECK (ops_new >= 0),
  ops_skipped   integer NOT NULL DEFAULT 0,
  imported_by   uuid REFERENCES people(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bank_payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies(id),
  initiative_id    uuid REFERENCES initiatives(id),
  idempotency_key  text NOT NULL UNIQUE,
  request_hash     text NOT NULL,                        -- sha256 of the canonical payment body; a card approves exactly this hash
  document_number  integer NOT NULL DEFAULT nextval('bank_document_seq'),
  from_account     text NOT NULL CHECK (from_account ~ '^\d{20,22}$'),
  recipient        jsonb NOT NULL,
  purpose          text NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 210),
  amount_minor     bigint NOT NULL CHECK (amount_minor > 0),
  status           text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','awaiting_card','approved','sending','sent','executed','failed','unknown','cancelled','rejected')),
  approval_kind    text CHECK (approval_kind IN ('card','opa_allow')),
  card_id          uuid REFERENCES decision_cards(id),
  opa_decision_id  text,
  adapter          text,
  mode             text CHECK (mode IN ('draft','pay')),
  bank_ref         text,
  error_code       text,
  transaction_id   uuid REFERENCES transactions(id),
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bank_payment_card_approval CHECK (approval_kind IS DISTINCT FROM 'card' OR card_id IS NOT NULL)
);
CREATE TRIGGER bank_payments_touch BEFORE UPDATE ON bank_payments FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE INDEX bank_payments_status_idx ON bank_payments(status);

CREATE TABLE bank_invoices (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES companies(id),
  initiative_id    uuid REFERENCES initiatives(id),
  idempotency_key  text NOT NULL UNIQUE,
  invoice_number   text NOT NULL UNIQUE CHECK (invoice_number ~ '^\d{1,15}$'),
  amount_minor     bigint NOT NULL CHECK (amount_minor > 0),
  payer            jsonb NOT NULL DEFAULT '{}'::jsonb,
  bank_invoice_id  text,
  pdf_url          text,
  payment_url      text,
  status           text NOT NULL DEFAULT 'submitted' CHECK (status IN ('draft','submitted','executed')),
  transaction_id   uuid REFERENCES transactions(id),
  adapter          text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bank_operations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint       text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  occurrence        integer NOT NULL DEFAULT 0,          -- identical operations inside one statement are told apart by index
  source            text NOT NULL CHECK (source IN ('api','import')),
  source_format     text NOT NULL,
  operation_id      text,
  account_number    text NOT NULL,
  operation_date    date NOT NULL,
  direction         text NOT NULL CHECK (direction IN ('credit','debit')),
  amount_minor      bigint NOT NULL CHECK (amount_minor > 0),
  currency          text NOT NULL DEFAULT '643',
  document_number   text,
  purpose           text,
  counterparty      jsonb NOT NULL DEFAULT '{}'::jsonb,
  import_id         uuid REFERENCES bank_imports(id),
  match_status      text NOT NULL DEFAULT 'unmatched' CHECK (match_status IN ('unmatched','matched','ignored','foreign_currency')),
  bank_payment_id   uuid REFERENCES bank_payments(id),
  bank_invoice_id   uuid REFERENCES bank_invoices(id),
  transaction_id    uuid REFERENCES transactions(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (fingerprint, occurrence)
);
CREATE INDEX bank_operations_account_date ON bank_operations(account_number, operation_date);
CREATE INDEX bank_operations_status ON bank_operations(match_status);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app') THEN
    GRANT SELECT, INSERT, UPDATE ON uprava.bank_imports, uprava.bank_payments, uprava.bank_invoices, uprava.bank_operations TO uprava_app;
    GRANT USAGE ON SEQUENCE uprava.bank_document_seq, uprava.bank_invoice_seq TO uprava_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN
    GRANT SELECT ON uprava.bank_imports, uprava.bank_payments, uprava.bank_invoices, uprava.bank_operations TO uprava_readonly;
  END IF;
END $$;

-- New settings for databases that applied 002 before the bank section existed (GENERATED, see 002 for the full registry).
INSERT INTO system_settings (key, section, value_type, scope, risky, risk_direction, default_value, min_value, max_value, enum_values) VALUES
  ('bank.adapter', 'bank', 'enum', 'global', true, 'change', '"mock"'::jsonb, NULL, NULL, '["mock","tbank_business"]'::jsonb),
  ('bank.environment', 'bank', 'enum', 'global', true, 'change', '"sandbox"'::jsonb, NULL, NULL, '["sandbox","production"]'::jsonb),
  ('bank.payment_mode', 'bank', 'enum', 'global', true, 'change', '"draft"'::jsonb, NULL, NULL, '["draft","pay"]'::jsonb),
  ('bank.tbank.base_url', 'bank', 'string', 'global', true, 'change', '"https://business.tbank.ru/openapi"'::jsonb, NULL, NULL, NULL),
  ('bank.tbank.secured_url', 'bank', 'string', 'global', true, 'change', '"https://secured-openapi.tbank.ru"'::jsonb, NULL, NULL, NULL),
  ('bank.tbank.sandbox_url', 'bank', 'string', 'global', true, 'change', '"https://business.tbank.ru/openapi/sandbox"'::jsonb, NULL, NULL, NULL),
  ('bank.tbank.sandbox_secured_url', 'bank', 'string', 'global', true, 'change', '"https://business.tbank.ru/openapi/sandbox/secured"'::jsonb, NULL, NULL, NULL),
  ('bank.tbank.token_ref', 'bank', 'string', 'global', true, 'change', '"vault://tbank/business-token"'::jsonb, NULL, NULL, NULL),
  ('bank.tbank.mtls_cert_ref', 'bank', 'string', 'global', true, 'change', NULL, NULL, NULL, NULL),
  ('bank.tbank.mtls_key_ref', 'bank', 'string', 'global', true, 'change', NULL, NULL, NULL, NULL),
  ('bank.tbank.ca_ref', 'bank', 'string', 'global', true, 'change', NULL, NULL, NULL, NULL),
  ('bank.http.timeout', 'bank', 'duration_s', 'global', false, 'none', '20'::jsonb, '1'::jsonb, '120'::jsonb, NULL),
  ('bank.statement.page_limit', 'bank', 'int', 'global', false, 'none', '1000'::jsonb, '1'::jsonb, '5000'::jsonb, NULL),
  ('bank.payment.autolimit', 'bank', 'money_minor', 'company', true, 'increase', '0'::jsonb, '0'::jsonb, NULL, NULL),
  ('bank.import.max_bytes', 'bank', 'int', 'global', false, 'none', '10485760'::jsonb, '1024'::jsonb, '52428800'::jsonb, NULL)
ON CONFLICT (key) DO UPDATE SET section = EXCLUDED.section, value_type = EXCLUDED.value_type, scope = EXCLUDED.scope,
  risky = EXCLUDED.risky, risk_direction = EXCLUDED.risk_direction, default_value = EXCLUDED.default_value,
  min_value = EXCLUDED.min_value, max_value = EXCLUDED.max_value, enum_values = EXCLUDED.enum_values;
