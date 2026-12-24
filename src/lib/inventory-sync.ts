import { ensureSchema } from './db';

/**
 * "Sync with website" columns on products:
 * - sync_with_inventory BOOLEAN (default FALSE = not synced: website
 *   shows the manual stock_status + custom_stock_qty when set)
 * - custom_stock_qty INTEGER NULL (no default; NULL = website shows
 *   the manual status only, no quantity)
 * Internal inventory always updates on purchase either way; these
 * columns only control what the website shows. Verified absent from
 * the Dec-3 dump products schema, so they are added here.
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
      `ALTER TABLE products ADD COLUMN IF NOT EXISTS custom_stock_qty INTEGER`,
    ],
    {
      scriptHint:
        'run .\\scripts\\run-sql.ps1 scripts\\add-inventory-sync.sql as postgres, then restart',
    }
  );
}
