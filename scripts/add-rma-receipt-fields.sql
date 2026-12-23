-- RMA "Received Product" receipt written fields.
-- Run:  .\scripts\run-sql.ps1 scripts\add-rma-receipt-fields.sql
--
-- Why: the Product Received Receipt (Admin -> RMA -> Print Received
-- Receipt) lets staff write product condition, accessories received,
-- a customer note and an estimated delivery date before printing, and
-- records which branch/staff member received the product. Those live
-- in new rma_cases columns. The app tries to add them itself
-- (ensureRmaReceiptColumns in src/lib/rma-db.ts) but ALTER TABLE needs
-- table ownership; run this as postgres if the app user cannot.
-- Safe to re-run.

BEGIN;

ALTER TABLE public.rma_cases ADD COLUMN IF NOT EXISTS received_condition TEXT;
ALTER TABLE public.rma_cases ADD COLUMN IF NOT EXISTS accessories_received TEXT;
ALTER TABLE public.rma_cases ADD COLUMN IF NOT EXISTS customer_note TEXT;
ALTER TABLE public.rma_cases ADD COLUMN IF NOT EXISTS estimated_delivery_date DATE;
ALTER TABLE public.rma_cases ADD COLUMN IF NOT EXISTS received_branch_id INTEGER;
ALTER TABLE public.rma_cases ADD COLUMN IF NOT EXISTS received_by INTEGER;

-- Make sure the app user can read/write the RMA tables + sequences
-- (same pattern as add-rma-requested-status.sql).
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

-- Verify: the six receipt columns should be listed.
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'rma_cases'
  AND column_name IN (
    'received_condition', 'accessories_received', 'customer_note',
    'estimated_delivery_date', 'received_branch_id', 'received_by'
  )
ORDER BY column_name;
