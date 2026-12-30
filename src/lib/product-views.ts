import pool, { queryOrThrow, withTransaction } from './db';
import {
  clampViewLimit,
  clampViewPage,
  parseProductViewPeriod,
  productViewSortAlias,
  type ProductViewPeriod,
} from './product-views-shared';
import { getCategoryBrandSeparation, withTrueCategory } from './category-brand-separation';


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
let ensureWarned = false;
let dailyInsertWarned = false;

const PRODUCT_VIEWS_SCRIPT_HINT =
  'run .\\scripts\\run-sql.ps1 scripts\\add-product-views.sql as postgres, then restart';

/**
 * Best-effort schema ensure — never throws.
 *
 * On Saiful's laptop the table/index were created by
 * scripts/add-product-views.sql as postgres, so they are owned by
 * postgres. CREATE INDEX IF NOT EXISTS still checks table ownership
 * for the app DB user and throws 42501 ("must be owner of table
 * product_views_daily") even when the index already exists — that
 * error spammed the terminal on every start/dashboard load. So check
 * the catalog first and only run DDL for what is actually missing;
 * if DDL is refused (42501), warn once with the script hint and carry
 * on: counting only needs the SELECT/INSERT/UPDATE grants the script
 * gives PUBLIC, the index is performance-only.
 */
export function ensureProductViewsTable(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      try {
        const { rows } = await pool.query(
          `SELECT to_regclass('public.product_views_daily') AS tbl,
                  to_regclass('public.idx_product_views_daily_date') AS idx`
        );
        if (!rows[0]?.tbl) {
          await pool.query(
            `CREATE TABLE product_views_daily (
              product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
              view_date DATE NOT NULL DEFAULT CURRENT_DATE,
              views INTEGER NOT NULL DEFAULT 0,
              PRIMARY KEY (product_id, view_date)
            )`
          );
        }
        if (!rows[0]?.idx) {
          await pool.query(
            `CREATE INDEX idx_product_views_daily_date
             ON product_views_daily (view_date DESC, views DESC)`
          );
        }
      } catch (err: any) {
        if (!ensureWarned) {
          ensureWarned = true;
          console.warn(
            `[product-views] schema ensure skipped (${err?.message || err}) — ` +
              `counting continues if grants allow; to fix, ${PRODUCT_VIEWS_SCRIPT_HINT}.`
          );
        }
        // Permission refusal will not heal by retrying in this process;
        // keep the resolved promise so it never re-runs or re-logs.
        // Anything else (DB briefly down) may heal: allow a retry on
        // the next call.
        if (err?.code !== '42501') ensurePromise = null;
      }
    })();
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
    // Daily rollup is best-effort: if the table is missing or grants
    // refuse the insert, keep the views_count increment (savepoint
    // rollback undoes only the failed insert, not the transaction).
    await conn.query('SAVEPOINT product_views_daily_insert');
    try {
      await conn.query(
        `INSERT INTO product_views_daily (product_id, view_date, views)
         VALUES (?, CURRENT_DATE, 1)
         ON CONFLICT (product_id, view_date)
         DO UPDATE SET views = product_views_daily.views + 1`,
        [productId]
      );
    } catch (err: any) {
      await conn.query('ROLLBACK TO SAVEPOINT product_views_daily_insert');
      if (!dailyInsertWarned) {
        dailyInsertWarned = true;
        console.warn(
          `[product-views] daily rollup insert skipped (${err?.message || err}) — ` +
            `total views still counted; to fix, ${PRODUCT_VIEWS_SCRIPT_HINT}.`
        );
      }
    }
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


export interface ProductViewsSummary {
  today: number;
  last7d: number;
  last30d: number;
  allTime: number;
  productsViewed: number;
}

/** Site-wide view totals for the Product Views section header. */
export async function getProductViewsSummary(): Promise<ProductViewsSummary> {
  await ensureProductViewsTable();
  const rows = await queryOrThrow<any[]>(
    `SELECT
       COALESCE((SELECT SUM(views) FROM product_views_daily WHERE view_date = CURRENT_DATE), 0)::int AS today,
       COALESCE((SELECT SUM(views) FROM product_views_daily WHERE view_date >= CURRENT_DATE - 6), 0)::int AS last7d,
       COALESCE((SELECT SUM(views) FROM product_views_daily WHERE view_date >= CURRENT_DATE - 29), 0)::int AS last30d,
       COALESCE((SELECT SUM(views_count) FROM products), 0)::int AS all_time,
       COALESCE((SELECT COUNT(DISTINCT product_id) FROM product_views_daily), 0)::int AS products_viewed`
  );
  const r = rows?.[0];
  return {
    today: Number(r?.today || 0),
    last7d: Number(r?.last7d || 0),
    last30d: Number(r?.last30d || 0),
    allTime: Number(r?.all_time || 0),
    productsViewed: Number(r?.products_viewed || 0),
  };
}

export interface ProductViewRow {
  id: number;
  name: string;
  slug: string;
  sku: string | null;
  status: string;
  brandName: string | null;
  categoryName: string | null;
  image: string | null;
  viewsToday: number;
  views7d: number;
  views30d: number;
  viewsTotal: number;
}

export interface ProductViewsList {
  rows: ProductViewRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  period: ProductViewPeriod;
}

function escapeLike(term: string): string {
  return `%${term.replace(/[\\%_]/g, '\\$&')}%`;
}

/**
 * Product ranking for Admin → Product Views. Every product is listed
 * (zero-view products rank last) so searching a product always finds it.
 * Sorted by the chosen period, then all-time total, then name.
 */
export async function listProductViews(params: {
  period?: string | null;
  q?: string | null;
  page?: string | number | null;
  limit?: string | number | null;
}): Promise<ProductViewsList> {
  await ensureProductViewsTable();
  const period = parseProductViewPeriod(params.period);
  const page = clampViewPage(params.page);
  const limit = clampViewLimit(params.limit);
  const offset = (page - 1) * limit;
  const q = (params.q || '').trim();

  const conditions: string[] = [];
  const values: any[] = [];
  if (q) {
    const like = escapeLike(q);
    conditions.push(
      "(p.name ILIKE ? OR coalesce(p.sku, '') ILIKE ? OR coalesce(p.model, '') ILIKE ? OR coalesce(b.name, '') ILIKE ? OR coalesce(c.name, '') ILIKE ?)"
    );
    values.push(like, like, like, like, like);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const joins = `
    LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN (
      SELECT product_id,
             COALESCE(SUM(views) FILTER (WHERE view_date = CURRENT_DATE), 0) AS views_today,
             COALESCE(SUM(views) FILTER (WHERE view_date >= CURRENT_DATE - 6), 0) AS views_7d,
             COALESCE(SUM(views) FILTER (WHERE view_date >= CURRENT_DATE - 29), 0) AS views_30d
      FROM product_views_daily
      GROUP BY product_id
    ) d ON d.product_id = p.id`;

  const [countRows, rows] = await Promise.all([
    queryOrThrow<any[]>(
      `SELECT COUNT(*)::int AS total FROM products p ${joins} ${where}`,
      values
    ),
    queryOrThrow<any[]>(
      `SELECT p.id, p.name, p.slug, p.sku, p.status, p.category_id,
              b.name AS brand_name, c.name AS category_name,
              (SELECT pi.image_url FROM product_images pi
                WHERE pi.product_id = p.id AND length(trim(pi.image_url)) > 0
                ORDER BY pi.is_primary DESC, pi.id ASC LIMIT 1) AS image,
              COALESCE(d.views_today, 0)::int AS views_today,
              COALESCE(d.views_7d, 0)::int AS views_7d,
              COALESCE(d.views_30d, 0)::int AS views_30d,
              COALESCE(p.views_count, 0)::int AS views_total
       FROM products p ${joins} ${where}
       ORDER BY ${productViewSortAlias(period)} DESC, views_total DESC, p.name ASC, p.id ASC
       LIMIT ${limit} OFFSET ${offset}`,
      values
    ),
  ]);

  const total = Number(countRows?.[0]?.total || 0);
  return {
    rows: withTrueCategory(await getCategoryBrandSeparation().catch(() => null), rows || []).map((r: any) => ({
      id: Number(r.id),
      name: r.name,
      slug: r.slug,
      sku: r.sku || null,
      status: r.status,
      brandName: r.brand_name || null,
      categoryName: r.category_name || null,
      image: r.image || null,
      viewsToday: Number(r.views_today || 0),
      views7d: Number(r.views_7d || 0),
      views30d: Number(r.views_30d || 0),
      viewsTotal: Number(r.views_total || 0),
    })),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    period,
  };
}
