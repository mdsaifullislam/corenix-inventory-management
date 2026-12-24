/**
 * Per-product inventory sync — pure rules shared by server SQL and
 * client components.
 *
 * Default is NOT synced: the manual stock_status (In Stock / Out Of
 * Stock / Pre-Order / Up Coming / 2-3 Days / Call for Price) governs
 * everywhere, even when inventory quantity is 0.
 *
 * When a product is synced with inventory, its effective status is
 * derived from sellable available quantity (quantity - reserved_qty,
 * RMA hub excluded): 0 (or less) -> Out Of Stock, > 0 -> In Stock.
 * The manual stock_status is never overwritten, so turning sync off
 * restores exactly the manual status.
 */

export type SyncFlag = boolean | number | string | null | undefined;

export function isInventorySynced(value: SyncFlag): boolean {
  return value === true || value === 1 || value === '1' || value === 't' || value === 'true';
}

export interface StockStatusInput {
  stock_status?: string | null;
  sync_with_inventory?: SyncFlag;
  /** Sellable available units (total_stock from listing queries). */
  total_stock?: number | string | null;
  availableQty?: number | string | null;
}

/** Effective stock status: synced derives from inventory, else manual. */
export function effectiveStockStatus(product: StockStatusInput): string {
  if (isInventorySynced(product.sync_with_inventory)) {
    const qty = Number(product.availableQty ?? product.total_stock ?? 0) || 0;
    return qty > 0 ? 'In Stock' : 'Out Of Stock';
  }
  return product.stock_status || 'In Stock';
}

/**
 * SQL: sellable available units for product alias `p` — quantity minus
 * reserved, RMA hub (branch 4) excluded, never null. Use as total_stock
 * so synced status and displayed stock agree.
 */
export const SELLABLE_STOCK_SQL = `(SELECT COALESCE(SUM(quantity - COALESCE(reserved_qty, 0)), 0) FROM inventory WHERE product_id = p.id AND branch_id <> 4)`;

/**
 * SQL mirror of effectiveStockStatus for product alias `p`.
 * Requires products.sync_with_inventory to exist (ensure first).
 */
export const EFFECTIVE_STOCK_STATUS_SQL = `CASE WHEN p.sync_with_inventory THEN CASE WHEN ${SELLABLE_STOCK_SQL} > 0 THEN 'In Stock' ELSE 'Out Of Stock' END ELSE p.stock_status END`;
