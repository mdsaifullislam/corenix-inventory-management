-- Party (partner house) credit allowed days for the party ledger's
-- Credit Limit Summary.
-- Run:  .\scripts\run-sql.ps1 scripts\add-party-credit-days.sql
--
-- The app tries to add this column itself (ensurePartyCreditDaysColumn
-- in src/lib/partner-ledger.ts) but ALTER TABLE needs ownership of
-- partner_houses; run this as postgres if the app user cannot, so the
-- grants below are in place. Safe to re-run; existing houses stay at
-- 0 days (no credit allowance set) until edited/created with a value.

BEGIN;

ALTER TABLE public.partner_houses
  ADD COLUMN IF NOT EXISTS credit_days INTEGER NOT NULL DEFAULT 0;

GRANT USAGE ON SCHEMA public TO PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.partner_houses TO PUBLIC;

COMMIT;

SELECT column_name, data_type, column_default, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'partner_houses'
  AND column_name = 'credit_days';
