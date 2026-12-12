-- One database per environment. Store references, never complete Stripe payloads.
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  payment_intent TEXT NOT NULL UNIQUE,
  buyer_email TEXT NOT NULL,
  operator_email TEXT,
  status TEXT NOT NULL CHECK(status IN ('paid','hold','disputed','refunded')),
  license_id TEXT NOT NULL UNIQUE,
  operator_id TEXT NOT NULL UNIQUE,
  code TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS operator_lookup ON orders(operator_email,status);
CREATE INDEX IF NOT EXISTS buyer_lookup ON orders(buyer_email,status);
CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  kind TEXT NOT NULL CHECK(kind IN ('assign','confirm','recover')),
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  used_by TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS token_order ON tokens(order_id);
CREATE TABLE IF NOT EXISTS outbox (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  kind TEXT NOT NULL CHECK(kind IN ('assign','confirm','recover','activated')),
  token_id TEXT REFERENCES tokens(id),
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at INTEGER NOT NULL,
  first_attempt_at INTEGER,
  provider_id TEXT,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS pending_mail ON outbox(status,available_at);
CREATE INDEX IF NOT EXISTS mail_order ON outbox(order_id);
CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  ref TEXT NOT NULL,
  last_error TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  available_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS pending_webhooks ON webhook_events(status,available_at);
CREATE INDEX IF NOT EXISTS webhook_ref ON webhook_events(ref,status);
CREATE TABLE IF NOT EXISTS limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
