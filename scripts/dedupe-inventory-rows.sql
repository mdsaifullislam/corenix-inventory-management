-- Bytex/Corenix: merge duplicate inventory rows + unique index
-- Run: .\scripts\run-sql.ps1 scripts\dedupe-inventory-rows.sql
-- Then restart the server and hard-refresh (Ctrl+Shift+R).
--
-- Why: the live schema has no unique index on
-- inventory(product_id, branch_id), so duplicate rows for the same
-- product/branch accumulated. Duplicates caused:
--   * false out-of-stock at the POS (one row read instead of the
--     summed pool the POS grid shows),
--   * double deduction (a product/branch UPDATE hit every
--     duplicate row),
--   * admin order updates failing on
--     INSERT ... ON CONFLICT (product_id, branch_id), which needs a
--     unique index to target.
-- The app now treats duplicate rows as one pool either way
-- (src/lib/inventory-rows.ts); this script removes the duplicates
-- at the source and stops new ones.
--
-- What it does, in one transaction:
--   1. For each product/branch with >1 row, sums quantity,
--      reserved_qty, incoming_qty, damaged_qty and rma_qty into the
--      lowest-id row (min_stock_level keeps the largest value,
--      shelf_location the first non-empty one).
--   2. Deletes the merged-away rows. No stock is created or lost:
--      totals before/after are checked inside the transaction and
--      the script aborts if they differ.
--   3. Creates UNIQUE index inventory_product_branch_unique on
--      (product_id, branch_id), so ON CONFLICT upserts work and
--      duplicates cannot come back.
--
-- Safe to re-run: after the first run there are no duplicates and
-- the index already exists, so nothing changes.
-- Take a database export first (as with any stock script).

BEGIN;
SELECT pg_advisory_xact_lock(hashtext('dedupe-inventory-rows'));

-- Optional columns older dumps may lack; no-op when present.
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS reserved_qty INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS incoming_qty INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS damaged_qty INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS rma_qty INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS min_stock_level INTEGER NOT NULL DEFAULT 5;
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS shelf_location VARCHAR(80);

CREATE TEMP TABLE inventory_dedupe_plan ON COMMIT DROP AS
SELECT
  product_id,
  branch_id,
  MIN(id) AS keep_id,
  COUNT(*) AS row_count,
  SUM(COALESCE(quantity, 0)) AS quantity,
  SUM(COALESCE(reserved_qty, 0)) AS reserved_qty,
  SUM(COALESCE(incoming_qty, 0)) AS incoming_qty,
  SUM(COALESCE(damaged_qty, 0)) AS damaged_qty,
  SUM(COALESCE(rma_qty, 0)) AS rma_qty,
  MAX(COALESCE(min_stock_level, 5)) AS min_stock_level,
  (ARRAY_AGG(shelf_location ORDER BY id)
     FILTER (WHERE shelf_location IS NOT NULL AND shelf_location <> ''))[1] AS shelf_location
FROM inventory
GROUP BY product_id, branch_id
HAVING COUNT(*) > 1;

DO $$
DECLARE
  groups_merged INTEGER;
  rows_removed INTEGER;
  qty_before BIGINT;
  reserved_before BIGINT;
BEGIN
  SELECT COUNT(*), COALESCE(SUM(row_count - 1), 0)
    INTO groups_merged, rows_removed
    FROM inventory_dedupe_plan;
  SELECT COALESCE(SUM(quantity), 0), COALESCE(SUM(COALESCE(reserved_qty, 0)), 0)
    INTO qty_before, reserved_before
    FROM inventory;
  RAISE NOTICE 'dedupe-inventory-rows: % duplicate product/branch group(s), % extra row(s) to merge',
    groups_merged, rows_removed;

  -- Stash totals for the post-merge check below.
  CREATE TEMP TABLE inventory_dedupe_totals ON COMMIT DROP AS
  SELECT qty_before AS quantity, reserved_before AS reserved_qty;
END $$;

UPDATE inventory i
SET quantity = p.quantity,
    reserved_qty = p.reserved_qty,
    incoming_qty = p.incoming_qty,
    damaged_qty = p.damaged_qty,
    rma_qty = p.rma_qty,
    min_stock_level = p.min_stock_level,
    shelf_location = COALESCE(p.shelf_location, i.shelf_location),
    updated_at = NOW()
FROM inventory_dedupe_plan p
WHERE i.id = p.keep_id;

DELETE FROM inventory i
USING inventory_dedupe_plan p
WHERE i.product_id = p.product_id
  AND i.branch_id = p.branch_id
  AND i.id <> p.keep_id;

DO $$
DECLARE
  qty_after BIGINT;
  reserved_after BIGINT;
  qty_before BIGINT;
  reserved_before BIGINT;
  dup_groups INTEGER;
BEGIN
  SELECT COALESCE(SUM(quantity), 0), COALESCE(SUM(COALESCE(reserved_qty, 0)), 0)
    INTO qty_after, reserved_after
    FROM inventory;
  SELECT quantity, reserved_qty INTO qty_before, reserved_before
    FROM inventory_dedupe_totals;
  IF qty_after <> qty_before OR reserved_after <> reserved_before THEN
    RAISE EXCEPTION 'dedupe-inventory-rows: stock totals changed (quantity % -> %, reserved % -> %); rolled back',
      qty_before, qty_after, reserved_before, reserved_after;
  END IF;

  SELECT COUNT(*) INTO dup_groups FROM (
    SELECT 1 FROM inventory GROUP BY product_id, branch_id HAVING COUNT(*) > 1
  ) d;
  IF dup_groups > 0 THEN
    RAISE EXCEPTION 'dedupe-inventory-rows: % duplicate group(s) remain; rolled back', dup_groups;
  END IF;
  RAISE NOTICE 'dedupe-inventory-rows: totals preserved (quantity %, reserved %)', qty_after, reserved_after;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS inventory_product_branch_unique
  ON inventory (product_id, branch_id);

COMMIT;

-- Post-run summary (outside the transaction).
SELECT
  COUNT(*) AS inventory_rows,
  COALESCE(SUM(quantity), 0) AS total_quantity,
  COALESCE(SUM(COALESCE(reserved_qty, 0)), 0) AS total_reserved
FROM inventory;
