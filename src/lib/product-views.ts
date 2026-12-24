import { query, queryOrThrow, withTransaction } from './db';

/**
 * Product view counting.
 *
 * `products.views_count` already existed in the Dec-3 schema (search
 * ranking uses it for popularity) but nothing ever incremented it.
 * Views now increment it AND a daily rollup table, so Admin can see
 * total / today / last 7 / last 30 days per product. Dates are
 * Asia/Dhaka (the DB pool timezone is pinned to it).
 *
 * Staff views are excluded at the API route, so counts are customer
 * interest only.
 */

let ensurePromise: Promise<void> | null = null;

export function ensureProductViewsTable(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await query(
        `CREATE TABLE IF NOT EXISTS product_views_daily (
          product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
          view_date DATE NOT NULL DEFAULT CURRENT_DATE,
          views INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (product_id, view_date)
        )`
      );
      await query(
        `CREATE INDEX IF NOT EXISTS idx_product_views_daily_date
         ON product_views_daily (view_date DESC, views DESC)`
      );
    })().catch((err) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

/** Count one view. Returns false when the product does not exist / is not published. */
export async function recordProductView(productId: number): Promise<boolean> {
  await ensureProductViewsTable();
  return withTransaction(async (conn) => {
    const [updated] = await conn.query<any>(
      `UPDATE products SET views_count = COALESCE(views_count, 0) + 1
       WHERE id = ? AND status = 'published'`,
      [productId]
    );
    // db layer: UPDATE returns { insertId, affectedRows }
    if (!updated || updated.affectedRows === 0) return false;
    await conn.query(
      `INSERT INTO product_views_daily (product_id, view_date, views)
       VALUES (?, CURRENT_DATE, 1)
       ON CONFLICT (product_id, view_date)
       DO UPDATE SET views = product_views_daily.views + 1`,
      [productId]
    );
    return true;
  });
}

export interface TopViewedProduct {
  id: number;
  name: string;
  slug: string;
  views7d: number;
  viewsTotal: number;
}

/** Most-viewed products over the last `days` days (daily table), with all-time total. */
export async function getTopViewedProducts(days = 7, limit = 5): Promise<TopViewedProduct[]> {
  await ensureProductViewsTable();
  const rows = await queryOrThrow<any[]>(
    `SELECT p.id, p.name, p.slug,
            COALESCE(SUM(d.views), 0)::int AS views_period,
            COALESCE(p.views_count, 0)::int AS views_total
     FROM product_views_daily d
     JOIN products p ON p.id = d.product_id
     WHERE d.view_date >= CURRENT_DATE - (?::int - 1)
     GROUP BY p.id, p.name, p.slug, p.views_count
     ORDER BY views_period DESC, views_total DESC
     LIMIT ?`,
    [days, limit]
  );
  return (rows || []).map((r: any) => ({
    id: Number(r.id),
    name: r.name,
    slug: r.slug,
    views7d: Number(r.views_period || 0),
    viewsTotal: Number(r.views_total || 0),
  }));
}

export interface ProductViewStats {
  total: number;
  today: number;
  last7d: number;
  last30d: number;
}

export async function getProductViewStats(productId: number): Promise<ProductViewStats> {
  await ensureProductViewsTable();
  const rows = await queryOrThrow<any[]>(
    `SELECT COALESCE(p.views_count, 0)::int AS total,
            COALESCE(SUM(d.views) FILTER (WHERE d.view_date = CURRENT_DATE), 0)::int AS today,
            COALESCE(SUM(d.views) FILTER (WHERE d.view_date >= CURRENT_DATE - 6), 0)::int AS last7d,
            COALESCE(SUM(d.views) FILTER (WHERE d.view_date >= CURRENT_DATE - 29), 0)::int AS last30d
     FROM products p
     LEFT JOIN product_views_daily d ON d.product_id = p.id
     WHERE p.id = ?
     GROUP BY p.views_count`,
    [productId]
  );
  const r = rows?.[0];
  return {
    total: Number(r?.total || 0),
    today: Number(r?.today || 0),
    last7d: Number(r?.last7d || 0),
    last30d: Number(r?.last30d || 0),
  };
}
