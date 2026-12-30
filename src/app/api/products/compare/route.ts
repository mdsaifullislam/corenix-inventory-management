import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { query } from '@/lib/db';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import { ensureSpecialPriceTable, LIVE_SPECIAL_PRICE_JOIN } from '@/lib/special-prices';
import { effectiveStockStatus, SELLABLE_STOCK_SQL } from '@/lib/inventory-sync-shared';
import { effectivePrice } from '@/lib/pricing';
import { getCategoryBrandSeparation, withTrueCategory } from '@/lib/category-brand-separation';

export const dynamic = 'force-dynamic';

/**
 * Side-by-side compare data.
 * GET /api/products/compare?ids=1,2,3,4 (max 4, order preserved).
 * Published products only; effective price + effective stock status,
 * specs grouped by attribute label; no cost fields.
 */
export async function GET(request: NextRequest) {
  const featureBlocked = await guardFeatureApi('compare');
  if (featureBlocked) return featureBlocked;
  const ids = [...new Set(
    (request.nextUrl.searchParams.get('ids') || '')
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((x) => Number.isInteger(x) && x > 0)
  )].slice(0, 4);
  if (ids.length === 0) return NextResponse.json({ products: [] });

  await Promise.all([ensureInventorySyncColumn(), ensureSpecialPriceTable()]);

  const placeholders = ids.map(() => '?').join(',');
  const [rows, specRows] = await Promise.all([
    query<any[]>(
      `SELECT p.id, p.name, p.slug, p.sku, p.model, p.category_id, p.selling_price, p.discount_price,
              p.stock_status, p.sync_with_inventory, p.custom_stock_qty, p.warranty_period,
              sp.special_price,
              b.name AS brand_name, c.name AS category_name,
              (SELECT image_url FROM product_images WHERE product_id = p.id AND is_primary = 1 LIMIT 1) AS primary_image,
              ${SELLABLE_STOCK_SQL} AS total_stock
       FROM products p
       LEFT JOIN brands b ON p.brand_id = b.id
       LEFT JOIN categories c ON p.category_id = c.id
       ${LIVE_SPECIAL_PRICE_JOIN}
       WHERE p.id IN (${placeholders}) AND p.status = 'published'`,
      ids
    ),
    query<any[]>(
      `SELECT ps.product_id, ps.attribute_value, ps.custom_label,
              a.name AS attribute_name, ag.name AS group_name
       FROM product_specifications ps
       JOIN attributes a ON ps.attribute_id = a.id
       LEFT JOIN attribute_groups ag ON a.group_id = ag.id
       WHERE ps.product_id IN (${placeholders})
       ORDER BY ag.order_index ASC, ps.order_index ASC, ps.id ASC`,
      ids
    ),
  ]);

  const specsByProduct = new Map<number, { label: string; value: string }[]>();
  for (const s of specRows || []) {
    const label = (s.custom_label || s.attribute_name || '').trim();
    const value = String(s.attribute_value || '').trim();
    if (!label || !value) continue;
    const list = specsByProduct.get(Number(s.product_id)) || [];
    if (!list.some((x) => x.label.toLowerCase() === label.toLowerCase())) {
      list.push({ label, value });
    }
    specsByProduct.set(Number(s.product_id), list);
  }

  const sep = await getCategoryBrandSeparation().catch(() => null);
  const byId = new Map(withTrueCategory(sep, rows || []).map((r) => [Number(r.id), r]));
  const products = ids
    .map((id) => byId.get(id))
    .filter(Boolean)
    .map((r) => {
      const status = effectiveStockStatus(r);
      const price = effectivePrice(r.selling_price, r.discount_price, r.special_price);
      return {
        id: Number(r.id),
        name: r.name,
        slug: r.slug,
        sku: r.sku || null,
        model: r.model || null,
        brand: r.brand_name || null,
        category: r.category_name || null,
        warranty: r.warranty_period || null,
        image: r.primary_image || null,
        price: price > 0 && !status.toLowerCase().includes('call') ? price : null,
        regularPrice: Number(r.selling_price) || null,
        stockStatus: status,
        specs: specsByProduct.get(Number(r.id)) || [],
      };
    });

  return NextResponse.json(
    { products },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
