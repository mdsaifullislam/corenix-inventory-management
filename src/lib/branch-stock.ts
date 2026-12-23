/**
 * Single definition of branch stock, shared by inventory / transfers /
 * branches / stock-report. Pure (no DB import) so client components can
 * use the same rules as SQL.
 *
 * Definitions (matching dashboard + notification low-stock rules):
 * - Available at a branch = inventory.quantity - reserved_qty.
 *   Raw `quantity` includes units already reserved for orders and must
 *   never be shown/counted as sellable or transferable.
 * - Sellable stock excludes the RMA hub (branch id 4, type
 *   'rma_center'): units there are faulty/awaiting service, not for
 *   sale, and must not inflate sellable totals, serial counts or
 *   low-stock maths. They are still transferable (RMA -> shop after
 *   repair, shop -> RMA when faulty).
 * - Low stock = 0 < sellable available <= min_stock_level
 *   (the product's own level, default 5). Not a flat threshold.
 * - There is no UNIQUE(product_id, branch_id) on inventory in the
 *   Dec-3 schema, so every total SUMs over rows instead of assuming
 *   one row per product+branch.
 */

export const RMA_BRANCH_ID = 4;
export const DEFAULT_MIN_STOCK_LEVEL = 5;

export function isRmaBranch(branchId: unknown, branchType?: unknown): boolean {
  return Number(branchId) === RMA_BRANCH_ID || branchType === 'rma_center';
}

export function isSellableBranch(branchId: unknown, branchType?: unknown): boolean {
  return !isRmaBranch(branchId, branchType);
}

/** Available (unreserved) units for one inventory row / JS values. */
export function availableQty(quantity: unknown, reservedQty: unknown): number {
  return (Number(quantity) || 0) - (Number(reservedQty) || 0);
}

/** SQL expression: available units of one inventory row (alias-qualified). */
export function availableQtySql(alias = 'inv'): string {
  return `(${alias}.quantity - COALESCE(${alias}.reserved_qty, 0))`;
}

/**
 * SQL aggregate: sellable available units over joined inventory rows —
 * RMA-branch rows contribute 0. Use for every "total stock" figure.
 */
export function sellableAvailableSumSql(alias = 'inv'): string {
  return `COALESCE(SUM(CASE WHEN ${alias}.branch_id <> ${RMA_BRANCH_ID} THEN ${availableQtySql(alias)} ELSE 0 END), 0)`;
}

/** SQL aggregate: available units at one specific branch (incl. RMA). */
export function branchAvailableSumSql(alias: string, branchId: number): string {
  return `COALESCE(SUM(CASE WHEN ${alias}.branch_id = ${Math.trunc(branchId)} THEN ${availableQtySql(alias)} ELSE 0 END), 0)`;
}

/** SQL aggregate: the product's min stock level (default when unset). */
export function minStockLevelSql(alias = 'inv'): string {
  return `COALESCE(MAX(${alias}.min_stock_level), ${DEFAULT_MIN_STOCK_LEVEL})`;
}

export function effectiveMinStockLevel(minStockLevel: unknown): number {
  const n = Number(minStockLevel);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MIN_STOCK_LEVEL;
}

/** Low stock: some sellable stock left, at or below the product's level. */
export function isLowStock(sellableAvailable: unknown, minStockLevel?: unknown): boolean {
  const avail = Number(sellableAvailable) || 0;
  return avail > 0 && avail <= effectiveMinStockLevel(minStockLevel);
}

/**
 * Serial status for a unit resting at a branch. product_serials.status
 * only allows available/reserved/sold/rma/damaged (Dec-3 check
 * constraint) — there is no 'in_transit' serial status.
 */
export function serialStatusAtBranch(branchId: unknown, branchType?: unknown): 'available' | 'rma' {
  return isRmaBranch(branchId, branchType) ? 'rma' : 'available';
}

/**
 * Serial statuses that may leave the source branch on a transfer.
 * Shop -> shop: only good ('available') units. Anything touching the
 * RMA hub may also move 'rma' units (faulty unit going in, repaired
 * unit coming back).
 */
export function transferableSerialStatuses(
  fromBranchId: unknown,
  toBranchId: unknown,
  fromType?: unknown,
  toType?: unknown
): string[] {
  return isRmaBranch(fromBranchId, fromType) || isRmaBranch(toBranchId, toType)
    ? ['available', 'rma']
    : ['available'];
}
