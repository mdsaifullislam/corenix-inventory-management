import { NextRequest, NextResponse } from 'next/server';
import { isFeatureEnabled } from '@/lib/feature-guard';
import { query } from '@/lib/db';
import { requireStaff } from '@/lib/auth';
import { createStockTransfer, TransferError } from '@/lib/stock-transfer';
import { logAudit } from '@/lib/audit';
import { ensureApprovalSchema, logApprovalEvent, needsApproval } from '@/lib/approvals';
import { query as dbQuery } from '@/lib/db';

// Staff-session guard. requireStaff() only returns a user for a valid,
// DB-verified staff token (anonymous and customer sessions get null), so
// this in-route check does not rely on middleware alone.
async function staffAuthError(): Promise<NextResponse | null> {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status');
    const fromBranch = searchParams.get('from_branch');
    const toBranch = searchParams.get('to_branch');
    const search = searchParams.get('search') || '';

    let sql = `
      SELECT st.*,
             fb.name as from_branch_name, fb.code as from_branch_code,
             tb.name as to_branch_name, tb.code as to_branch_code,
             u.name as created_by_name,
             (SELECT COUNT(*) FROM stock_transfer_items WHERE transfer_id = st.id) as item_count,
             (SELECT COALESCE(SUM(quantity), 0) FROM stock_transfer_items WHERE transfer_id = st.id) as total_quantity
      FROM stock_transfers st
      LEFT JOIN branches fb ON st.from_branch_id = fb.id
      LEFT JOIN branches tb ON st.to_branch_id = tb.id
      LEFT JOIN users u ON st.created_by = u.id
      WHERE 1=1
    `;
    const params: any[] = [];

    if (status && status !== 'all') {
      sql += ` AND st.status = ?`;
      params.push(status);
    }

    if (fromBranch && fromBranch !== 'all') {
      sql += ` AND st.from_branch_id = ?`;
      params.push(Number(fromBranch));
    }

    if (toBranch && toBranch !== 'all') {
      sql += ` AND st.to_branch_id = ?`;
      params.push(Number(toBranch));
    }

    if (search.trim()) {
      sql += ` AND (st.transfer_number LIKE ? OR st.notes LIKE ?)`;
      params.push(`%${search.trim()}%`, `%${search.trim()}%`);
    }

    sql += ` ORDER BY st.created_at DESC LIMIT 100`;

    await ensureApprovalSchema();
    const transfers = await query<any[]>(sql, params);

    // Fetch items with products for all returned transfers
    const transferIds = transfers.map((t) => t.id);
    let itemsByTransfer: Record<number, any[]> = {};

    if (transferIds.length > 0) {
      const items = await query<any[]>(
        `SELECT sti.*, p.name as product_name, p.sku, p.selling_price, p.purchase_cost,
                (SELECT image_url FROM product_images WHERE product_id = p.id LIMIT 1) as image
         FROM stock_transfer_items sti
         JOIN products p ON sti.product_id = p.id
         WHERE sti.transfer_id IN (${transferIds.map(() => '?').join(',')})`,
        transferIds
      );

      for (const item of items) {
        if (!itemsByTransfer[item.transfer_id]) {
          itemsByTransfer[item.transfer_id] = [];
        }
        let parsedSerials: string[] = [];
        if (item.serials_json) {
          try {
            parsedSerials = typeof item.serials_json === 'string' ? JSON.parse(item.serials_json) : item.serials_json;
          } catch (e) {}
        }
        itemsByTransfer[item.transfer_id].push({
          ...item,
          serials: parsedSerials,
        });
      }
    }

    const enhanced = transfers.map((t) => ({
      ...t,
      items: itemsByTransfer[t.id] || [],
    }));

    return NextResponse.json({ success: true, transfers: enhanced });
  } catch (error: any) {
    console.error('Fetch transfers error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Failed to fetch transfers' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireStaff();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const body = await req.json();
    const { from_branch_id, to_branch_id, items, notes, status = 'received' } = body;
    await ensureApprovalSchema();
    const pendingApproval = needsApproval(user) && (await isFeatureEnabled('approvals')); // approvals toggle off: apply immediately

    // Atomic: aggregated lines, locked source/destination rows,
    // availability re-checked under lock, deduct + credit + serials
    // in one transaction (see src/lib/stock-transfer.ts).
    const result = await createStockTransfer({
      fromBranchId: Number(from_branch_id),
      toBranchId: Number(to_branch_id),
      items,
      notes: notes || null,
      status,
      userId: user.id,
      approvalPending: pendingApproval,
    });

    const productIds = [...new Set((items || []).map((it: any) => Number(it.product_id)).filter(Boolean))];
    const productRows = productIds.length
      ? await dbQuery<any[]>(`SELECT id, name FROM products WHERE id IN (${productIds.map(() => '?').join(',')})`, productIds)
      : [];
    const productName = new Map((productRows || []).map((r: any) => [Number(r.id), r.name]));
    const products = (items || []).map((it: any) => ({
      name: productName.get(Number(it.product_id)) || `Product #${it.product_id}`,
      quantity: Number(it.quantity || 0),
      serials: it.serial_numbers || it.serials || [],
    }));
    await logApprovalEvent(null, {
      kind: 'stock_transfer', recordId: result.transferId, reference: result.transferNumber,
      action: pendingApproval ? 'requested' : 'auto_approved', actorId: user.id, actorName: user.name,
    });
    await logAudit({
      userId: user.id,
      userName: user.name || 'Staff User',
      roleName: (user as any)?.role_name || 'Admin',
      module: 'Inventory',
      action: pendingApproval
        ? `Stock Transfer waiting approval (${result.transferNumber}): ${result.fromBranch.name} -> ${result.toBranch.name}`
        : `Stock Transfer (${result.transferNumber}): ${result.fromBranch.name} -> ${result.toBranch.name}`,
      recordId: result.transferId,
      newData: {
        summary: `${pendingApproval ? 'Transfer waiting approval' : 'Transferred'} ${products.map((x: any) => `${x.name} ×${x.quantity}`).join(', ')} from ${result.fromBranch.name} to ${result.toBranch.name} (${result.transferNumber})`,
        location: `${result.fromBranch.name} → ${result.toBranch.name}`,
        fromBranch: result.fromBranch.name,
        toBranch: result.toBranch.name,
        products,
        transferNumber: result.transferNumber,
        status: result.status,
        approvalStatus: pendingApproval ? 'pending' : 'approved',
        itemCount: result.itemCount,
        notes,
      },
    });

    return NextResponse.json({
      success: true,
      message: pendingApproval
        ? `Stock transfer ${result.transferNumber} saved — waiting for admin approval. Stock will move after approval.`
        : `Stock transfer ${result.transferNumber} created successfully!`,
      approvalStatus: pendingApproval ? 'pending' : 'approved',
      transferId: result.transferId,
      transferNumber: result.transferNumber,
      status: result.status,
    });
  } catch (error: any) {
    if (error instanceof TransferError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Create stock transfer error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Failed to process stock transfer' }, { status: 500 });
  }
}
