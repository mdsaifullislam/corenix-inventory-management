import type { DbConnection } from '@/lib/db';

/**
 * Duplicate-safe inventory row handling.
 *
 * The live (Dec-3) schema has NO unique index on
 * inventory(product_id, branch_id), so a product/branch can have
 * several inventory rows (scripts/dedupe-inventory-rows.sql merges
 * them and adds the unique index). Until that script runs — and as
 * defence in depth after it — every stock read/write must treat the
 * rows as one pool:
 *
 *   - availability is the SUM over all rows (reading one row, or
 *     letting a Map keep only the last row, reports false
 *     out-of-stock while the POS grid, which SUMs, shows stock);
 *   - a deduction waterfalls across rows by id, each UPDATE pinned
 *     to one row id with its own availability guard (a bare
 *     `UPDATE ... WHERE product_id = ? AND branch_id = ?` deducts
 *     the full quantity from EVERY duplicate row);
 *   - increases land on the canonical first row only, and a missing
 *     row is created under the same advisory lock the transfer /
 *     approval-edit paths use, so two transactions cannot both
 *     insert a "first" row for the same product/branch.
 */

export interface InventoryRow {
  id: number;
  product_id: number;
  quantity: number;
  reserved_qty: number;
}

const num = (v: unknown) => Number(v) || 0;

/** Serialize would-be creators of an inventory row (same key shape as
 *  stock-transfer / approval-edits: two-int advisory lock). */
export async function lockInventoryKeys(
  conn: DbConnection,
  keys: { productId: number; branchId: number }[]
): Promise<void> {
  const sorted = [...keys].sort((a, b) => a.productId - b.productId || a.branchId - b.branchId);
  const seen = new Set<string>();
  for (const k of sorted) {
    if (!k.productId || !k.branchId) continue;
    const id = `${k.productId}:${k.branchId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    await conn.query(`SELECT pg_advisory_xact_lock(?, ?)`, [k.productId, k.branchId]);
  }
}

/**
 * Lock every inventory row for the given products at one branch and
 * group them by product (rows in id order). Products with no row are
 * absent from the map. Pass `forInsert` when the caller may create a
 * missing row: the advisory lock is taken first, in product order.
 */
export async function lockInventoryRows(
  conn: DbConnection,
  branchId: number,
  productIds: number[],
  opts?: { forInsert?: boolean }
): Promise<Map<number, InventoryRow[]>> {
  const byProduct = new Map<number, InventoryRow[]>();
  const ids = [...new Set(productIds.filter((n) => Number.isInteger(n) && n > 0))].sort(
    (a, b) => a - b
  );
  if (!ids.length) return byProduct;
  if (opts?.forInsert) {
    await lockInventoryKeys(conn, ids.map((productId) => ({ productId, branchId })));
  }
  const ph = ids.map(() => '?').join(',');
  const [rows] = await conn.query<any[]>(
    `SELECT id, product_id, quantity, reserved_qty FROM inventory
     WHERE branch_id = ? AND product_id IN (${ph})
     ORDER BY product_id, id FOR UPDATE`,
    [branchId, ...ids]
  );
  for (const r of rows || []) {
    const pid = Number(r.product_id);
    const row: InventoryRow = {
      id: Number(r.id),
      product_id: pid,
      quantity: num(r.quantity),
      reserved_qty: num(r.reserved_qty),
    };
    const list = byProduct.get(pid);
    if (list) list.push(row);
    else byProduct.set(pid, [row]);
  }
  return byProduct;
}

/** Sellable units across all duplicate rows: SUM(quantity - reserved). */
export function inventoryAvailable(rows: InventoryRow[] | undefined): number {
  return (rows || []).reduce((s, r) => s + (num(r.quantity) - num(r.reserved_qty)), 0);
}

/**
 * Deduct `qty` sellable units across the (locked) rows, first row
 * first, never touching reserved units and never deducting the same
 * quantity from two rows. Mutates the row snapshots. Returns false
 * (having deducted nothing it could not complete — callers roll the
 * transaction back) when the pool cannot cover `qty`.
 */
export async function deductInventoryRows(
  conn: DbConnection,
  rows: InventoryRow[] | undefined,
  qty: number
): Promise<boolean> {
  let remaining = qty;
  if (remaining <= 0) return true;
  if (inventoryAvailable(rows) < remaining) return false;
  for (const row of rows || []) {
    if (remaining <= 0) break;
    const take = Math.min(Math.max(0, num(row.quantity) - num(row.reserved_qty)), remaining);
    if (take <= 0) continue;
    const [upd] = await conn.query<any>(
      `UPDATE inventory SET quantity = quantity - ?, updated_at = NOW()
       WHERE id = ? AND quantity - COALESCE(reserved_qty, 0) >= ?`,
      [take, row.id, take]
    );
    if (!upd?.affectedRows) return false;
    row.quantity -= take;
    remaining -= take;
  }
  return remaining <= 0;
}

/**
 * Apply a signed quantity/reserved delta to the pool exactly once
 * (admin order status transitions): decreases waterfall across rows
 * floored at zero per row — legacy counters never go negative, and a
 * shortfall is clamped like the old GREATEST(0, ...) update — while
 * increases land on the canonical first row. With no row at all, one
 * is created holding the (floored) increases; the caller must have
 * locked with `forInsert` so that creation cannot duplicate.
 */
export async function applyInventoryDelta(
  conn: DbConnection,
  branchId: number,
  productId: number,
  rows: InventoryRow[] | undefined,
  quantityChange: number,
  reservedChange: number
): Promise<void> {
  const pool = rows || [];
  if (!pool.length) {
    await conn.query(
      `INSERT INTO inventory (product_id, branch_id, quantity, reserved_qty, min_stock_level)
       VALUES (?, ?, ?, ?, 5)`,
      [productId, branchId, Math.max(0, quantityChange), Math.max(0, reservedChange)]
    );
    return;
  }

  const decrease = async (field: 'quantity' | 'reserved_qty', amount: number) => {
    let remaining = amount;
    // Quantity comes off rows holding unreserved units first, so a
    // duplicate row's reserved_qty is not left above its quantity.
    const ordered =
      field === 'quantity'
        ? [...pool].sort(
            (a, b) => num(b.quantity) - num(b.reserved_qty) - (num(a.quantity) - num(a.reserved_qty))
          )
        : pool;
    for (const row of ordered) {
      if (remaining <= 0) break;
      const take = Math.min(Math.max(0, num(row[field])), remaining);
      if (take <= 0) continue;
      await conn.query(
        `UPDATE inventory SET ${field} = GREATEST(0, ${field} - ?), updated_at = NOW()
         WHERE id = ?`,
        [take, row.id]
      );
      row[field] -= take;
      remaining -= take;
    }
    // Any remainder is legacy counter drift; clamped, as before.
  };

  if (quantityChange < 0) await decrease('quantity', -quantityChange);
  if (reservedChange < 0) await decrease('reserved_qty', -reservedChange);

  const qUp = Math.max(0, quantityChange);
  const rUp = Math.max(0, reservedChange);
  if (qUp > 0 || rUp > 0) {
    await conn.query(
      `UPDATE inventory
       SET quantity = quantity + ?, reserved_qty = COALESCE(reserved_qty, 0) + ?, updated_at = NOW()
       WHERE id = ?`,
      [qUp, rUp, pool[0].id]
    );
    pool[0].quantity += qUp;
    pool[0].reserved_qty += rUp;
  }
}
