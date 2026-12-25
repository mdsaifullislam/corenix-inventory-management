import { withTransaction } from '@/lib/db';

// Distributor PO status machine + receiving. Receiving ALWAYS updates
// internal inventory for the received delta (branch quantity +
// transaction) when the line has a product, regardless of the
// product's sync toggle — sync only controls website display.
// Status values are the DB check constraint's (Dec-3 dump).
export const PO_TRANSITIONS: Record<string, string[]> = {
  draft: ['requested', 'cancelled'],
  requested: ['approved', 'cancelled'],
  approved: ['ordered', 'cancelled'],
  ordered: ['partial', 'received', 'cancelled'],
  // No cancel from partial: some stock is already in inventory.
  partial: ['received'],
  received: [],
  cancelled: [],
};

export type PoStatusOutcome =
  | { error: string; code: number }
  | { from: string; unitsReceived: number; poNumber: string };

/**
 * Apply a PO status change (incl. receiving stock) atomically.
 * receipts: itemId -> CUMULATIVE received qty; only the increase is
 * added to stock, so re-sending the same numbers is safe. A PO whose
 * approval_status is 'pending' cannot change status here — approval
 * flips it first (approvals route), then calls this for receives.
 */
export async function applyPurchaseOrderStatus(opts: {
  id: number;
  status: string;
  receipts?: Map<number, number>;
  userId: number;
  /** Approvals route: PO already flipped approved in same flow. */
  skipApprovalGate?: boolean;
}): Promise<PoStatusOutcome> {
  const { id, status, userId } = opts;
  const receipts = opts.receipts || new Map<number, number>();
  return withTransaction(async (conn) => {
    const [rows]: any = await conn.query(`SELECT * FROM purchase_orders WHERE id = ? FOR UPDATE`, [id]);
    const po = rows?.[0];
    if (!po) return { error: 'Purchase order not found.', code: 404 };
    if (!opts.skipApprovalGate && po.approval_status === 'pending') {
      return { error: 'This purchase order is waiting for approval. Approve it in Admin → Approvals → Purchase Approvals first.', code: 409 };
    }
    if (po.approval_status === 'rejected') {
      return { error: 'This purchase order was rejected and cannot be changed.', code: 409 };
    }
    const from = po.status === 'partially_received' ? 'partial' : po.status;
    if (from === status && !receipts.size) return { error: `PO is already ${status}.`, code: 409 };
    if (from !== status && !(PO_TRANSITIONS[from] || []).includes(status)) {
      return { error: `A PO cannot go from ${from} to ${status}.`, code: 409 };
    }

    let unitsReceived = 0;
    if (status === 'partial' || status === 'received') {
      const [items]: any = await conn.query(
        `SELECT poi.* FROM purchase_order_items poi
         WHERE poi.purchase_order_id = ? ORDER BY poi.id ASC FOR UPDATE OF poi`,
        [id]
      );
      const known = new Set((items || []).map((it: any) => it.id));
      for (const itemId of receipts.keys()) {
        if (!known.has(itemId)) return { error: 'A received item does not belong to this PO.', code: 400 };
      }
      const plan: { it: any; target: number; delta: number }[] = [];
      for (const it of items || []) {
        const already = Number(it.received_qty || 0);
        const target = receipts.has(it.id)
          ? receipts.get(it.id)!
          : status === 'received' ? Number(it.quantity) : already;
        if (target > Number(it.quantity)) {
          return { error: `Received quantity exceeds the ordered quantity on PO item ${it.id}.`, code: 400 };
        }
        if (target < already) {
          return { error: 'Received quantity cannot go down — those units were already received.', code: 400 };
        }
        plan.push({ it, target, delta: target - already });
      }
      if (status === 'received' && plan.some((p) => p.target < Number(p.it.quantity))) {
        return { error: 'Some items are not fully received — mark the PO partial instead.', code: 400 };
      }
      for (const { it, target, delta } of plan) {
        if (delta <= 0) continue;
        await conn.query(`UPDATE purchase_order_items SET received_qty = ? WHERE id = ?`, [target, it.id]);
        if (!it.product_id) continue;
        const [invRows]: any = await conn.query(
          `SELECT id FROM inventory WHERE product_id = ? AND branch_id = ? ORDER BY id FOR UPDATE`,
          [it.product_id, po.branch_id]
        );
        if (invRows.length) {
          await conn.query(
            `UPDATE inventory SET quantity = quantity + ?, updated_at = NOW() WHERE id = ?`,
            [delta, invRows[0].id]
          );
        } else {
          await conn.query(
            `INSERT INTO inventory (product_id, branch_id, quantity, reserved_qty, min_stock_level) VALUES (?, ?, ?, 0, 5)`,
            [it.product_id, po.branch_id, delta]
          );
        }
        await conn.query(
          `INSERT INTO inventory_transactions (product_id, branch_id, transaction_type, quantity, reference_type, reference_id, unit_cost, notes, created_by)
           VALUES (?, ?, 'purchase_receipt', ?, 'purchase_order', ?, ?, ?, ?)`,
          [it.product_id, po.branch_id, delta, id, it.unit_cost, `Received on ${po.po_number}`, userId]
        );
        unitsReceived += delta;
      }
    }

    await conn.query(`UPDATE purchase_orders SET status = ?, updated_at = NOW() WHERE id = ?`, [status, id]);
    return { from, unitsReceived, poNumber: po.po_number };
  });
}
