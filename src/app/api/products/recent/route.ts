import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import { ensureSpecialPriceTable, LIVE_SPECIAL_PRICE_JOIN } from '@/lib/special-prices';
import { effectiveStockStatus, SELLABLE_STOCK_SQL } from '@/lib/inventory-sync-shared';
import { effectivePrice } from '@/lib/pricing';

export const dynamic = 'force-dynamic';

/**
 * Live price + stock status for recently viewed products.
 * GET /api/products/recent?ids=1,2,3 (max 8, order preserved).
 * Published products only; no cost fields.
 */
export async function GET(request: NextRequest) {
  const ids = (request.nextUrl.searchParams.get('ids') || '')
    .split(',')
    .map((x) => Number(x.trim()))
    .filter((x) => Number.isInteger(x) && x > 0)
    .slice(0, 8);
  if (ids.length === 0) return NextResponse.json({ products: [] });

  await Promise.all([ensureInventorySyncColumn(), ensureSpecialPriceTable()]);

  const placeholders = ids.map(() => '?').join(',');
  const rows = await query<any[]>(
    `SELECT p.id, p.name, p.slug, p.selling_price, p.discount_price,
            p.stock_status, p.sync_with_inventory, p.custom_stock_qty,
            sp.special_price,
            (SELECT image_url FROM product_images WHERE product_id = p.id AND is_primary = 1 LIMIT 1) AS primary_image,
            ${SELLABLE_STOCK_SQL} AS total_stock
     FROM products p
     ${LIVE_SPECIAL_PRICE_JOIN}
     WHERE p.id IN (${placeholders}) AND p.status = 'published'`,
    ids
  );

  const byId = new Map((rows || []).map((r) => [Number(r.id), r]));
  const products = ids
    .map((id) => byId.get(id))
    .filter(Boolean)
    .map((r) => ({
      id: Number(r.id),
      name: r.name,
      slug: r.slug,
      image: r.primary_image || null,
      price: effectivePrice(r.selling_price, r.discount_price, r.special_price) || null,
      stockStatus: effectiveStockStatus(r),
    }));

  return NextResponse.json(
    { products },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
