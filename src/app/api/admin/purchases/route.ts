import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne, withTransaction } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { getCurrentUser, canManagePurchases, canPurchaseProducts } from '@/lib/auth';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import { purchaseUpdatesInventory } from '@/lib/inventory-sync-shared';

// Always read fresh DB state (invoices change outside the app too, e.g. SQL scripts).
export const dynamic = 'force-dynamic';

// Distributor purchase orders. Permission intent (src/lib/permissions.ts):
// canPurchaseProducts (incl. Store/Shop Managers, branch-locked) may view
// and create POs; canManagePurchases (Accounts/Admin/HR/Purchase Mgr) owns
// status changes — including receiving.
//
// Receiving follows the inventory-sync rule: a SYNCED product's inventory
// number changes automatically (branch quantity added); a NOT-synced
// product's stock number is custom/manual, so receiving records the
// received quantity on the PO line only and leaves inventory untouched.
//
// Status values are the DB check constraint's (Dec-3 dump):
// draft, requested, approved, ordered, received, partial, cancelled.
// (The UI previously sent 'partially_received', which the constraint
// rejects — every Partially Received update failed.)
const TRANSITIONS: Record<string, string[]> = {
  draft: ['requested', 'cancelled'],
  requested: ['approved', 'cancelled'],
  approved: ['ordered', 'cancelled'],
  ordered: ['partial', 'received', 'cancelled'],
  // No cancel from partial: some stock is already in inventory, cancelling
  // would orphan it. Receive the remainder (or leave it partial) instead.
  partial: ['received'],
  received: [],
  cancelled: [],
};

const money = (v: any) => Math.round(Number(v) * 100) / 100;

type PoItem = { productId: number; quantity: number; unitCost: number };

function parseItems(raw: any): { items: PoItem[] } | { error: string } {
  if (raw == null) return { items: [] };
  if (!Array.isArray(raw)) return { error: 'Items must be a list.' };
  const items: PoItem[] = [];
  for (const it of raw) {
    const productId = Number(it?.productId ?? it?.product_id);
    const quantity = Number(it?.quantity);
    const unitCost = Number(it?.unitCost ?? it?.unit_cost);
    if (!Number.isInteger(productId) || productId <= 0) return { error: 'Every PO item needs a product.' };
    if (!Number.isInteger(quantity) || quantity <= 0) return { error: 'Every PO item needs a whole-number quantity of at least 1.' };
    if (!Number.isFinite(unitCost) || unitCost <= 0) return { error: 'Every PO item needs a unit cost above 0.' };
    items.push({ productId, quantity, unitCost: money(unitCost) });
  }
  return { items };
}

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (!canPurchaseProducts(user)) {
      return NextResponse.json({ success: false, error: 'Forbidden: You do not have permission to access purchases' }, { status: 403 });
    }

    const pos = await query<any[]>(
      `SELECT po.*,
              s.name as supplier_name, s.code as supplier_code, s.contact_person, s.phone as supplier_phone,
              b.name as branch_name, b.code as branch_code,
              COALESCE(i.item_count, 0)::int AS item_count,
              COALESCE(i.ordered_qty, 0)::int AS ordered_qty,
              COALESCE(i.received_qty, 0)::int AS received_qty
       FROM purchase_orders po
       JOIN suppliers s ON po.supplier_id = s.id
       JOIN branches b ON po.branch_id = b.id
       LEFT JOIN (
         SELECT purchase_order_id, COUNT(*) AS item_count,
                SUM(quantity) AS ordered_qty, SUM(COALESCE(received_qty, 0)) AS received_qty
         FROM purchase_order_items GROUP BY purchase_order_id
       ) i ON i.purchase_order_id = po.id
       ORDER BY po.created_at DESC, po.id DESC`
    );

    const suppliers = await query<any[]>(`SELECT id, name, code, payment_terms FROM suppliers WHERE is_active = 1 ORDER BY name ASC`);
    const branches = await query<any[]>(`SELECT id, name, code FROM branches WHERE is_active = 1 ORDER BY name ASC`);

    return NextResponse.json({ success: true, purchaseOrders: pos || [], suppliers: suppliers || [], branches: branches || [] });
  } catch (error: any) {
    console.error('Fetch purchases error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch purchases' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (!canPurchaseProducts(user)) {
      return NextResponse.json({ success: false, error: 'Forbidden: You do not have permission to create purchases' }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    if (!body) return NextResponse.json({ success: false, error: 'Invalid request body.' }, { status: 400 });
    let { supplierId, branchId, totalAmount, paidAmount = 0, transportCost = 0, otherCost = 0, notes } = body;

    // If Store Manager, lock branch to their assigned branch
    if (!canManagePurchases(user) && user.branch_id) {
      branchId = user.branch_id;
    }
    supplierId = Number(supplierId);
    branchId = Number(branchId);
    if (!Number.isInteger(supplierId) || supplierId <= 0 || !Number.isInteger(branchId) || branchId <= 0) {
      return NextResponse.json({ success: false, error: 'Supplier and Branch are required.' }, { status: 400 });
    }

    const parsed = parseItems(body.items);
    if ('error' in parsed) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 });
    const items = parsed.items;

    // With line items the total is computed here from qty × unit cost —
    // the client's totalAmount is ignored. Without items this stays a
    // lump-sum PO and the entered total is validated as-is.
    const total = items.length
      ? money(items.reduce((s, it) => s + it.quantity * it.unitCost, 0))
      : money(totalAmount);
    const paid = money(paidAmount || 0);
    const transport = money(transportCost || 0);
    const other = money(otherCost || 0);
    if (!Number.isFinite(total) || total <= 0) {
      return NextResponse.json({ success: false, error: 'Total Amount must be above 0.' }, { status: 400 });
    }
    if (![paid, transport, other].every((n) => Number.isFinite(n) && n >= 0)) {
      return NextResponse.json({ success: false, error: 'Paid amount and costs cannot be negative.' }, { status: 400 });
    }
    if (paid > total + transport + other + 0.001) {
      return NextResponse.json({ success: false, error: 'Paid amount exceeds the PO total (including transport/other costs).' }, { status: 400 });
    }

    const supplier = await queryOne<any>(`SELECT id, is_active FROM suppliers WHERE id = ?`, [supplierId]);
    if (!supplier) return NextResponse.json({ success: false, error: 'Supplier not found.' }, { status: 404 });
    if (Number(supplier.is_active) !== 1) return NextResponse.json({ success: false, error: 'That supplier is inactive.' }, { status: 400 });
    const branch = await queryOne<any>(`SELECT id, is_active FROM branches WHERE id = ?`, [branchId]);
    if (!branch) return NextResponse.json({ success: false, error: 'Branch not found.' }, { status: 404 });
    if (Number(branch.is_active) !== 1) return NextResponse.json({ success: false, error: 'That branch is inactive.' }, { status: 400 });

    if (items.length) {
      const ids = [...new Set(items.map((it) => it.productId))];
      const found = await query<any[]>(`SELECT id FROM products WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
      if ((found || []).length !== ids.length) {
        return NextResponse.json({ success: false, error: 'One of the PO items is not a known product.' }, { status: 400 });
      }
    }

    // po_number is UNIQUE — retry instead of failing on a random collision.
    let poNumber = '';
    for (let i = 0; i < 20; i++) {
      const candidate = `PO-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
      const exists = await queryOne<any>(`SELECT id FROM purchase_orders WHERE po_number = ?`, [candidate]);
      if (!exists) { poNumber = candidate; break; }
    }
    if (!poNumber) poNumber = `PO-${new Date().getFullYear()}-${Date.now() % 100000}`;

    const newId = await withTransaction(async (conn) => {
      const [result]: any = await conn.query(
        `INSERT INTO purchase_orders (
          po_number, supplier_id, branch_id, status, total_amount, paid_amount,
          transport_cost, other_cost, notes, created_by
        ) VALUES (?, ?, ?, 'ordered', ?, ?, ?, ?, ?, ?)`,
        [poNumber, supplierId, branchId, total, paid, transport, other,
         typeof notes === 'string' && notes.trim() ? notes.trim() : null, user.id]
      );
      const id = result.insertId;
      for (const it of items) {
        await conn.query(
          `INSERT INTO purchase_order_items (purchase_order_id, product_id, quantity, received_qty, unit_cost, total_cost)
           VALUES (?, ?, ?, 0, ?, ?)`,
          [id, it.productId, it.quantity, it.unitCost, money(it.quantity * it.unitCost)]
        );
      }
      return id;
    });

    await logAudit({
      module: 'purchases',
      action: 'create_purchase_order',
      recordId: newId,
      newData: { poNumber, supplierId, totalAmount: total, itemCount: items.length, createdBy: user.id },
    });

    return NextResponse.json({ success: true, message: 'Purchase Order created', poNumber, id: newId, totalAmount: total });
  } catch (error: any) {
    console.error('Create purchase order error:', error);
    return NextResponse.json({ success: false, error: 'Failed to create purchase order' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (!canManagePurchases(user)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Only Accounts Manager, Admin, and HR can manage purchase orders' }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    if (!body) return NextResponse.json({ success: false, error: 'Invalid request body.' }, { status: 400 });
    const id = Number(body.id);
    // Accept the old UI spelling, store the constraint's value.
    const status = body.status === 'partially_received' ? 'partial' : body.status;
    if (!Number.isInteger(id) || id <= 0 || !status) {
      return NextResponse.json({ success: false, error: 'ID and status required' }, { status: 400 });
    }
    if (!(status in TRANSITIONS)) {
      return NextResponse.json({ success: false, error: `Unknown PO status "${status}".` }, { status: 400 });
    }

    // Optional per-item receipts for a partial delivery:
    // [{ itemId, receivedQty }] — receivedQty is the CUMULATIVE received
    // quantity for that line. Only the increase over what was already
    // received is added to stock, so re-sending the same numbers is safe.
    const receipts = new Map<number, number>();
    if (body.receivedItems != null) {
      if (!Array.isArray(body.receivedItems)) {
        return NextResponse.json({ success: false, error: 'receivedItems must be a list.' }, { status: 400 });
      }
      for (const r of body.receivedItems) {
        const itemId = Number(r?.itemId ?? r?.id);
        const qty = Number(r?.receivedQty ?? r?.received_qty);
        if (!Number.isInteger(itemId) || itemId <= 0 || !Number.isInteger(qty) || qty < 0) {
          return NextResponse.json({ success: false, error: 'Each received item needs an itemId and a whole-number receivedQty.' }, { status: 400 });
        }
        receipts.set(itemId, qty);
      }
    }
    if (receipts.size && status !== 'partial' && status !== 'received') {
      return NextResponse.json({ success: false, error: 'Received quantities only apply when marking a PO partial or received.' }, { status: 400 });
    }

    // Column missing/uncreatable => treat every product as not synced
    // (custom stock): receiving must not auto-change a stock number we
    // cannot verify is synced.
    const syncColumnReady = (status === 'partial' || status === 'received')
      ? await ensureInventorySyncColumn()
      : false;

    const outcome = await withTransaction(async (conn) => {
      const [rows]: any = await conn.query(`SELECT * FROM purchase_orders WHERE id = ? FOR UPDATE`, [id]);
      const po = rows?.[0];
      if (!po) return { error: 'Purchase order not found.', code: 404 };
      const from = po.status === 'partially_received' ? 'partial' : po.status;
      if (from === status && !receipts.size) return { error: `PO is already ${status}.`, code: 409 };
      if (from !== status && !(TRANSITIONS[from] || []).includes(status)) {
        return { error: `A PO cannot go from ${from} to ${status}.`, code: 409 };
      }

      let unitsReceived = 0;
      let customStockUnits = 0;
      if (status === 'partial' || status === 'received') {
        const [items]: any = await conn.query(
          syncColumnReady
            ? `SELECT poi.*, p.sync_with_inventory FROM purchase_order_items poi
               LEFT JOIN products p ON p.id = poi.product_id
               WHERE poi.purchase_order_id = ? ORDER BY poi.id ASC FOR UPDATE OF poi`
            : `SELECT poi.*, FALSE AS sync_with_inventory FROM purchase_order_items poi
               WHERE poi.purchase_order_id = ? ORDER BY poi.id ASC FOR UPDATE OF poi`,
          [id]
        );
        const known = new Set((items || []).map((it: any) => it.id));
        for (const itemId of receipts.keys()) {
          if (!known.has(itemId)) return { error: 'A received item does not belong to this PO.', code: 400 };
        }
        // Validate every line before touching stock: returning an error
        // from inside the transaction would still commit earlier writes.
        const plan: { it: any; target: number; delta: number }[] = [];
        for (const it of items || []) {
          const already = Number(it.received_qty || 0);
          // 'received' with no explicit quantities = receive everything left.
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
          if (!purchaseUpdatesInventory(it.sync_with_inventory)) {
            // Not synced: custom stock number — receiving records the
            // quantity on the PO line only, inventory stays as set
            // manually in the product edit Inventory tab.
            customStockUnits += delta;
            continue;
          }
          // Synced: inventory number changes automatically. Lock +
          // update/insert (no unique index on product_id+branch_id in
          // this schema, so no ON CONFLICT upsert).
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
            [it.product_id, po.branch_id, delta, id, it.unit_cost, `Received on ${po.po_number}`, user.id]
          );
          unitsReceived += delta;
        }
      }

      await conn.query(
        `UPDATE purchase_orders SET status = ?, updated_at = NOW() WHERE id = ?`, [status, id]
      );
      return { from, unitsReceived, customStockUnits };
    });

    if ('error' in outcome) {
      return NextResponse.json({ success: false, error: outcome.error }, { status: outcome.code });
    }

    await logAudit({
      module: 'purchases', action: 'update_po_status', recordId: id,
      newData: { from: outcome.from, status, unitsReceived: outcome.unitsReceived, customStockUnits: outcome.customStockUnits, updatedBy: user.id },
    });

    const stockNote = [
      outcome.unitsReceived ? `${outcome.unitsReceived} unit(s) added to inventory (synced)` : '',
      outcome.customStockUnits ? `${outcome.customStockUnits} unit(s) received, custom stock number unchanged (not synced)` : '',
    ].filter(Boolean).join('; ');
    return NextResponse.json({
      success: true,
      message: stockNote ? `PO marked ${status} — ${stockNote}` : 'PO status updated',
      unitsReceived: outcome.unitsReceived,
      customStockUnits: outcome.customStockUnits,
    });
  } catch (error: any) {
    console.error('Update purchase error:', error);
    return NextResponse.json({ success: false, error: 'Failed to update PO' }, { status: 500 });
  }
}
