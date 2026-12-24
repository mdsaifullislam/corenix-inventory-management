import { ensureSchema } from './db';

/**
 * products.sync_with_inventory — per-product opt-in (default FALSE =
 * not synced, manual stock_status governs). Verified absent from the
 * Dec-3 dump products schema, so it is added here.
 *
 * Catalog-checked best-effort ensure (ensureSchema): on Saiful's laptop
 * products is owned by postgres, so ALTER as the app user may be
 * refused (42501) — then run scripts/add-inventory-sync.sql as
 * postgres and restart. Queries that reference the column must call
 * this first; if it returns false the column may not exist yet and
 * callers that can degrade should avoid selecting it.
 */
export function ensureInventorySyncColumn(): Promise<boolean> {
  return ensureSchema(
    'inventory-sync',
    [
      `ALTER TABLE products ADD COLUMN IF NOT EXISTS sync_with_inventory BOOLEAN NOT NULL DEFAULT FALSE`,
    ],
    {
      scriptHint:
        'run .\\scripts\\run-sql.ps1 scripts\\add-inventory-sync.sql as postgres, then restart',
    }
  );
}
