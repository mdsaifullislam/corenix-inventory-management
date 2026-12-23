-- RMA initial status = 'requested' (Requested for Warranty).
-- Run:  .\scripts\run-sql.ps1 scripts\add-rma-requested-status.sql
--
-- Why: customer warranty requests now start as 'requested' and staff
-- approve (-> received) or reject (-> rejected) from Admin -> RMA.
-- The Dec-3 database's rma_cases_status_check only allows the original
-- 11 statuses, so inserts/updates with requested/rejected fail until
-- this runs. The app tries this itself (ensureRmaStatusConstraint) but
-- ALTER TABLE needs table ownership; run this as postgres if the app
-- user cannot. Safe to re-run.

BEGIN;

ALTER TABLE public.rma_cases DROP CONSTRAINT IF EXISTS rma_cases_status_check;
ALTER TABLE public.rma_cases ADD CONSTRAINT rma_cases_status_check
  CHECK (status = ANY (ARRAY[
    'requested', 'received', 'inspection', 'diagnosis', 'repair',
    'vendor', 'waiting_vendor', 'replacement', 'refund',
    'ready_for_customer', 'delivered', 'rejected', 'closed'
  ]::text[]));

-- New cases default to a warranty request; received_at is stamped only
-- when staff approve/receive the product (no DEFAULT now()).
ALTER TABLE public.rma_cases ALTER COLUMN status SET DEFAULT 'requested';
ALTER TABLE public.rma_cases ALTER COLUMN received_at DROP DEFAULT;

-- Make sure the app user can read/write the RMA tables + sequences
-- (same pattern as fix-partner-invoices-permissions.sql).
DO $$
DECLARE
  t TEXT;
  seq TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['rma_cases', 'rma_status_history']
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
    END IF;
  END LOOP;
END $$;

COMMIT;

-- Verify: constraint should list requested + rejected.
SELECT pg_get_constraintdef(oid) AS rma_cases_status_check
FROM pg_constraint
WHERE conname = 'rma_cases_status_check'
  AND conrelid = 'public.rma_cases'::regclass;
