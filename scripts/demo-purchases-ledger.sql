-- Demo purchases + partner ledger seed for Bytex (local DB)
-- Run:  .\scripts\run-sql.ps1 scripts\demo-purchases-ledger.sql
-- Safe to re-run: prior DEMO- rows are deleted first. Real data untouched.
-- Remove later: .\scripts\run-sql.ps1 scripts\remove-demo-purchases.sql
--
-- His Dec-3 database predates the Dec-4 Purchases rebuild, so this script
-- first creates the missing partner_invoices header table and the
-- invoice_no / invoice_id link columns the current code expects.

BEGIN;

-- 1) Schema the current code needs (no-op if already present) ---------------
CREATE TABLE IF NOT EXISTS partner_invoices (
  id SERIAL PRIMARY KEY,
  invoice_no VARCHAR(50) NOT NULL UNIQUE,
  type VARCHAR(20) NOT NULL DEFAULT 'purchase',
  house_name VARCHAR(150) NOT NULL,
  house_contact VARCHAR(100),
  house_phone VARCHAR(50),
  house_address TEXT,
  branch_id INTEGER NOT NULL DEFAULT 1,
  total_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  due_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  is_lend SMALLINT NOT NULL DEFAULT 1,
  payment_status VARCHAR(30) NOT NULL DEFAULT 'lend',
  payment_method VARCHAR(50),
  payment_reference VARCHAR(100),
  notes TEXT,
  created_by INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE other_house_purchases ADD COLUMN IF NOT EXISTS invoice_no VARCHAR(50);
ALTER TABLE other_house_purchases ADD COLUMN IF NOT EXISTS invoice_id INTEGER;
ALTER TABLE other_house_sales     ADD COLUMN IF NOT EXISTS invoice_id INTEGER;
ALTER TABLE partner_house_payments ADD COLUMN IF NOT EXISTS invoice_id INTEGER;

-- 2) Clear any previous demo run ---------------------------------------------
DELETE FROM partner_house_payments WHERE reference_no LIKE 'DEMO-%';
DELETE FROM other_house_purchases  WHERE invoice_no LIKE 'DEMO-%' OR tracking_number LIKE 'DEMO-%';
DELETE FROM partner_invoices       WHERE invoice_no LIKE 'DEMO-%';

-- 3) Seed: 3 houses (existing first, demo houses fill the gaps),
--    5 purchase invoices per house, real products as lines,
--    paid / partial / due mix, payment-log rows so ledgers move. -----------
DO $$
DECLARE
  v_branch   INTEGER := COALESCE((SELECT MIN(id) FROM branches), 1);
  v_houses   TEXT[] := '{}';
  v_house    TEXT;
  v_demo     TEXT;
  v_inv_id   INTEGER;
  v_inv_no   TEXT;
  v_total    NUMERIC;
  v_paid     NUMERIC;
  v_status   TEXT;
  v_date     TIMESTAMP;
  v_prod     RECORD;
  v_line     INTEGER;
  h          INTEGER;
  i          INTEGER;
  v_prod_ids INTEGER[];
  v_pick     INTEGER;
BEGIN
  -- Existing partner houses first (up to 3)
  SELECT COALESCE(array_agg(name ORDER BY id), '{}') INTO v_houses
  FROM (SELECT name, id FROM partner_houses WHERE name NOT LIKE 'Demo - %' ORDER BY id LIMIT 3) s;

  -- Fill remaining slots with clearly-named demo houses
  FOREACH v_demo IN ARRAY ARRAY['Demo - Tech Supplier BD','Demo - Dhaka Computer House','Demo - Chattogram IT Traders'] LOOP
    EXIT WHEN array_length(v_houses, 1) >= 3;
    INSERT INTO partner_houses (name, contact_person, phone, address, notes)
    SELECT v_demo, 'Demo Contact', '01700-000000', 'Demo address, Dhaka', 'Demo data'
    WHERE NOT EXISTS (SELECT 1 FROM partner_houses WHERE name = v_demo);
    v_houses := v_houses || v_demo;
  END LOOP;

  -- Real published products for line items (fallback handled by generic rows)
  SELECT array_agg(id ORDER BY id) INTO v_prod_ids
  FROM (SELECT id FROM products
        WHERE status = 'published' AND selling_price > 0
        ORDER BY id LIMIT 60) p;

  FOR h IN 1 .. array_length(v_houses, 1) LOOP
    v_house := v_houses[h];
    FOR i IN 1 .. 5 LOOP
      v_inv_no := 'DEMO-PUR-' || h || '0' || i;
      v_date   := TIMESTAMP '2026-12-01 11:00:00' + ((h * 3 + i * 2) || ' days')::interval;

      -- Header first with 0 totals; totals fixed after lines are in
      INSERT INTO partner_invoices
        (invoice_no, type, house_name, branch_id, total_amount, paid_amount, due_amount,
         is_lend, payment_status, payment_method, notes, created_by, created_at, updated_at)
      VALUES
        (v_inv_no, 'purchase', v_house, v_branch, 0, 0, 0,
         1, 'lend', 'Cash', 'Demo data', 1, v_date, v_date)
      RETURNING id INTO v_inv_id;

      -- 2-3 lines per invoice, one unit each with a demo serial
      v_total := 0;
      FOR v_line IN 1 .. (2 + (i % 2)) LOOP
        IF v_prod_ids IS NOT NULL AND array_length(v_prod_ids, 1) > 0 THEN
          v_pick := v_prod_ids[1 + ((h * 17 + i * 7 + v_line * 3) % array_length(v_prod_ids, 1))];
          SELECT p.id, p.name, p.model, p.warranty_period,
                 COALESCE(NULLIF(p.purchase_cost, 0), ROUND(p.selling_price * 0.85)) AS cost,
                 p.selling_price AS sell
            INTO v_prod FROM products p WHERE p.id = v_pick;
        ELSE
          v_prod := NULL;
        END IF;

        IF v_prod IS NULL OR v_prod.id IS NULL THEN
          INSERT INTO other_house_purchases
            (tracking_number, invoice_no, invoice_id, house_name, branch_id, product_id,
             product_name, serial_number, quantity, unit_cost, total_cost, selling_price,
             warranty_period, is_lend, payment_status, paid_amount, due_amount,
             status, notes, created_by, created_at, updated_at)
          VALUES
            ('DEMO-TRK-' || h || i || v_line, v_inv_no, v_inv_id, v_house, v_branch, NULL,
             'Demo Component ' || v_line, 'DEMO-SN-' || h || i || v_line, 1,
             5000 * v_line, 5000 * v_line, 6000 * v_line,
             '1 Year Official Warranty', 1, 'lend', 0, 5000 * v_line,
             'in_stock', 'Demo data', 1, v_date, v_date);
          v_total := v_total + 5000 * v_line;
        ELSE
          INSERT INTO other_house_purchases
            (tracking_number, invoice_no, invoice_id, house_name, branch_id, product_id,
             product_name, product_model, serial_number, quantity, unit_cost, total_cost,
             selling_price, warranty_period, is_lend, payment_status, paid_amount, due_amount,
             status, notes, created_by, created_at, updated_at)
          VALUES
            ('DEMO-TRK-' || h || i || v_line, v_inv_no, v_inv_id, v_house, v_branch, v_prod.id,
             v_prod.name, v_prod.model, 'DEMO-SN-' || h || i || v_line, 1,
             v_prod.cost, v_prod.cost, v_prod.sell,
             COALESCE(v_prod.warranty_period, '1 Year Official Warranty'),
             1, 'lend', 0, v_prod.cost,
             'in_stock', 'Demo data', 1, v_date, v_date);
          v_total := v_total + v_prod.cost;
        END IF;
      END LOOP;

      -- Payment pattern: 1 full, 2 half, 3 due, 4 full, 5 30%
      v_paid := CASE i WHEN 1 THEN v_total WHEN 2 THEN ROUND(v_total * 0.5)
                       WHEN 3 THEN 0 WHEN 4 THEN v_total
                       ELSE ROUND(v_total * 0.3) END;
      v_status := CASE WHEN v_total - v_paid <= 0 THEN 'paid'
                       WHEN v_paid > 0 THEN 'partially_paid' ELSE 'lend' END;

      UPDATE partner_invoices
         SET total_amount = v_total, paid_amount = v_paid,
             due_amount = v_total - v_paid, payment_status = v_status,
             is_lend = CASE WHEN v_total - v_paid > 0 THEN 1 ELSE 0 END,
             updated_at = v_date
       WHERE id = v_inv_id;

      -- Allocate payment across lines in order (same rule as the app)
      DECLARE
        v_remaining NUMERIC := v_paid;
        v_ln RECORD;
        v_pay NUMERIC;
      BEGIN
        FOR v_ln IN SELECT id, due_amount FROM other_house_purchases
                     WHERE invoice_id = v_inv_id ORDER BY id LOOP
          EXIT WHEN v_remaining <= 0;
          v_pay := LEAST(v_remaining, v_ln.due_amount);
          v_remaining := v_remaining - v_pay;
          UPDATE other_house_purchases
             SET paid_amount = paid_amount + v_pay,
                 due_amount = due_amount - v_pay,
                 payment_status = CASE WHEN due_amount - v_pay <= 0 THEN 'paid' ELSE 'partially_paid' END,
                 payment_method = 'Cash', paid_at = v_date, updated_at = v_date
           WHERE id = v_ln.id;
        END LOOP;
      END;

      -- Payment log row so the house ledger shows the movement
      IF v_paid > 0 THEN
        INSERT INTO partner_house_payments
          (house_name, branch_id, type, invoice_id, reference_no, amount,
           payment_method, notes, received_by_name, recorded_by, created_at)
        VALUES
          (v_house, v_branch, 'purchase_payment', v_inv_id, v_inv_no, v_paid,
           'Cash', 'Demo data', 'Demo', 1, v_date + INTERVAL '1 day');
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- 4) Permissions: this script runs as postgres, so a partner_invoices table
--    created above is owned by postgres and the app user (DATABASE_URL)
--    would get "permission denied for table partner_invoices". Grant the
--    app read/write on the partner tables + their id sequences.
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
    END IF;
  END LOOP;
END $$;

COMMIT;

-- Summary ---------------------------------------------------------------------
SELECT house_name,
       COUNT(*) AS demo_purchase_invoices,
       SUM(total_amount) AS total,
       SUM(paid_amount) AS paid,
       SUM(due_amount) AS due
FROM partner_invoices
WHERE invoice_no LIKE 'DEMO-%'
GROUP BY house_name
ORDER BY house_name;

SELECT COUNT(*) AS demo_payment_entries
FROM partner_house_payments
WHERE reference_no LIKE 'DEMO-%';
