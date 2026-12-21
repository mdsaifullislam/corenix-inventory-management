-- Remove demo purchase/ledger data seeded by demo-purchases-ledger.sql
-- Run:  .\scripts\run-sql.ps1 scripts\remove-demo-purchases.sql
-- Only DEMO- prefixed rows and 'Demo - ' houses are touched.
BEGIN;
DELETE FROM partner_house_payments WHERE reference_no LIKE 'DEMO-%';
DELETE FROM other_house_purchases  WHERE invoice_no LIKE 'DEMO-%' OR tracking_number LIKE 'DEMO-%';
DELETE FROM partner_invoices       WHERE invoice_no LIKE 'DEMO-%';
DELETE FROM partner_houses         WHERE name LIKE 'Demo - %' AND notes = 'Demo data';
COMMIT;
SELECT COUNT(*) AS demo_rows_left FROM partner_invoices WHERE invoice_no LIKE 'DEMO-%';
