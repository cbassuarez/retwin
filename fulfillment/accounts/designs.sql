-- Immutable, portable tape plans only. Apply after the accounts migration.
CREATE TABLE IF NOT EXISTS account_designs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  updated_at INTEGER NOT NULL,
  lines INTEGER NOT NULL CHECK (lines > 0),
  layout TEXT NOT NULL CHECK (length(CAST(layout AS BLOB)) <= 524288)
) STRICT;
CREATE INDEX IF NOT EXISTS account_designs_owner ON account_designs(owner_id, updated_at DESC);
