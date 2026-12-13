-- Additive migration for databases created before account_logins had a target.
-- Applied to retwin-licenses-live on December 12, 2026. New databases get it from schema.sql.
ALTER TABLE account_logins ADD COLUMN target TEXT CHECK(target IN ('google','password','apple'));
