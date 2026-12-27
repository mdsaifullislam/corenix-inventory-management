import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { query } from '@/lib/db';
import { getCurrentUser, isSuperAdmin , hasMenuAccess, MENU_ACCESS_GROUPS } from '@/lib/auth';
import { ensureSpecialPriceTable, LIVE_SPECIAL_PRICE_JOIN } from '@/lib/special-prices';

export async function GET(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('pos');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    // Explicit RBAC menu selection without POS ticked = no POS API.
    if (!hasMenuAccess(user, MENU_ACCESS_GROUPS.pos)) {
      return NextResponse.json({ success: false, error: 'Forbidden: your role has no POS menu access.' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const productId = searchParams.get('productId') ? Number(searchParams.get('productId')) : null;
    const requestedBranchId = searchParams.get('branchId') ? Number(searchParams.get('branchId')) : null;
    const scanCode = searchParams.get('scanCode')?.trim();

    let branchId = requestedBranchId;
    if (!isSuperAdmin(user) && user.branch_id) {
      branchId = user.branch_id;
    }
    if (!branchId) {
      branchId = 2;
    }

    if (scanCode) {
      await ensureSpecialPriceTable();
      // Direct scanner query by serial number or barcode. Returns the
      // full product (incl. live special price + branch stock) so the
      // till can add it even when it is not in the current search list.
      const serialMatch = await query<any[]>(
        `SELECT ps.id, ps.product_id, ps.branch_id, ps.serial_number, ps.barcode, ps.status,
                p.name as product_name, p.sku as product_sku, p.model, p.barcode as product_barcode,
                p.selling_price, p.discount_price, sp.special_price, p.purchase_cost,
                p.warranty_period, p.is_pc_builder, p.pc_builder_component,
                GREATEST(0, COALESCE(inv.quantity, 0) - COALESCE(inv.reserved_qty, 0)) as stock_quantity
         FROM product_serials ps
         JOIN products p ON ps.product_id = p.id
         LEFT JOIN inventory inv ON inv.product_id = p.id AND inv.branch_id = ps.branch_id
         ${LIVE_SPECIAL_PRICE_JOIN}
         WHERE ps.branch_id = ? AND (UPPER(ps.serial_number) = UPPER(?) OR UPPER(ps.barcode) = UPPER(?))
           AND ps.status = 'available' AND p.status = 'published'
         LIMIT 1`,
        [branchId, scanCode, scanCode]
      );

      if (serialMatch.length > 0) {
        return NextResponse.json({
          success: true,
          found: true,
          type: 'regular',
          item: serialMatch[0],
        });
      }

      // Check other house purchases
      const ohMatch = await query<any[]>(
        `SELECT oh.*, oh.product_name, oh.tracking_number as product_sku, oh.selling_price, oh.warranty_period
         FROM other_house_purchases oh
         WHERE oh.branch_id = ? AND (UPPER(oh.serial_number) = UPPER(?) OR UPPER(oh.tracking_number) = UPPER(?)) AND oh.status = 'in_stock'
         LIMIT 1`,
        [branchId, scanCode, scanCode]
      );

      if (ohMatch.length > 0) {
        return NextResponse.json({
          success: true,
          found: true,
          type: 'other_house',
          item: ohMatch[0],
        });
      }

      return NextResponse.json({
        success: true,
        found: false,
        message: 'No available serial number or barcode match found for this branch.',
      });
    }

    if (!productId) {
      return NextResponse.json({ success: false, error: 'Product ID or scanCode is required' }, { status: 400 });
    }

    const serials = await query<any[]>(
      `SELECT id, product_id, branch_id, serial_number, barcode, status
       FROM product_serials
       WHERE product_id = ? AND branch_id = ? AND status = 'available'
       ORDER BY id ASC`,
      [productId, branchId]
    );

    return NextResponse.json({
      success: true,
      branchId,
      productId,
      serials: serials || [],
    });
  } catch (error: any) {
    console.error('Fetch serials error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch serial numbers' }, { status: 500 });
  }
}
