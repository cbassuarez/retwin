-- Additive migration, after schema.sql and designs.sql (docs/pricing.md, Accounts).
-- Pro plans other than a US$99 license: App Store and Stripe subscriptions and team
-- seats. A US$99 license stays in `orders`, its only record, so a refund there
-- ends Pro without a second copy to update.
CREATE TABLE IF NOT EXISTS account_plans (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK(source IN ('apple','stripe','team')),
  -- Apple originalTransactionId, Stripe subscription ID or team seat ID.
  external_id TEXT NOT NULL,
  seats INTEGER NOT NULL DEFAULT 1 CHECK(seats BETWEEN 1 AND 1000),
  status TEXT NOT NULL CHECK(status IN ('active','grace','past_due','ended','revoked')),
  -- Unix seconds. NULL: no end date.
  period_end INTEGER,
  will_renew INTEGER CHECK(will_renew IN (0,1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(source, external_id)
) STRICT;
CREATE INDEX IF NOT EXISTS account_plans_account ON account_plans(account_id);

-- Sign-in records at Auth0 that a deleted account leaves behind. The Worker deletes
-- them through the Auth0 Management API at once if it can, else in the hourly job.
CREATE TABLE IF NOT EXISTS provider_deletions (
  subject TEXT PRIMARY KEY,
  requested_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
) STRICT;
