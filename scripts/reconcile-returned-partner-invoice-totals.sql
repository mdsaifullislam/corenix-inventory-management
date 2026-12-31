-- Reconcile partner invoice totals with returned/cancelled lines
-- Run:  .\scripts\run-sql.ps1 scripts\reconcile-returned-partner-invoice-totals.sql
--
-- Rule: a returned/cancelled partner line sent the goods back, so it
-- carries no money — it must not sit in the invoice header total,
-- the house ledger, or FIFO house-payment dues. New full/legacy
-- edits already exclude such lines; this script fixes invoices
-- returned before that (header total still included the line).
--
-- What it does, per APPROVED purchase/sale invoice that has lines:
--   total_amount = SUM(line totals of active lines only)
--     purchase active = status NOT IN
--       ('cancelled','returned','returned_to_house','returned_by_house')
--     sale active     = same exclusion
--   due_amount   = GREATEST(0, total_amount - paid_amount)
--     (paid above the active total is an advance/refund the house
--      owes back; the ledger shows it as Dr/Cr accordingly)
--   payment_status re-derived from paid vs total.
-- Pending/rejected invoices are untouched: their lines are parked
-- 'cancelled' while awaiting approval but are not returns.
-- Idempotent: totals are recomputed from the lines, so re-running
-- changes nothing. Preview first, then the transaction applies.

BEGIN;

-- Preview ------------------------------------------------------------------
WITH line_totals AS (
  SELECT pi.id AS invoice_id, pi.invoice_no, pi.type, pi.house_name,
         pi.total_amount AS old_total, pi.paid_amount,
         COALESCE(SUM(CASE
           WHEN l.status IN ('cancelled','returned','returned_to_house','returned_by_house')
           THEN 0 ELSE l.line_total END), 0) AS new_total,
         BOOL_OR(l.status IN ('cancelled','returned','returned_to_house','returned_by_house'))
           AS has_returned
  FROM partner_invoices pi
  JOIN (
    SELECT invoice_id, status, total_cost AS line_total
    FROM other_house_purchases WHERE invoice_id IS NOT NULL
    UNION ALL
    SELECT invoice_id, status, total_amount AS line_total
    FROM other_house_sales WHERE invoice_id IS NOT NULL
  ) l ON l.invoice_id = pi.id
  WHERE pi.type IN ('purchase', 'sale')
    AND COALESCE(pi.approval_status, 'approved') = 'approved'
  GROUP BY pi.id, pi.invoice_no, pi.type, pi.house_name,
           pi.total_amount, pi.paid_amount
)
SELECT 'WILL FIX' AS action, invoice_no, type, house_name,
       old_total, new_total, paid_amount,
       GREATEST(0, new_total - paid_amount) AS new_due
FROM line_totals
WHERE has_returned AND ABS(old_total - new_total) > 0.005
ORDER BY invoice_no;

-- Apply --------------------------------------------------------------------
WITH line_totals AS (
  SELECT pi.id AS invoice_id,
         COALESCE(SUM(CASE
           WHEN l.status IN ('cancelled','returned','returned_to_house','returned_by_house')
           THEN 0 ELSE l.line_total END), 0) AS new_total,
         BOOL_OR(l.status IN ('cancelled','returned','returned_to_house','returned_by_house'))
           AS has_returned
  FROM partner_invoices pi
  JOIN (
    SELECT invoice_id, status, total_cost AS line_total
    FROM other_house_purchases WHERE invoice_id IS NOT NULL
    UNION ALL
    SELECT invoice_id, status, total_amount AS line_total
    FROM other_house_sales WHERE invoice_id IS NOT NULL
  ) l ON l.invoice_id = pi.id
  WHERE pi.type IN ('purchase', 'sale')
    AND COALESCE(pi.approval_status, 'approved') = 'approved'
  GROUP BY pi.id
)
UPDATE partner_invoices pi
SET total_amount = lt.new_total,
    due_amount = GREATEST(0, lt.new_total - pi.paid_amount),
    payment_status = CASE
      WHEN GREATEST(0, lt.new_total - pi.paid_amount) <= 0.005 THEN 'paid'
      WHEN pi.paid_amount > 0.005 THEN 'partially_paid'
      ELSE 'lend' END,
    updated_at = NOW()
FROM line_totals lt
WHERE lt.invoice_id = pi.id
  AND lt.has_returned
  AND ABS(pi.total_amount - lt.new_total) > 0.005;

-- Grants so the app user can read/write what this script touched.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  partner_invoices, other_house_purchases, other_house_sales
TO PUBLIC;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO PUBLIC;

COMMIT;
