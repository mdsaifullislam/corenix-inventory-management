-- Per-product inventory sync opt-in.
-- Run:  .\scripts\run-sql.ps1 scripts\add-inventory-sync.sql
--
-- Default FALSE = not synced: the manual stock_status governs even
-- when inventory is 0. When TRUE for a product, its effective status
-- is derived from sellable inventory (0 -> Out Of Stock, >0 -> In
-- Stock) without overwriting the manual status.
--
-- The app tries to add this column itself (ensureInventorySyncColumn
-- in src/lib/inventory-sync.ts) but ALTER TABLE needs ownership of
-- products; run this as postgres if the app user cannot. Safe to
-- re-run; existing products stay not synced.

BEGIN;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sync_with_inventory BOOLEAN NOT NULL DEFAULT FALSE;

GRANT USAGE ON SCHEMA public TO PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.products TO PUBLIC;

COMMIT;

SELECT column_name, data_type, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'products'
  AND column_name = 'sync_with_inventory';
