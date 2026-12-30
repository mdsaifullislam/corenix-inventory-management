import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { query } from '@/lib/db';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import { ensureOfferTables } from '@/lib/offer-sections';
import { ensureSpecialPriceTable, LIVE_SPECIAL_JOIN, LIVE_SPECIAL_COLUMNS } from '@/lib/special-prices';
import { CARD_COLUMNS, stripProductCosts } from '@/lib/public-product';
import { getCategoryBrandSeparation, withTrueCategory } from '@/lib/category-brand-separation';

export const dynamic = 'force-dynamic';

/**
 * Live data for the wishlist page.
 * GET /api/products/wishlist?ids=1,2,3 (max 100, order preserved).
 * Published products only, ProductCard-shaped rows with live price
 * (special/discount), stock status and inventory; no cost fields.
 * IDs that no longer exist or are unpublished simply drop out.
 */
export async function GET(request: NextRequest) {
  const featureBlocked = await guardFeatureApi('wishlist');
  if (featureBlocked) return featureBlocked;
  const ids = [...new Set(
    (request.nextUrl.searchParams.get('ids') || '')
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((x) => Number.isInteger(x) && x > 0)
  )].slice(0, 100);
  if (ids.length === 0) return NextResponse.json({ products: [] });

  await Promise.all([ensureOfferTables(), ensureSpecialPriceTable(), ensureInventorySyncColumn()]);

  const placeholders = ids.map(() => '?').join(',');
  const rows = await query<any[]>(
    `SELECT ${CARD_COLUMNS}, ${LIVE_SPECIAL_COLUMNS},
            p.model, p.warranty_period,
            b.name AS brand_name, b.slug AS brand_slug,
            c.name AS category_name, c.slug AS category_slug,
            (SELECT pi.image_url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.is_primary DESC, pi.id ASC LIMIT 1) AS primary_image,
            (SELECT COALESCE(SUM(quantity - COALESCE(reserved_qty, 0)), 0) FROM inventory WHERE product_id = p.id AND branch_id <> 4) AS total_stock
     FROM products p
     LEFT JOIN brands b ON p.brand_id = b.id
     LEFT JOIN categories c ON p.category_id = c.id
     ${LIVE_SPECIAL_JOIN}
     WHERE p.id IN (${placeholders}) AND p.status = 'published'`,
    ids
  );

  const sep = await getCategoryBrandSeparation().catch(() => null);
  const byId = new Map(withTrueCategory(sep, rows || []).map((r) => [Number(r.id), r]));
  const products = stripProductCosts(
    ids.map((id) => byId.get(id)).filter(Boolean)
  );

  return NextResponse.json(
    { products },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
