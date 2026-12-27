import { NextRequest, NextResponse } from 'next/server';
import { isFeatureEnabled } from '@/lib/feature-guard';
import { query, queryOne, withTransaction } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { revalidateStorefront } from '@/lib/revalidate-storefront';
import { getCurrentUser, canManagePurchases, canPurchaseProducts } from '@/lib/auth';
import { ensureApprovalSchema, logApprovalEvent, needsApproval } from '@/lib/approvals';
import { applyPurchaseOrderStatus, PO_TRANSITIONS } from '@/lib/purchase-orders';
import { query as dbQuery } from '@/lib/db';

// Always read fresh DB state (invoices change outside the app too, e.g. SQL scripts).
export const dynamic = 'force-dynamic';

// Distributor purchase orders. Permission intent (src/lib/permissions.ts):
// canPurchaseProducts (incl. Store/Shop Managers, branch-locked) may view
// and create POs; canManagePurchases (Accounts/Admin/HR/Purchase Mgr) owns
// status changes — including receiving.
//
// Receiving ALWAYS updates internal inventory for the received delta
// (branch quantity added + transaction) when the line has a product,
// regardless of the product's sync toggle — sync only controls website
// display.
//
// Status values are the DB check constraint's (Dec-3 dump):
// draft, requested, approved, ordered, received, partial, cancelled.
// (The UI previously sent 'partially_received', which the constraint
// rejects — every Partially Received update failed.)
const TRANSITIONS = PO_TRANSITIONS;

const money = (v: any) => Math.round(Number(v) * 100) / 100;

// Audit context: branch/location + product names/qty, so the audit
// trail shows where a purchase landed and what was bought.
async function poAuditContext(poId: number) {
  const po = await queryOne<any>(
    `SELECT po.po_number, s.name AS supplier_name, b.name AS branch_name
     FROM purchase_orders po
     LEFT JOIN suppliers s ON s.id = po.supplier_id
     LEFT JOIN branches b ON b.id = po.branch_id WHERE po.id = ?`,
    [poId]
  );
  const items = await query<any[]>(
    `SELECT poi.quantity, poi.received_qty, p.name AS product_name
     FROM purchase_order_items poi LEFT JOIN products p ON p.id = poi.product_id
     WHERE poi.purchase_order_id = ? ORDER BY poi.id`,
    [poId]
  );
  const products = (items || []).map((l: any) => ({
    name: l.product_name || 'Product', quantity: Number(l.quantity || 0),
    receivedQty: Number(l.received_qty || 0),
  }));
  return {
    poNumber: po?.po_number,
    supplierName: po?.supplier_name,
    location: po?.branch_name,
    products,
    productSummary: products.length
      ? products.map((x: any) => `${x.name} ×${x.quantity}`).join(', ')
      : 'lump-sum PO (no line items)',
  };
}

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

    await ensureApprovalSchema();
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

    await ensureApprovalSchema();
    const pendingApproval = needsApproval(user) && (await isFeatureEnabled('approvals')); // approvals toggle off: apply immediately
    const newId = await withTransaction(async (conn) => {
      const [result]: any = pendingApproval
        ? await conn.query(
            `INSERT INTO purchase_orders (
              po_number, supplier_id, branch_id, status, total_amount, paid_amount,
              transport_cost, other_cost, notes, created_by,
              approval_status, approval_kind, approval_requested_by
            ) VALUES (?, ?, ?, 'requested', ?, ?, ?, ?, ?, ?, 'pending', 'purchase_order', ?)`,
            [poNumber, supplierId, branchId, total, paid, transport, other,
             typeof notes === 'string' && notes.trim() ? notes.trim() : null, user.id, user.id]
          )
        : await conn.query(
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

    const auditCtx = await poAuditContext(newId);
    await logAudit({
      module: 'purchases',
      action: pendingApproval ? 'create_purchase_order_approval_requested' : 'create_purchase_order',
      recordId: newId,
      newData: {
        summary: `${pendingApproval ? 'Purchase order waiting approval' : 'Purchase order'} ${auditCtx.productSummary} at ${auditCtx.location} from ${auditCtx.supplierName} (${poNumber})`,
        location: auditCtx.location,
        products: auditCtx.products,
        poNumber, supplierId, supplierName: auditCtx.supplierName,
        totalAmount: total, itemCount: items.length, createdBy: user.id,
        approvalStatus: pendingApproval ? 'pending' : 'approved',
      },
    });

    await logApprovalEvent(null, {
      kind: 'purchase_order', recordId: newId, reference: poNumber,
      action: pendingApproval ? 'requested' : 'auto_approved',
      actorId: user.id, actorName: user.name,
    });
    return NextResponse.json({
      success: true,
      message: pendingApproval
        ? `Purchase Order ${poNumber} saved — waiting for admin approval`
        : 'Purchase Order created',
      poNumber, id: newId, totalAmount: total, approvalStatus: pendingApproval ? 'pending' : 'approved',
    });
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

    await ensureApprovalSchema();
    // Non-admin receiving stock needs approval first: save the receive
    // request on the PO, add nothing to inventory until approved.
    if (needsApproval(user) && (await isFeatureEnabled('approvals')) && (status === 'partial' || status === 'received')) {
      const po = await queryOne<any>(`SELECT * FROM purchase_orders WHERE id = ?`, [id]);
      if (!po) return NextResponse.json({ success: false, error: 'Purchase order not found.' }, { status: 404 });
      if (po.approval_status === 'pending') {
        return NextResponse.json({ success: false, error: 'This purchase order is already waiting for approval.' }, { status: 409 });
      }
      if (po.approval_status === 'rejected') {
        return NextResponse.json({ success: false, error: 'This purchase order was rejected.' }, { status: 409 });
      }
      const from = po.status === 'partially_received' ? 'partial' : po.status;
      if (from !== status && !(TRANSITIONS[from] || []).includes(status)) {
        return NextResponse.json({ success: false, error: `A PO cannot go from ${from} to ${status}.` }, { status: 409 });
      }
      await dbQuery(
        `UPDATE purchase_orders
         SET approval_status = 'pending', approval_kind = 'purchase_order_receive',
             approval_requested_by = ?, approval_reviewed_by = NULL,
             approval_reviewed_at = NULL, approval_note = NULL, approval_payload = ?,
             updated_at = NOW()
         WHERE id = ?`,
        [user.id, JSON.stringify({ status, receivedItems: [...receipts].map(([itemId, receivedQty]) => ({ itemId, receivedQty })) }), id]
      );
      await logApprovalEvent(null, {
        kind: 'purchase_order_receive', recordId: id, reference: po.po_number,
        action: 'requested', actorId: user.id, actorName: user.name,
      });
      const auditCtx = await poAuditContext(id);
      await logAudit({
        module: 'purchases', action: 'po_receive_approval_requested', recordId: id,
        newData: {
          summary: `PO receive waiting approval ${auditCtx.productSummary} at ${auditCtx.location} from ${auditCtx.supplierName} (${po.po_number})`,
          location: auditCtx.location, products: auditCtx.products,
          poNumber: po.po_number, requestedStatus: status, requestedBy: user.id,
        },
      });
      return NextResponse.json({
        success: true,
        message: `Receive request for ${po.po_number} saved — waiting for admin approval. Stock will be added after approval.`,
        approvalStatus: 'pending', unitsReceived: 0,
      });
    }
    if (needsApproval(user) && (await isFeatureEnabled('approvals')) && status !== 'cancelled') {
      return NextResponse.json(
        { success: false, error: 'Only Admin can change a purchase order status directly. Receiving sends an approval request.' },
        { status: 403 }
      );
    }

    const outcome = await applyPurchaseOrderStatus({ id, status, receipts, userId: user.id });

    if ('error' in outcome) {
      return NextResponse.json({ success: false, error: outcome.error }, { status: outcome.code });
    }

    const auditCtx = await poAuditContext(id);
    await logAudit({
      module: 'purchases', action: 'update_po_status', recordId: id,
      newData: {
        summary: `PO ${status} ${auditCtx.productSummary} at ${auditCtx.location} from ${auditCtx.supplierName} (${auditCtx.poNumber})`,
        location: auditCtx.location, products: auditCtx.products,
        poNumber: auditCtx.poNumber, from: outcome.from, status,
        unitsReceived: outcome.unitsReceived, updatedBy: user.id,
      },
    });

    if (outcome.unitsReceived) revalidateStorefront();
    const stockNote = outcome.unitsReceived
      ? `${outcome.unitsReceived} unit(s) added to stock` : '';
    return NextResponse.json({
      success: true,
      message: stockNote ? `PO marked ${status} — ${stockNote}` : 'PO status updated',
      unitsReceived: outcome.unitsReceived,
    });
  } catch (error: any) {
    console.error('Update purchase error:', error);
    return NextResponse.json({ success: false, error: 'Failed to update PO' }, { status: 500 });
  }
}
