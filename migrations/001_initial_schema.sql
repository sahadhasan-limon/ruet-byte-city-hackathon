-- Night Watch initial PostgreSQL schema
-- All session state is isolated by session_id with cascading cleanup.

CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  night_start TIMESTAMPTZ NOT NULL,
  night_end TIMESTAMPTZ NOT NULL,
  hold_capacity_per_hour INTEGER NOT NULL,
  gap_timeout_ms INTEGER NOT NULL,
  next_seq INTEGER NOT NULL DEFAULT 2,
  gap_waiting_seq INTEGER NULL,
  gap_deadline_at TIMESTAMPTZ NULL,
  active_ruleset_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS session_accounts (
  session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  balance BIGINT NOT NULL,
  is_frozen BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (session_id, account_id)
);

CREATE TABLE IF NOT EXISTS session_events (
  session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,
  ts TIMESTAMPTZ NOT NULL,
  customer_id TEXT NULL,
  account_id TEXT NULL,
  card_id TEXT NULL,
  device_id TEXT NULL,
  counterparty_account_id TEXT NULL,
  amount BIGINT NULL,
  event_json JSONB NOT NULL,
  PRIMARY KEY (session_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_session_events_customer_ts
  ON session_events (session_id, customer_id, ts);

CREATE INDEX IF NOT EXISTS idx_session_events_account_ts
  ON session_events (session_id, account_id, ts);

CREATE INDEX IF NOT EXISTS idx_session_events_card_ts
  ON session_events (session_id, card_id, ts);

CREATE INDEX IF NOT EXISTS idx_session_events_device_ts
  ON session_events (session_id, device_id, ts);

CREATE INDEX IF NOT EXISTS idx_session_events_counterparty_ts
  ON session_events (session_id, counterparty_account_id, ts);

CREATE TABLE IF NOT EXISTS event_responses (
  session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  outcome_state TEXT NOT NULL CHECK (outcome_state IN ('DECIDED', 'FAILED_422', 'SKIPPED')),
  payload_hash TEXT NULL,
  http_status INTEGER NOT NULL,
  response_json JSONB NOT NULL,
  PRIMARY KEY (session_id, seq)
);

CREATE TABLE IF NOT EXISTS pending_events (
  session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  payload_hash TEXT NOT NULL,
  event_json JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (session_id, seq)
);

CREATE TABLE IF NOT EXISTS holds (
  session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  account_id TEXT NOT NULL,
  counterparty_account_id TEXT NULL,
  rail TEXT NULL,
  amount BIGINT NOT NULL,
  dhaka_hour_bucket TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'FRAUD', 'LEGIT')),
  PRIMARY KEY (session_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_holds_session_hour
  ON holds (session_id, dhaka_hour_bucket);

CREATE TABLE IF NOT EXISTS confirmed_fraud_payees (
  session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  counterparty_account_id TEXT NOT NULL,
  PRIMARY KEY (session_id, counterparty_account_id)
);
