-- Telegram bot channel for decision cards (Δ5, Δ6.1): the bot notifies the owner about every open card and takes
-- approve / reject / return through inline buttons. Approval in the bot is two-tap (confirm.two_tap.window) and is refused for
-- cards that need TOTP (those go to the Mini App or the web cabinet). The bot token and the webhook secret live only in the
-- environment / secret store, never here.
SET search_path TO uprava, public;

-- Outbox: one owner message per card. state: pending (claimed) → sent → closed (outcome written, buttons removed) | failed (retry).
CREATE TABLE telegram_card_messages (
  card_id      uuid PRIMARY KEY REFERENCES decision_cards(id),
  chat_id      bigint NOT NULL,
  message_id   bigint,
  state        text NOT NULL CHECK (state IN ('pending','sent','failed','closed')),
  attempts     integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  shown_status text,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX telegram_card_messages_state ON telegram_card_messages(state, updated_at);

-- Processed webhook updates: Telegram retries a delivery until it gets 2xx, update_id dedupes those retries.
CREATE TABLE telegram_updates (
  update_id   bigint PRIMARY KEY,
  kind        text NOT NULL,
  outcome     text,
  received_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_app') THEN
    GRANT SELECT, INSERT, UPDATE ON uprava.telegram_card_messages, uprava.telegram_updates TO uprava_app;
    GRANT DELETE ON uprava.telegram_updates TO uprava_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uprava_readonly') THEN
    GRANT SELECT ON uprava.telegram_card_messages, uprava.telegram_updates TO uprava_readonly;
  END IF;
END $$;

-- New setting for databases that applied 002 before it existed (GENERATED, see 002 for the full registry).
INSERT INTO system_settings (key, section, value_type, scope, risky, risk_direction, default_value, min_value, max_value, enum_values) VALUES
  ('telegram.notify.cards', 'notify', 'bool', 'global', false, 'none', 'true'::jsonb, NULL, NULL, NULL)
ON CONFLICT (key) DO UPDATE SET section = EXCLUDED.section, value_type = EXCLUDED.value_type, scope = EXCLUDED.scope,
  risky = EXCLUDED.risky, risk_direction = EXCLUDED.risk_direction, default_value = EXCLUDED.default_value,
  min_value = EXCLUDED.min_value, max_value = EXCLUDED.max_value, enum_values = EXCLUDED.enum_values;
