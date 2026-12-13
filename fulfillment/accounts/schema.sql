-- Additive migration on the same D1 database as the paid operator records.
-- A verified email can claim a new account once. Only bound subjects can return.
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS account_identities (
  subject TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK(method IN ('google','password','apple')),
  created_at INTEGER NOT NULL,
  UNIQUE(account_id, method)
) STRICT;
CREATE TABLE IF NOT EXISTS account_sessions (
  digest TEXT PRIMARY KEY,
  subject TEXT NOT NULL REFERENCES account_identities(subject) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS account_session_expiry ON account_sessions(expires_at);
CREATE TABLE IF NOT EXISTS account_logins (
  state_digest TEXT PRIMARY KEY,
  browser_digest TEXT NOT NULL,
  verifier TEXT NOT NULL,
  nonce TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('login','confirm','link')),
  session_digest TEXT REFERENCES account_sessions(digest) ON DELETE CASCADE,
  view TEXT NOT NULL CHECK(view IN ('home','work')),
  started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  -- The sign-in method being linked (link-target.sql adds it to older databases).
  target TEXT CHECK(target IN ('google','password','apple'))
) STRICT;
CREATE INDEX IF NOT EXISTS account_login_expiry ON account_logins(expires_at);
CREATE INDEX IF NOT EXISTS account_login_session ON account_logins(session_digest);
