-- Per-product "Sync with website" columns.
-- Run:  .\scripts\run-sql.ps1 scripts\add-inventory-sync.sql
--
-- Internal inventory is always real: a house purchase always updates
-- it, and admin / stock report always show it. These columns only
-- control what the WEBSITE shows:
--
--   sync_with_inventory = TRUE  -> website shows the updated real
--     stock quantity/status automatically (0 = Out Of Stock,
--     >0 = In Stock).
--   sync_with_inventory = FALSE (default, not synced) -> website
--     shows the manual stock_status plus custom_stock_qty when set
--     (NULL = status only, no number), even though internal
--     inventory changed.
--
-- The app tries to add these columns itself (ensureInventorySyncColumn
-- in src/lib/inventory-sync.ts) but ALTER TABLE needs ownership of
-- products; run this as postgres if the app user cannot. Safe to
-- re-run; existing products stay not synced with no custom number.

BEGIN;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sync_with_inventory BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS custom_stock_qty INTEGER;

GRANT USAGE ON SCHEMA public TO PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.products TO PUBLIC;

COMMIT;

SELECT column_name, data_type, column_default, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'products'
  AND column_name IN ('sync_with_inventory', 'custom_stock_qty')
ORDER BY column_name;
