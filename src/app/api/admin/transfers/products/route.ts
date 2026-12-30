import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { query, queryOne } from '@/lib/db';
import { availableQtySql, isRmaBranch } from '@/lib/branch-stock';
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

export async function GET(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const { searchParams } = new URL(req.url);
    const branchId = searchParams.get('branch_id');
    const search = searchParams.get('search') || '';

    if (!branchId) {
      return NextResponse.json({ success: false, error: 'branch_id parameter is required' }, { status: 400 });
    }

    const branchIdNum = Number(branchId);
    if (!Number.isInteger(branchIdNum) || branchIdNum <= 0) {
      return NextResponse.json({ success: false, error: 'Invalid branch_id' }, { status: 400 });
    }
    // Serials that may leave this branch: 'available' everywhere, plus
    // 'rma' units when the source is the RMA hub (repaired units going
    // back to a shop). Sellable totals elsewhere never count RMA stock.
    const branch = await queryOne<any>('SELECT id, type FROM branches WHERE id = ?', [branchIdNum]);
    if (!branch) {
      return NextResponse.json({ success: false, error: 'Branch not found' }, { status: 404 });
    }
    const serialStatuses = isRmaBranch(branchIdNum, branch.type) ? ['available', 'rma'] : ['available'];
    const serialStatusSql = serialStatuses.map(() => '?').join(',');

    // Aggregate inventory per product first: no UNIQUE(product_id,
    // branch_id) exists, so a plain join could duplicate products and
    // split their available stock across rows. Available = quantity -
    // reserved_qty (shared definition in src/lib/branch-stock.ts).
    let sql = `
      SELECT p.id, p.name, p.sku, p.barcode, p.model, p.category_id, p.selling_price, p.purchase_cost,
             c.name as category_name, b.name as brand_name,
             inv.branch_stock,
             inv.reserved_qty,
             inv.available_stock,
             (SELECT image_url FROM product_images WHERE product_id = p.id LIMIT 1) as image,
             (SELECT COUNT(*) FROM product_serials ps WHERE ps.product_id = p.id AND ps.branch_id = ? AND ps.status IN (${serialStatusSql})) as available_serials_count
      FROM products p
      JOIN (
        SELECT product_id,
               COALESCE(SUM(quantity), 0) as branch_stock,
               COALESCE(SUM(reserved_qty), 0) as reserved_qty,
               COALESCE(SUM(${availableQtySql('inventory')}), 0) as available_stock
        FROM inventory
        WHERE branch_id = ?
        GROUP BY product_id
      ) inv ON p.id = inv.product_id
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN brands b ON p.brand_id = b.id
      WHERE inv.available_stock > 0
    `;
    const params: any[] = [branchIdNum, ...serialStatuses, branchIdNum];

    if (search.trim()) {
      sql += ` AND (p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.model LIKE ? OR p.id IN (SELECT product_id FROM product_serials WHERE (serial_number LIKE ? OR barcode LIKE ?) AND branch_id = ? AND status IN (${serialStatusSql})))`;
      const term = `%${search.trim()}%`;
      params.push(term, term, term, term, term, term, branchIdNum, ...serialStatuses);
    }

    sql += ` ORDER BY p.name ASC LIMIT 50`;

    const products = withTrueCategory(await getCategoryBrandSeparation().catch(() => null), await query<any[]>(sql, params));

    // Fetch available serial numbers for these products at this branch
    const productIds = products.map((p) => p.id);
    let serialsByProduct: Record<number, any[]> = {};

    if (productIds.length > 0) {
      const serialRows = await query<any[]>(
        `SELECT id, product_id, serial_number, barcode, status
         FROM product_serials
         WHERE product_id IN (${productIds.map(() => '?').join(',')})
           AND branch_id = ?
           AND status IN (${serialStatusSql})
         ORDER BY serial_number ASC`,
        [...productIds, branchIdNum, ...serialStatuses]
      );

      for (const row of serialRows) {
        if (!serialsByProduct[row.product_id]) {
          serialsByProduct[row.product_id] = [];
        }
        serialsByProduct[row.product_id].push(row);
      }
    }

    const enhanced = products.map((p) => ({
      ...p,
      serials: serialsByProduct[p.id] || [],
      requires_serial: (serialsByProduct[p.id] || []).length > 0 || p.available_serials_count > 0,
    }));

    return NextResponse.json({
      success: true,
      products: enhanced,
    });
  } catch (error: any) {
    console.error('Fetch branch transfer products error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Failed to fetch products' }, { status: 500 });
  }
}
