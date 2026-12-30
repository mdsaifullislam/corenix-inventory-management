import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { requireStaff } from '@/lib/auth';
import { settleStockTransfer, TransferError } from '@/lib/stock-transfer';
import { logAudit } from '@/lib/audit';
import { getCategoryBrandSeparation, withTrueCategory } from '@/lib/category-brand-separation';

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

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const { id } = await params;
    const transferId = Number(id);

    if (!transferId) {
      return NextResponse.json({ success: false, error: 'Invalid transfer ID' }, { status: 400 });
    }

    const transfer = await queryOne<any>(
      `SELECT st.*,
              fb.name as from_branch_name, fb.code as from_branch_code, fb.address as from_branch_address, fb.phone as from_branch_phone,
              tb.name as to_branch_name, tb.code as to_branch_code, tb.address as to_branch_address, tb.phone as to_branch_phone,
              u.name as created_by_name, u.email as created_by_email
       FROM stock_transfers st
       LEFT JOIN branches fb ON st.from_branch_id = fb.id
       LEFT JOIN branches tb ON st.to_branch_id = tb.id
       LEFT JOIN users u ON st.created_by = u.id
       WHERE st.id = ?`,
      [transferId]
    );

    if (!transfer) {
      return NextResponse.json({ success: false, error: 'Transfer not found' }, { status: 404 });
    }

    const items = await query<any[]>(
      `SELECT sti.*, p.category_id, p.name as product_name, p.sku, p.barcode, p.model, p.selling_price, p.purchase_cost,
              c.name as category_name, b.name as brand_name,
              (SELECT image_url FROM product_images WHERE product_id = p.id LIMIT 1) as image
       FROM stock_transfer_items sti
       JOIN products p ON sti.product_id = p.id
       LEFT JOIN categories c ON p.category_id = c.id
       LEFT JOIN brands b ON p.brand_id = b.id
       WHERE sti.transfer_id = ?`,
      [transferId]
    );

    const enhancedItems = withTrueCategory(await getCategoryBrandSeparation().catch(() => null), items || []).map((item) => {
      let parsedSerials: string[] = [];
      if (item.serials_json) {
        try {
          parsedSerials = typeof item.serials_json === 'string' ? JSON.parse(item.serials_json) : item.serials_json;
        } catch (e) {}
      }
      return {
        ...item,
        serials: parsedSerials,
      };
    });

    return NextResponse.json({
      success: true,
      transfer: {
        ...transfer,
        items: enhancedItems,
      },
    });
  } catch (error: any) {
    console.error('Fetch transfer detail error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Failed to fetch transfer' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const transferId = Number(id);
    const user = await requireStaff();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const body = await req.json();
    const { action } = body; // 'receive' | 'cancel'

    if (!Number.isInteger(transferId) || transferId <= 0) {
      return NextResponse.json({ success: false, error: 'Invalid transfer ID' }, { status: 400 });
    }
    if (action !== 'receive' && action !== 'cancel') {
      return NextResponse.json({ success: false, error: 'Invalid action specified' }, { status: 400 });
    }

    // Atomic + transfer-row lock: concurrent/double receive or cancel
    // cannot credit a branch twice (see src/lib/stock-transfer.ts).
    const result = await settleStockTransfer({ transferId, action, userId: user.id });

    const auditTransfer = await queryOne<any>(
      `SELECT fb.name AS from_name, tb.name AS to_name FROM stock_transfers st
       LEFT JOIN branches fb ON fb.id = st.from_branch_id
       LEFT JOIN branches tb ON tb.id = st.to_branch_id WHERE st.id = ?`,
      [transferId]
    );
    const auditItems = await query<any[]>(
      `SELECT sti.quantity, p.name AS product_name FROM stock_transfer_items sti
       LEFT JOIN products p ON p.id = sti.product_id WHERE sti.transfer_id = ? ORDER BY sti.id`,
      [transferId]
    );
    const products = (auditItems || []).map((l: any) => ({
      name: l.product_name || 'Product', quantity: Number(l.quantity || 0),
    }));
    await logAudit({
      userId: user.id,
      userName: user.name || 'Staff User',
      roleName: (user as any)?.role_name || 'Admin',
      module: 'Inventory',
      action: action === 'receive'
        ? `Received Stock Transfer ${result.transferNumber}`
        : `Cancelled Stock Transfer ${result.transferNumber}`,
      recordId: transferId,
      newData: {
        summary: `${action === 'receive' ? 'Received transfer' : 'Cancelled transfer'} ${products.map((x: any) => `${x.name} ×${x.quantity}`).join(', ')} from ${auditTransfer?.from_name} to ${auditTransfer?.to_name} (${result.transferNumber})`,
        location: `${auditTransfer?.from_name || ''} → ${auditTransfer?.to_name || ''}`,
        fromBranch: auditTransfer?.from_name,
        toBranch: auditTransfer?.to_name,
        products,
        transferNumber: result.transferNumber,
      },
    });

    return NextResponse.json({
      success: true,
      message: action === 'receive'
        ? `Transfer ${result.transferNumber} marked as received!`
        : `Transfer ${result.transferNumber} has been cancelled.`,
    });
  } catch (error: any) {
    if (error instanceof TransferError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Update transfer error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Failed to update transfer' }, { status: 500 });
  }
}
