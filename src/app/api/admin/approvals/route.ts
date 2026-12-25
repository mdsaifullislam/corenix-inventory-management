import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne, withTransaction } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { requireStaff } from '@/lib/auth';
import { permanentlyDeleteProduct } from '@/lib/delete-requests';
import { revalidateStorefront } from '@/lib/revalidate-storefront';
import {
  ensureApprovalSchema,
  logApprovalEvent,
  parseApprovalPayload,
  applyPartnerPurchaseApproval,
  lockPartnerStock,
  ApprovalError,
} from '@/lib/approvals';
import {
  canApproveRequests,
  canApproveSection,
  canReviewRequest,
  approvalSectionForKind,
  isApprovalExemptAdmin,
  type ApprovalKind,
  type ApprovalSection,
} from '@/lib/approvals-shared';
import { approveStockTransfer, TransferError } from '@/lib/stock-transfer';
import { applyPurchaseOrderStatus } from '@/lib/purchase-orders';

export const dynamic = 'force-dynamic';

// Approvals are split: Purchase Approvals (partner purchases, POs,
// operator change requests) and Transfer Approvals (stock transfers).
// Who can approve a section = Admin / Super Admin, or a role ticked
// that section in Users & Staff RBAC → Menu Access (legacy combined
// Approvals tick grants both). Nobody (except Admin) approves their
// own request.
const SECTION_LABEL: Record<ApprovalSection, string> = {
  purchase: 'Purchase Approvals',
  transfer: 'Transfer Approvals',
};

async function approverOrError(section?: ApprovalSection) {
  const user = await requireStaff();
  if (!user) {
    return { user: null, error: NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 }) };
  }
  if (!canApproveRequests(user, section)) {
    const tick = section ? SECTION_LABEL[section] : 'Purchase Approvals / Transfer Approvals';
    return {
      user: null,
      error: NextResponse.json(
        { success: false, error: `Forbidden: ask Admin to tick ${tick} for your role in Users & Staff RBAC → Menu Access.` },
        { status: 403 }
      ),
    };
  }
  return { user, error: null };
}

export async function GET(req: NextRequest) {
  try {
    const sectionParam = req.nextUrl.searchParams.get('section');
    const section =
      sectionParam === 'purchase' || sectionParam === 'transfer'
        ? (sectionParam as ApprovalSection)
        : undefined;
    const { user, error } = await approverOrError(section);
    if (error || !user) return error;
    await ensureApprovalSchema();

    // Only sections this approver is ticked for are loaded/returned.
    const wantPurchase = (!section || section === 'purchase') && canApproveSection(user, 'purchase');
    const wantTransfer = (!section || section === 'transfer') && canApproveSection(user, 'transfer');
    const historyKinds = [
      ...(wantPurchase ? ['partner_purchase', 'purchase_order', 'purchase_order_receive'] : []),
      ...(wantTransfer ? ['stock_transfer'] : []),
    ];

    const [purchases, purchaseOrders, transfers, requests, history] = await Promise.all([
      wantPurchase ? query<any[]>(
        `SELECT pi.*, b.name AS branch_name, u.name AS requested_by_name, r.name AS requested_by_role
         FROM partner_invoices pi
         LEFT JOIN branches b ON b.id = pi.branch_id
         LEFT JOIN users u ON u.id = COALESCE(pi.approval_requested_by, pi.created_by)
         LEFT JOIN roles r ON r.id = u.role_id
         WHERE pi.type = 'purchase' AND pi.approval_status = 'pending'
         ORDER BY pi.created_at ASC, pi.id ASC`
      ) : Promise.resolve([]),
      wantPurchase ? query<any[]>(
        `SELECT po.*, s.name AS supplier_name, b.name AS branch_name,
                u.name AS requested_by_name, r.name AS requested_by_role
         FROM purchase_orders po
         LEFT JOIN suppliers s ON s.id = po.supplier_id
         LEFT JOIN branches b ON b.id = po.branch_id
         LEFT JOIN users u ON u.id = COALESCE(po.approval_requested_by, po.created_by)
         LEFT JOIN roles r ON r.id = u.role_id
         WHERE po.approval_status = 'pending'
         ORDER BY po.created_at ASC, po.id ASC`
      ) : Promise.resolve([]),
      wantTransfer ? query<any[]>(
        `SELECT st.*, fb.name AS from_branch_name, tb.name AS to_branch_name,
                u.name AS requested_by_name, r.name AS requested_by_role
         FROM stock_transfers st
         LEFT JOIN branches fb ON fb.id = st.from_branch_id
         LEFT JOIN branches tb ON tb.id = st.to_branch_id
         LEFT JOIN users u ON u.id = COALESCE(st.approval_requested_by, st.created_by)
         LEFT JOIN roles r ON r.id = u.role_id
         WHERE st.approval_status = 'pending'
         ORDER BY st.created_at ASC, st.id ASC`
      ) : Promise.resolve([]),
      wantPurchase ? query<any[]>(
        `SELECT cr.*,
                u.name as requester_name, u.email as requester_email,
                r.name as requester_role,
                rev.name as reviewer_name
         FROM change_requests cr
         JOIN users u ON cr.requested_by = u.id
         JOIN roles r ON u.role_id = r.id
         LEFT JOIN users rev ON cr.reviewed_by = rev.id
         ORDER BY cr.created_at DESC`
      ).catch(() => []) : Promise.resolve([]),
      historyKinds.length
        ? query<any[]>(
            `SELECT * FROM approval_events WHERE kind IN (${historyKinds.map(() => '?').join(',')})
             ORDER BY created_at DESC, id DESC LIMIT 100`,
            historyKinds
          ).catch(() => [])
        : Promise.resolve([]),
    ]);

    // Attach lines/items so the approver sees product + qty + location.
    const purchaseIds = (purchases || []).map((x: any) => x.id);
    const poIds = (purchaseOrders || []).map((x: any) => x.id);
    const transferIds = (transfers || []).map((x: any) => x.id);
    const [purchaseLines, poItems, transferItems] = await Promise.all([
      purchaseIds.length
        ? query<any[]>(
            `SELECT * FROM other_house_purchases WHERE invoice_id IN (${purchaseIds.map(() => '?').join(',')}) ORDER BY id`,
            purchaseIds
          )
        : Promise.resolve([]),
      poIds.length
        ? query<any[]>(
            `SELECT poi.*, p.name AS product_name FROM purchase_order_items poi
             LEFT JOIN products p ON p.id = poi.product_id
             WHERE poi.purchase_order_id IN (${poIds.map(() => '?').join(',')}) ORDER BY poi.id`,
            poIds
          )
        : Promise.resolve([]),
      transferIds.length
        ? query<any[]>(
            `SELECT sti.*, p.name AS product_name FROM stock_transfer_items sti
             LEFT JOIN products p ON p.id = sti.product_id
             WHERE sti.transfer_id IN (${transferIds.map(() => '?').join(',')}) ORDER BY sti.id`,
            transferIds
          )
        : Promise.resolve([]),
    ]);
    const group = (rows: any[], key: string) => {
      const map = new Map<number, any[]>();
      for (const row of rows || []) {
        if (!map.has(row[key])) map.set(row[key], []);
        map.get(row[key])!.push(row);
      }
      return map;
    };
    const pl = group(purchaseLines, 'invoice_id');
    const poi = group(poItems, 'purchase_order_id');
    const sti = group(transferItems, 'transfer_id');

    const pending = [
      ...(purchases || []).map((x: any) => ({
        kind: 'partner_purchase' as ApprovalKind,
        id: x.id,
        reference: x.invoice_no,
        title: `Purchase from ${x.house_name}`,
        location: x.branch_name || `Branch ${x.branch_id}`,
        total: Number(x.total_amount || 0),
        requested_by: x.approval_requested_by || x.created_by,
        requested_by_name: x.requested_by_name,
        requested_by_role: x.requested_by_role,
        created_at: x.created_at,
        can_review: canReviewRequest(user, x.approval_requested_by || x.created_by, 'partner_purchase'),
        lines: (pl.get(x.id) || []).map((l: any) => ({
          name: l.product_name, quantity: Number(l.quantity || 1),
          serials: l.serial_number, unit_cost: Number(l.unit_cost || 0),
        })),
      })),
      ...(purchaseOrders || []).map((x: any) => {
        const payload = parseApprovalPayload(x.approval_payload);
        const kind = (x.approval_kind === 'purchase_order_receive'
          ? 'purchase_order_receive'
          : 'purchase_order') as ApprovalKind;
        return {
          kind,
          id: x.id,
          reference: x.po_number,
          title: kind === 'purchase_order_receive'
            ? `Receive PO from ${x.supplier_name || 'supplier'} (${payload.status || 'received'})`
            : `Purchase order to ${x.supplier_name || 'supplier'}`,
          location: x.branch_name || `Branch ${x.branch_id}`,
          total: Number(x.total_amount || 0),
          requested_by: x.approval_requested_by || x.created_by,
          requested_by_name: x.requested_by_name,
          requested_by_role: x.requested_by_role,
          created_at: x.created_at,
          can_review: canReviewRequest(user, x.approval_requested_by || x.created_by, kind),
          lines: (poi.get(x.id) || []).map((l: any) => ({
            name: l.product_name || `Product #${l.product_id}`,
            quantity: Number(l.quantity || 0),
            received_qty: Number(l.received_qty || 0),
            unit_cost: Number(l.unit_cost || 0),
          })),
        };
      }),
      ...(transfers || []).map((x: any) => ({
        kind: 'stock_transfer' as ApprovalKind,
        id: x.id,
        reference: x.transfer_number,
        title: `Transfer ${x.from_branch_name || ''} → ${x.to_branch_name || ''}`,
        location: `${x.from_branch_name || ''} → ${x.to_branch_name || ''}`,
        total: null,
        requested_by: x.approval_requested_by || x.created_by,
        requested_by_name: x.requested_by_name,
        requested_by_role: x.requested_by_role,
        created_at: x.created_at,
        can_review: canReviewRequest(user, x.approval_requested_by || x.created_by, 'stock_transfer'),
        lines: (sti.get(x.id) || []).map((l: any) => {
          let serials: string[] = [];
          try {
            const parsed = typeof l.serials_json === 'string' ? JSON.parse(l.serials_json) : l.serials_json;
            if (Array.isArray(parsed)) serials = parsed;
          } catch { /* ignore */ }
          return {
            name: l.product_name || `Product #${l.product_id}`,
            quantity: Number(l.quantity || 0),
            serials: serials.join(', '),
          };
        }),
      })),
    ].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    return NextResponse.json({
      success: true,
      pending,
      history: history || [],
      requests: requests || [],
      section: section || 'all',
      canApprove: true,
      canApprovePurchase: canApproveSection(user, 'purchase'),
      canApproveTransfer: canApproveSection(user, 'transfer'),
      isAdmin: isApprovalExemptAdmin(user),
    });
  } catch (err: any) {
    console.error('Fetch approvals error:', err);
    return NextResponse.json({ success: false, error: 'Failed to fetch approvals' }, { status: 500 });
  }
}

async function decideRecord(
  user: any,
  kind: ApprovalKind,
  id: number,
  action: 'approve' | 'reject',
  note: string | null
): Promise<{ reference: string; summary: string; location: string; products: any[] }> {
  await ensureApprovalSchema();

  if (kind === 'partner_purchase') {
    const invoice = await queryOne<any>(`SELECT * FROM partner_invoices WHERE id = ?`, [id]);
    if (!invoice) throw new ApprovalError(404, 'Purchase not found.');
    if (!canReviewRequest(user, invoice.approval_requested_by || invoice.created_by, 'partner_purchase')) {
      throw new ApprovalError(403, 'You cannot approve your own request. Ask Admin or another approver.');
    }
    const branch = await queryOne<any>(`SELECT name FROM branches WHERE id = ?`, [invoice.branch_id]);
    const lines = await query<any[]>(
      `SELECT product_name, quantity, serial_number, unit_cost FROM other_house_purchases WHERE invoice_id = ? ORDER BY id`,
      [id]
    );
    const products = (lines || []).map((l: any) => ({
      name: l.product_name, quantity: Number(l.quantity || 1), serials: l.serial_number,
    }));
    const location = branch?.name || `Branch ${invoice.branch_id}`;
    if (action === 'approve') {
      await withTransaction(async (conn) => {
        await lockPartnerStock(conn);
        await applyPartnerPurchaseApproval(conn, id, user, note);
        await logApprovalEvent(conn, {
          kind, recordId: id, reference: invoice.invoice_no, action: 'approved',
          actorId: user.id, actorName: user.name, note,
        });
      });
      revalidateStorefront();
    } else {
      await withTransaction(async (conn) => {
        const [rows] = await conn.query<any[]>(
          `SELECT approval_status FROM partner_invoices WHERE id = ? FOR UPDATE`, [id]
        );
        if (rows?.[0]?.approval_status !== 'pending') {
          throw new ApprovalError(409, 'This purchase is no longer pending.');
        }
        await conn.query(
          `UPDATE partner_invoices SET approval_status = 'rejected', approval_reviewed_by = ?,
             approval_reviewed_at = NOW(), approval_note = ?, updated_at = NOW() WHERE id = ?`,
          [user.id, note, id]
        );
        await logApprovalEvent(conn, {
          kind, recordId: id, reference: invoice.invoice_no, action: 'rejected',
          actorId: user.id, actorName: user.name, note,
        });
      });
    }
    return {
      reference: invoice.invoice_no,
      location,
      products,
      summary: `${action === 'approve' ? 'Approved purchase' : 'Rejected purchase'} ${products.map((x: any) => `${x.name} ×${x.quantity}`).join(', ')} at ${location} from ${invoice.house_name} (${invoice.invoice_no})`,
    };
  }

  if (kind === 'stock_transfer') {
    const transfer = await queryOne<any>(
      `SELECT st.*, fb.name AS from_name, tb.name AS to_name FROM stock_transfers st
       LEFT JOIN branches fb ON fb.id = st.from_branch_id
       LEFT JOIN branches tb ON tb.id = st.to_branch_id WHERE st.id = ?`,
      [id]
    );
    if (!transfer) throw new ApprovalError(404, 'Transfer not found.');
    if (!canReviewRequest(user, transfer.approval_requested_by || transfer.created_by, 'stock_transfer')) {
      throw new ApprovalError(403, 'You cannot approve your own request. Ask Admin or another approver.');
    }
    const items = await query<any[]>(
      `SELECT sti.quantity, sti.serials_json, p.name AS product_name FROM stock_transfer_items sti
       LEFT JOIN products p ON p.id = sti.product_id WHERE sti.transfer_id = ? ORDER BY sti.id`,
      [id]
    );
    const products = (items || []).map((l: any) => ({
      name: l.product_name || 'Product', quantity: Number(l.quantity || 0),
    }));
    const location = `${transfer.from_name || ''} → ${transfer.to_name || ''}`;
    if (action === 'approve') {
      await approveStockTransfer({ transferId: id, reviewerId: user.id, note });
      revalidateStorefront();
    } else {
      const res: any = await query(
        `UPDATE stock_transfers SET status = 'cancelled', approval_status = 'rejected',
           approval_reviewed_by = ?, approval_reviewed_at = NOW(), approval_note = ?
         WHERE id = ? AND approval_status = 'pending'`,
        [user.id, note, id]
      );
      if (!res?.affectedRows) throw new ApprovalError(409, 'This transfer is no longer pending.');
    }
    await logApprovalEvent(null, {
      kind, recordId: id, reference: transfer.transfer_number,
      action: action === 'approve' ? 'approved' : 'rejected',
      actorId: user.id, actorName: user.name, note,
    });
    return {
      reference: transfer.transfer_number,
      location,
      products,
      summary: `${action === 'approve' ? 'Approved transfer' : 'Rejected transfer'} ${products.map((x: any) => `${x.name} ×${x.quantity}`).join(', ')} from ${transfer.from_name} to ${transfer.to_name} (${transfer.transfer_number})`,
    };
  }

  // purchase_order / purchase_order_receive
  const po = await queryOne<any>(
    `SELECT po.*, s.name AS supplier_name, b.name AS branch_name FROM purchase_orders po
     LEFT JOIN suppliers s ON s.id = po.supplier_id
     LEFT JOIN branches b ON b.id = po.branch_id WHERE po.id = ?`,
    [id]
  );
  if (!po) throw new ApprovalError(404, 'Purchase order not found.');
  if (po.approval_status !== 'pending') throw new ApprovalError(409, 'This purchase order is no longer pending.');
  if (!canReviewRequest(user, po.approval_requested_by || po.created_by, kind)) {
    throw new ApprovalError(403, 'You cannot approve your own request. Ask Admin or another approver.');
  }
  const items = await query<any[]>(
    `SELECT poi.quantity, poi.received_qty, poi.unit_cost, p.name AS product_name
     FROM purchase_order_items poi LEFT JOIN products p ON p.id = poi.product_id
     WHERE poi.purchase_order_id = ? ORDER BY poi.id`,
    [id]
  );
  const products = (items || []).map((l: any) => ({
    name: l.product_name || 'Product', quantity: Number(l.quantity || 0),
  }));
  const location = po.branch_name || `Branch ${po.branch_id}`;
  const payload = parseApprovalPayload(po.approval_payload);

  if (action === 'reject') {
    await query(
      `UPDATE purchase_orders
       SET approval_status = 'rejected', approval_reviewed_by = ?, approval_reviewed_at = NOW(),
           approval_note = ?, status = CASE WHEN ? = 'purchase_order' THEN 'cancelled' ELSE status END,
           updated_at = NOW()
       WHERE id = ? AND approval_status = 'pending'`,
      [user.id, note, kind, id]
    );
  } else if (kind === 'purchase_order') {
    await query(
      `UPDATE purchase_orders
       SET approval_status = 'approved', approval_reviewed_by = ?, approval_reviewed_at = NOW(),
           approval_note = ?, status = 'ordered', updated_at = NOW()
       WHERE id = ? AND approval_status = 'pending'`,
      [user.id, note, id]
    );
  } else {
    // Receive: flip approved first, then apply receipt; if applying
    // fails, put it back to pending so nothing is half-approved.
    await query(
      `UPDATE purchase_orders SET approval_status = 'approved', approval_reviewed_by = ?,
         approval_reviewed_at = NOW(), approval_note = ?, updated_at = NOW()
       WHERE id = ? AND approval_status = 'pending'`,
      [user.id, note, id]
    );
    const receipts = new Map<number, number>(
      (payload.receivedItems || []).map((r: any) => [Number(r.itemId), Number(r.receivedQty)])
    );
    const outcome = await applyPurchaseOrderStatus({
      id, status: payload.status || 'received', receipts, userId: user.id, skipApprovalGate: true,
    });
    if ('error' in outcome) {
      await query(
        `UPDATE purchase_orders SET approval_status = 'pending', approval_reviewed_by = NULL,
           approval_reviewed_at = NULL, approval_note = NULL, updated_at = NOW() WHERE id = ?`,
        [id]
      );
      throw new ApprovalError(outcome.code, `${outcome.error} Receive request stays pending.`);
    }
    revalidateStorefront();
  }
  await logApprovalEvent(null, {
    kind, recordId: id, reference: po.po_number,
    action: action === 'approve' ? 'approved' : 'rejected',
    actorId: user.id, actorName: user.name, note,
  });
  return {
    reference: po.po_number,
    location,
    products,
    summary: `${action === 'approve' ? 'Approved' : 'Rejected'} ${kind === 'purchase_order_receive' ? 'PO receive' : 'purchase order'} ${products.map((x: any) => `${x.name} ×${x.quantity}`).join(', ')} at ${location} from ${po.supplier_name || 'supplier'} (${po.po_number})`,
  };
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body) return NextResponse.json({ success: false, error: 'Invalid request body.' }, { status: 400 });
    const { id, action } = body;
    const note = typeof (body.note ?? body.reviewNotes) === 'string'
      ? String(body.note ?? body.reviewNotes).trim() || null
      : null;
    if (!id || !['approve', 'reject'].includes(action)) {
      return NextResponse.json({ success: false, error: 'Valid ID and action (approve/reject) required' }, { status: 400 });
    }
    if (action === 'reject' && !note) {
      return NextResponse.json({ success: false, error: 'Write a reason for rejecting.' }, { status: 400 });
    }

    const { user, error } = await approverOrError();
    if (error || !user) return error;

    // New purchase/transfer/PO approvals.
    if (body.kind) {
      const kind = body.kind as ApprovalKind;
      if (!['partner_purchase', 'purchase_order', 'purchase_order_receive', 'stock_transfer'].includes(kind)) {
        return NextResponse.json({ success: false, error: 'Unknown approval kind.' }, { status: 400 });
      }
      const kindSection = approvalSectionForKind(kind);
      if (!canApproveSection(user, kindSection)) {
        return NextResponse.json(
          { success: false, error: `Forbidden: your role is not ticked for ${SECTION_LABEL[kindSection]}.` },
          { status: 403 }
        );
      }
      const result = await decideRecord(user, kind, Number(id), action, note);
      await logAudit({
        userId: user.id, userName: user.name, roleName: (user as any).role_name,
        module: 'approvals',
        action: `${action}_${kind}`,
        recordId: Number(id),
        newData: {
          summary: result.summary,
          location: result.location,
          products: result.products,
          reference: result.reference,
          decision: action === 'approve' ? 'approved' : 'rejected',
          note,
        },
      });
      return NextResponse.json({
        success: true,
        message: `${result.reference} ${action === 'approve' ? 'approved — stock updated' : 'rejected'}.`,
      });
    }

    // Legacy operator change requests (price/stock/delete) live under
    // Purchase Approvals.
    if (!canApproveSection(user, 'purchase')) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: your role is not ticked for Purchase Approvals.' },
        { status: 403 }
      );
    }
    const cr = await queryOne<any>(`SELECT * FROM change_requests WHERE id = ?`, [id]);
    if (!cr) return NextResponse.json({ success: false, error: 'Request not found' }, { status: 404 });
    if (cr.status !== 'pending') {
      return NextResponse.json({ success: false, error: 'This request is already decided.' }, { status: 409 });
    }
    if (!canReviewRequest(user, cr.requested_by, 'purchase')) {
      return NextResponse.json({ success: false, error: 'You cannot approve your own request.' }, { status: 403 });
    }
    if (cr.action_type === 'product_delete' && (user as any).role_slug !== 'super-admin') {
      return NextResponse.json(
        { success: false, error: 'Only the Super Admin can approve or reject a product deletion.' },
        { status: 403 }
      );
    }
    const newStatus = action === 'approve' ? 'approved' : 'rejected';
    await query(
      `UPDATE change_requests
       SET status = ?, reviewed_by = ?, reviewed_at = NOW(), review_notes = ?
       WHERE id = ? AND status = 'pending'`,
      [newStatus, user.id, note || `Decision: ${newStatus}`, id]
    );
    if (action === 'approve') {
      const newVal = typeof cr.new_value_json === 'string' ? JSON.parse(cr.new_value_json) : cr.new_value_json;
      if (cr.action_type === 'price_update' && newVal.selling_price) {
        await query(`UPDATE products SET selling_price = ? WHERE id = ?`, [newVal.selling_price, cr.record_id]);
      } else if (cr.action_type === 'stock_update' && newVal.quantity && newVal.branch_id) {
        await query(
          `UPDATE inventory SET quantity = ? WHERE product_id = ? AND branch_id = ?`,
          [newVal.quantity, cr.record_id, newVal.branch_id]
        );
      } else if (cr.action_type === 'product_delete') {
        const result = await permanentlyDeleteProduct(cr.record_id, newVal.redirect_to || null);
        if (result === 'blocked') {
          await query(
            `UPDATE change_requests SET review_notes = ? WHERE id = ?`,
            ['Approved, but this product has order/purchase history and cannot be deleted permanently. Archive it instead.', id]
          );
        }
      }
    }
    await logAudit({
      module: 'approvals',
      action: `${action}_change_request`,
      recordId: id,
      newData: { status: newStatus, note },
    });
    return NextResponse.json({ success: true, message: `Change request #${id} has been ${newStatus}.` });
  } catch (err: any) {
    if (err instanceof ApprovalError || err instanceof TransferError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    console.error('Update approval error:', err);
    return NextResponse.json({ success: false, error: err.message || 'Failed to process approval' }, { status: 500 });
  }
}
