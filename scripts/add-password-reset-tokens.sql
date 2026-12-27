-- Password reset tokens (fallback if the app DB user cannot CREATE TABLE).
-- Run: .\scripts\run-sql.ps1 scripts\add-password-reset-tokens.sql  then restart.
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id SERIAL PRIMARY KEY,
  account_type VARCHAR(20) NOT NULL CHECK (account_type IN ('staff', 'customer')),
  account_id INTEGER NOT NULL,
  email VARCHAR(255) NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_account
  ON password_reset_tokens (account_type, account_id);
