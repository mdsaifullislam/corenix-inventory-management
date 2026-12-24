/**
 * Per-product "Sync with website" — pure rules shared by server SQL
 * and client components. (The DB column keeps its original name,
 * products.sync_with_inventory.)
 *
 * Internal inventory is ALWAYS real: a house purchase always updates
 * the internal inventory quantity, synced or not, and admin / stock
 * report always show that real inventory. The toggle only controls
 * what the WEBSITE shows:
 *
 * - Synced with website: the website shows the updated real stock —
 *   quantity and status follow sellable inventory (quantity -
 *   reserved_qty, RMA hub excluded): 0 (or less) -> Out Of Stock,
 *   > 0 -> In Stock.
 * - Not synced (default): the website shows the custom/manual
 *   stock_status (In Stock / Out Of Stock / Pre-Order / Up Coming /
 *   2-3 Days / Call for Price) and, when set, the custom website
 *   stock number (products.custom_stock_qty) — even though internal
 *   inventory keeps changing underneath. Blank custom number = the
 *   website shows the manual status only, no quantity.
 *
 * The manual stock_status and custom number are never overwritten by
 * syncing, so turning sync off restores exactly the manual website
 * status/number.
 */

export type SyncFlag = boolean | number | string | null | undefined;

export function isInventorySynced(value: SyncFlag): boolean {
  return value === true || value === 1 || value === '1' || value === 't' || value === 'true';
}

/**
 * Does a house purchase update the internal inventory? ALWAYS —
 * synced or not. The toggle only decides what the website shows.
 *
 * @deprecated Kept returning true so existing purchase callers keep
 * working while they drop the check; new code should not branch on
 * the sync flag for purchases at all.
 */
export function purchaseUpdatesInventory(_value?: SyncFlag): boolean {
  return true;
}

export interface StockStatusInput {
  stock_status?: string | null;
  sync_with_inventory?: SyncFlag;
  /** Sellable available units (total_stock from listing queries). */
  total_stock?: number | string | null;
  availableQty?: number | string | null;
  /** Custom website stock number shown when not synced (null = none). */
  custom_stock_qty?: number | string | null;
}

/**
 * Effective WEBSITE stock status: synced derives from real inventory,
 * not synced shows the manual status. (Admin/stock report use real
 * inventory directly, never this.)
 */
export function effectiveStockStatus(product: StockStatusInput): string {
  if (isInventorySynced(product.sync_with_inventory)) {
    const qty = Number(product.availableQty ?? product.total_stock ?? 0) || 0;
    return qty > 0 ? 'In Stock' : 'Out Of Stock';
  }
  return product.stock_status || 'In Stock';
}

/**
 * Stock quantity the WEBSITE may show, or null when no number should
 * be shown (not synced and no custom number set — status text only,
 * never a fake number). Synced: real sellable inventory (never
 * negative). Not synced: the custom website stock number if set
 * (0 counts as set), else null.
 */
export function websiteStockQty(product: StockStatusInput): number | null {
  if (isInventorySynced(product.sync_with_inventory)) {
    const qty = Number(product.availableQty ?? product.total_stock ?? 0) || 0;
    return Math.max(0, qty);
  }
  const custom = parseCustomStockQty(product.custom_stock_qty);
  return custom === undefined ? null : custom;
}

/**
 * Validate a custom website stock number from an API/form payload.
 * Blank / null / undefined -> null (status only). A whole number
 * >= 0 (number or digit string) -> that number. Anything else
 * (negative, fractional, non-numeric, beyond INTEGER) -> undefined,
 * which callers treat as a validation error.
 */
export function parseCustomStockQty(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return null;
    if (!/^\d+$/.test(trimmed)) return undefined;
    value = Number(trimmed);
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 2147483647) {
    return undefined;
  }
  return value;
}

/**
 * SQL: sellable available units for product alias `p` — quantity minus
 * reserved, RMA hub (branch 4) excluded, never null. This is the real
 * internal inventory; use as total_stock so a synced product's website
 * status and displayed quantity agree.
 */
export const SELLABLE_STOCK_SQL = `(SELECT COALESCE(SUM(quantity - COALESCE(reserved_qty, 0)), 0) FROM inventory WHERE product_id = p.id AND branch_id <> 4)`;

/**
 * SQL mirror of effectiveStockStatus (website status) for product
 * alias `p`. Requires products.sync_with_inventory to exist (ensure
 * first).
 */
export const EFFECTIVE_STOCK_STATUS_SQL = `CASE WHEN p.sync_with_inventory THEN CASE WHEN ${SELLABLE_STOCK_SQL} > 0 THEN 'In Stock' ELSE 'Out Of Stock' END ELSE p.stock_status END`;
