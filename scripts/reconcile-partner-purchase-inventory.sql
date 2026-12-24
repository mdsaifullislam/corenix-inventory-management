-- Reconcile partner-house purchases into branch inventory (Bytex local DB)
-- Run:  .\scripts\run-sql.ps1 scripts\reconcile-partner-purchase-inventory.sql
--
-- Rule: purchasing a product SYNCED with inventory automatically changes
-- the inventory number; a NOT-synced product's stock number is custom
-- (set manually per branch) and a purchase must not change it.
--
-- Why: partner purchases used to sit only on the invoice line (serial
-- 'reserved', no inventory quantity), so a synced product showed stock 0
-- / Out of Stock after buying from a house. New purchases of synced
-- products now add inventory directly; this script fixes synced
-- purchases already created the old way (including demo invoices).
-- Not-synced lines are listed separately and left completely untouched.
--
-- What it does, per in-stock SYNCED purchase line linked to a product:
--   add_qty = unsold units - units already counted (marker transaction)
--   * inventory quantity at the line's branch += add_qty
--   * marker inventory_transactions row (other_house_purchase / line id)
--   * unsold serials become 'available' in product_serials
-- Idempotent: re-running adds 0 (the marker is the counted record).
-- Preview: the first SELECT prints exactly what will be added, then the
-- transaction applies it. Not-synced lines and lines with no catalogue
-- product are listed separately and never counted.

BEGIN;

-- Sync flag (default FALSE = not synced = custom stock number).
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS sync_with_inventory BOOLEAN NOT NULL DEFAULT FALSE;

-- Preview ------------------------------------------------------------------
WITH line_serials AS (
  SELECT l.id AS line_id, l.invoice_no, l.house_name, l.branch_id,
         l.product_id, l.product_name, l.quantity,
         TRIM(s) AS serial_number
  FROM other_house_purchases l
  CROSS JOIN LATERAL unnest(string_to_array(COALESCE(l.serial_number, ''), ',')) AS s
  WHERE l.status = 'in_stock' AND l.product_id IS NOT NULL
),
sold AS (
  SELECT ls.line_id, COUNT(*) AS sold_units
  FROM line_serials ls
  JOIN product_serials ps
    ON lower(ps.serial_number) = lower(ls.serial_number) AND ps.status = 'sold'
  GROUP BY ls.line_id
),
counted AS (
  SELECT reference_id AS line_id, SUM(quantity) AS counted_qty
  FROM inventory_transactions
  WHERE reference_type = 'other_house_purchase'
  GROUP BY reference_id
),
plan AS (
  SELECT l.id AS line_id, l.invoice_no, l.house_name, l.branch_id,
         l.product_id, l.product_name, l.quantity, l.unit_cost,
         GREATEST(0, l.quantity - COALESCE(s.sold_units, 0)
                      - COALESCE(c.counted_qty, 0)) AS add_qty
  FROM other_house_purchases l
  JOIN products p ON p.id = l.product_id AND p.sync_with_inventory
  LEFT JOIN sold s ON s.line_id = l.id
  LEFT JOIN counted c ON c.line_id = l.id
  WHERE l.status = 'in_stock' AND l.product_id IS NOT NULL
)
SELECT 'WILL ADD (synced)' AS action, invoice_no, house_name, branch_id,
       product_name, quantity AS line_qty, add_qty
FROM plan WHERE add_qty > 0
ORDER BY invoice_no, line_id;

SELECT 'NOT SYNCED - custom stock number, untouched' AS action,
       l.invoice_no, l.house_name, l.branch_id, l.product_name, l.quantity
FROM other_house_purchases l
JOIN products p ON p.id = l.product_id AND NOT p.sync_with_inventory
WHERE l.status = 'in_stock'
ORDER BY l.invoice_no, l.id;

SELECT 'NO CATALOGUE PRODUCT - link it first, not counted' AS action,
       invoice_no, house_name, branch_id, product_name, quantity
FROM other_house_purchases
WHERE status = 'in_stock' AND product_id IS NULL
ORDER BY invoice_no, id;

-- Apply --------------------------------------------------------------------
CREATE TEMP TABLE partner_reconcile_plan ON COMMIT DROP AS
WITH line_serials AS (
  SELECT l.id AS line_id, TRIM(s) AS serial_number
  FROM other_house_purchases l
  CROSS JOIN LATERAL unnest(string_to_array(COALESCE(l.serial_number, ''), ',')) AS s
  WHERE l.status = 'in_stock' AND l.product_id IS NOT NULL
),
sold AS (
  SELECT ls.line_id, COUNT(*) AS sold_units
  FROM line_serials ls
  JOIN product_serials ps
    ON lower(ps.serial_number) = lower(ls.serial_number) AND ps.status = 'sold'
  GROUP BY ls.line_id
),
counted AS (
  SELECT reference_id AS line_id, SUM(quantity) AS counted_qty
  FROM inventory_transactions
  WHERE reference_type = 'other_house_purchase'
  GROUP BY reference_id
)
SELECT l.id AS line_id, l.invoice_no, l.house_name, l.branch_id,
       l.product_id, l.unit_cost, l.created_by,
       GREATEST(0, l.quantity - COALESCE(s.sold_units, 0)
                    - COALESCE(c.counted_qty, 0)) AS add_qty
FROM other_house_purchases l
JOIN products p ON p.id = l.product_id AND p.sync_with_inventory
LEFT JOIN sold s ON s.line_id = l.id
LEFT JOIN counted c ON c.line_id = l.id
WHERE l.status = 'in_stock' AND l.product_id IS NOT NULL;

-- Serials (synced only): unsold units become available (insert missing
-- registry rows). Not-synced serials stay 'reserved' on their line.
INSERT INTO product_serials (product_id, branch_id, serial_number, status)
SELECT l.product_id, l.branch_id, TRIM(s), 'available'
FROM other_house_purchases l
JOIN products p ON p.id = l.product_id AND p.sync_with_inventory
CROSS JOIN LATERAL unnest(string_to_array(COALESCE(l.serial_number, ''), ',')) AS s
WHERE l.status = 'in_stock' AND l.product_id IS NOT NULL AND TRIM(s) <> ''
ON CONFLICT (serial_number) DO UPDATE
  SET product_id = EXCLUDED.product_id,
      branch_id = EXCLUDED.branch_id,
      status = 'available',
      updated_at = NOW()
  WHERE product_serials.status = 'reserved';

-- Inventory: update the first existing row per product/branch, else insert.
-- (No unique index on inventory(product_id, branch_id) in this schema.)
WITH agg AS (
  SELECT product_id, branch_id, SUM(add_qty) AS add_qty
  FROM partner_reconcile_plan WHERE add_qty > 0
  GROUP BY product_id, branch_id
),
first_row AS (
  SELECT DISTINCT ON (i.product_id, i.branch_id) i.id, i.product_id, i.branch_id
  FROM inventory i
  JOIN agg a ON a.product_id = i.product_id AND a.branch_id = i.branch_id
  ORDER BY i.product_id, i.branch_id, i.id
)
UPDATE inventory i
SET quantity = i.quantity + a.add_qty, updated_at = NOW()
FROM agg a
JOIN first_row f ON f.product_id = a.product_id AND f.branch_id = a.branch_id
WHERE i.id = f.id;

INSERT INTO inventory (product_id, branch_id, quantity, reserved_qty, min_stock_level)
SELECT a.product_id, a.branch_id, a.add_qty, 0, 5
FROM (
  SELECT product_id, branch_id, SUM(add_qty) AS add_qty
  FROM partner_reconcile_plan WHERE add_qty > 0
  GROUP BY product_id, branch_id
) a
WHERE NOT EXISTS (
  SELECT 1 FROM inventory i
  WHERE i.product_id = a.product_id AND i.branch_id = a.branch_id
);

-- Marker transactions (the counted record; makes re-runs add 0).
INSERT INTO inventory_transactions
  (product_id, branch_id, transaction_type, quantity, reference_type,
   reference_id, unit_cost, notes, created_by)
SELECT product_id, branch_id, 'purchase_receipt', add_qty,
       'other_house_purchase', line_id, unit_cost,
       'Partner purchase ' || COALESCE(invoice_no, '') || ' from ' ||
         COALESCE(house_name, '') || ' (reconciled into inventory)',
       COALESCE(created_by, 1)
FROM partner_reconcile_plan
WHERE add_qty > 0;

-- Grants so the app user can read/write what this script touched.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  inventory, inventory_transactions, product_serials,
  other_house_purchases, partner_invoices
TO PUBLIC;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO PUBLIC;

COMMIT;

-- After: stock qty for reconciled synced products (they flip In Stock).
SELECT p.name, p.sync_with_inventory, i.branch_id, i.quantity, i.reserved_qty
FROM inventory i
JOIN products p ON p.id = i.product_id
WHERE EXISTS (
  SELECT 1 FROM inventory_transactions it
  WHERE it.reference_type = 'other_house_purchase'
    AND it.product_id = i.product_id AND it.branch_id = i.branch_id
)
ORDER BY p.name, i.branch_id;
