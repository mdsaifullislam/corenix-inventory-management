-- Fix: "permission denied for table partner_invoices"
-- Run:  .\scripts\run-sql.ps1 scripts\fix-partner-invoices-permissions.sql
--
-- Why: the demo-purchases script runs as the postgres superuser, so the
-- partner_invoices table it created is owned by postgres. The app connects
-- as a different user (DATABASE_URL in .env.local) with no grant on it, so
-- every read/write fails (SELECT errors are swallowed -> Purchases page
-- looked empty; Record Purchase showed the error).
--
-- This grants the app read/write access on partner_invoices and the related
-- partner tables (only those that exist), plus their id sequences.
-- Local database only; safe to re-run.

DO $$
DECLARE
  t TEXT;
  seq TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'partner_invoices',
    'other_house_purchases',
    'other_house_sales',
    'partner_house_payments',
    'partner_houses'
  ]
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format(
        'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO PUBLIC', t
      );
      seq := pg_get_serial_sequence('public.' || t, 'id');
      IF seq IS NOT NULL THEN
        EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO PUBLIC', seq);
      END IF;
      RAISE NOTICE 'Granted app access on %', t;
    ELSE
      RAISE NOTICE 'Skipped % (table does not exist)', t;
    END IF;
  END LOOP;
END $$;

-- Verify: should list the grants now in place.
SELECT table_name, grantee, privilege_type
FROM information_schema.table_privileges
WHERE table_schema = 'public'
  AND table_name IN (
    'partner_invoices', 'other_house_purchases', 'other_house_sales',
    'partner_house_payments', 'partner_houses'
  )
  AND grantee = 'PUBLIC'
ORDER BY table_name, privilege_type;

-- Ledger input-time sequence: payment_date holds the activity/display date
-- chosen in Record Payment; created_at stays the actual input timestamp
-- and alone drives ledger order (latest input last).
ALTER TABLE IF EXISTS public.partner_house_payments
  ADD COLUMN IF NOT EXISTS payment_date DATE;
