import { query } from '@/lib/db';
import { ensureSpecialPriceTable, LIVE_SPECIAL_PRICE_JOIN } from '@/lib/special-prices';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import { EFFECTIVE_STOCK_STATUS_SQL } from '@/lib/inventory-sync-shared';
import { availableQtySql } from '@/lib/branch-stock';
import { getCategoryBrandSeparation, trueCategoryOf, withTrueCategory } from '@/lib/category-brand-separation';

// Server-side Admin → Products list (perf round 3).
//
// Before: the page SSR'd the first 48 rows, then the browser downloaded
// the WHOLE catalogue (~1,415 rows, ~1.7 MB raw JSON) from
// /api/products?fields=list&limit=5000 so search/filters/bulk select-all
// could run client-side. Now search, filters and pagination all run in
// SQL and only one page (48 rows) crosses the wire per request.
//
// Shared by the SSR page (first page + counts/facets, no extra fetch)
// and the fields=list API mode when a `page` param is present. The
// fields=list mode WITHOUT `page` keeps its legacy behaviour (Purchases
// picker: q + limit, no meta queries).
//
// Column check: every column below was verified against the Dec-3 dump
// schema (products/brands/categories/product_images/inventory/
// product_descriptions/product_specifications/product_seo). The DB layer
// swallows SELECT errors and returns [], so a phantom column here would
// silently empty the admin list — do not add columns without checking
// the dump first. `special_price` comes from LIVE_SPECIAL_PRICE_JOIN.

export interface AdminProductListParams {
  page: number;
  limit: number;
  q?: string;
  /** Search field: all | name | model | sku | barcode (default: legacy q columns). */
  field?: string;
  /** Highlight pill: all | trending | hot_deals | pc_builder | missing_details. */
  highlight?: string;
  /** Category name, slug or numeric id. */
  category?: string;
  /** Brand name, slug or numeric id. */
  brand?: string;
  /**
   * Stock status (In Stock, Out Of Stock, Pre-Order, Up Coming, 2-3 Days,
   * Call for Price; aliases in_stock/out_of_stock) or product status
   * (published/draft/archived).
   */
  status?: string;
  /** Sort: 'views' = most viewed first (default: newest id first). */
  sort?: string;
  /**
   * Picker mode: only products with available stock at this branch.
   * Rows also carry that branch's available quantity as branch_stock.
   */
  branchStockId?: number;
}

export interface AdminProductListCounts {
  all: number;
  trending: number;
  hotDeals: number;
  pcBuilder: number;
  missingDetails: number;
}

export interface AdminProductListResult {
  products: any[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  counts: AdminProductListCounts;
  categories: string[];
  brands: string[];
}

const STOCK_STATUSES = ['In Stock', 'Out Of Stock', 'Pre-Order', 'Up Coming', '2-3 Days', 'Call for Price'];
const PRODUCT_STATUSES = ['published', 'draft', 'archived'];

// SQL mirror of getMissingDetails() in ProductsManager: a product is
// "missing details" when any of image / overview / key features /
// specifications / SEO title / SEO description / focus keyword is empty.
// Requires aliases pd (product_descriptions) and seo (product_seo).
// Key-features presence: strip JSON punctuation/quotes/whitespace and
// require something left — mirrors the client's hasContent() check for
// the array-of-strings shape the form saves.
const KEY_FEATURES_PRESENT_SQL = `regexp_replace(coalesce(pd.key_features_json, ''), '[\\[\\]{}",:\\s]', '', 'g') <> ''`;
const MISSING_DETAILS_SQL = `(
  NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id = p.id AND length(trim(pi.image_url)) > 0)
  OR pd.overview IS NULL OR length(trim(pd.overview)) = 0
  OR NOT (${KEY_FEATURES_PRESENT_SQL})
  OR NOT EXISTS (SELECT 1 FROM product_specifications ps WHERE ps.product_id = p.id)
  OR seo.meta_title IS NULL OR length(trim(seo.meta_title)) = 0
  OR seo.meta_desc IS NULL OR length(trim(seo.meta_desc)) = 0
  OR seo.focus_keyword IS NULL OR length(trim(seo.focus_keyword)) = 0
)`;

// Presence markers instead of full text: the list UI only checks whether
// overview / key features / SEO fields are non-empty (missing-details
// badges), never renders the text. Shipping key_features_json + meta_desc
// for every row was ~35% of the old payload.
function listColumns(branchStockId?: number): string {
  const branchStockColumn = branchStockId
    ? `(SELECT COALESCE(SUM(${availableQtySql('inventory')}), 0) FROM inventory WHERE product_id = p.id AND branch_id = ${branchStockId}) as branch_stock`
    : 'NULL as branch_stock';
  return `
  p.id, p.name, p.slug, p.sku, p.barcode, p.model, p.mpn,
  p.brand_id, p.category_id, p.purchase_cost, p.selling_price,
  p.discount_price, sp.special_price, p.stock_status, p.sync_with_inventory, p.custom_stock_qty, p.status, p.is_featured,
  p.is_hot, p.is_new, p.is_sale, p.is_pc_builder, p.created_at,
  COALESCE(p.views_count, 0) as views_count,
  b.name as brand_name, c.name as category_name,
  (SELECT pi.image_url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.is_primary DESC, pi.id ASC LIMIT 1) as primary_image,
  (SELECT COALESCE(SUM(quantity - COALESCE(reserved_qty, 0)), 0) FROM inventory WHERE product_id = p.id AND branch_id <> 4) as total_stock,
  ${branchStockColumn},
  CASE WHEN pd.overview IS NULL OR length(trim(pd.overview)) = 0 THEN '' ELSE 'has-description' END as overview,
  CASE WHEN ${KEY_FEATURES_PRESENT_SQL} THEN '["has"]' ELSE '[]' END as key_features_json,
  (SELECT COUNT(*) FROM product_specifications ps WHERE ps.product_id = p.id) as specification_count,
  CASE WHEN seo.meta_title IS NULL OR length(trim(seo.meta_title)) = 0 THEN '' ELSE 'has' END as meta_title,
  CASE WHEN seo.meta_desc IS NULL OR length(trim(seo.meta_desc)) = 0 THEN '' ELSE 'has' END as meta_desc,
  CASE WHEN seo.focus_keyword IS NULL OR length(trim(seo.focus_keyword)) = 0 THEN '' ELSE 'has' END as focus_keyword`;
}

function normalizedBranchStockId(value: unknown): number | undefined {
  const id = Math.trunc(Number(value));
  return Number.isInteger(id) && id > 0 ? id : undefined;
}

function escapeLike(term: string): string {
  return `%${term.replace(/[\\%_]/g, '\\$&')}%`;
}

/** Build the WHERE clause + params for the filtered list. */
function buildWhere(params: AdminProductListParams): { where: string; values: any[]; needsDetailJoins: boolean } {
  const conditions: string[] = [];
  const values: any[] = [];
  let needsDetailJoins = false;

  const status = params.status?.trim();
  if (status && status !== 'all') {
    if (PRODUCT_STATUSES.includes(status)) {
      conditions.push('p.status = ?');
      values.push(status);
    } else {
      // Stock-status filter (the UI's "All Statuses" dropdown). Archived
      // rows stay excluded, as before.
      conditions.push("p.status != 'archived'");
      const stockStatus =
        status === 'in_stock' ? 'In Stock' : status === 'out_of_stock' ? 'Out Of Stock' : status;
      if (STOCK_STATUSES.includes(stockStatus)) {
        // Effective website status: synced products filter by the
        // inventory-derived status, not synced by manual status.
        conditions.push(`${EFFECTIVE_STOCK_STATUS_SQL} = ?`);
        values.push(stockStatus);
      }
    }
  } else {
    conditions.push("p.status != 'archived'");
  }

  const branchStockId = normalizedBranchStockId(params.branchStockId);
  if (branchStockId) {
    // Source-branch picker (transfer / sale edit): a product stocked
    // only at another branch must not appear at all. Available stock
    // excludes reserved units, matching POS and transfer creation.
    conditions.push(
      `(SELECT COALESCE(SUM(${availableQtySql('inventory')}), 0) FROM inventory WHERE product_id = p.id AND branch_id = ${branchStockId}) > 0`
    );
  }

  const category = params.category?.trim();
  if (category && category !== 'all') {
    if (/^\d+$/.test(category)) {
      conditions.push('p.category_id = ?');
      values.push(parseInt(category, 10));
    } else {
      conditions.push('(c.name = ? OR c.slug = ?)');
      values.push(category, category);
    }
  }

  const brand = params.brand?.trim();
  if (brand && brand !== 'all') {
    if (/^\d+$/.test(brand)) {
      conditions.push('p.brand_id = ?');
      values.push(parseInt(brand, 10));
    } else {
      conditions.push('(b.name = ? OR b.slug = ?)');
      values.push(brand, brand);
    }
  }

  switch (params.highlight) {
    case 'trending':
      conditions.push('p.is_featured = 1');
      break;
    case 'hot_deals':
      conditions.push('p.is_hot = 1');
      break;
    case 'pc_builder':
      conditions.push('p.is_pc_builder = 1');
      break;
    case 'missing_details':
      conditions.push(MISSING_DETAILS_SQL);
      needsDetailJoins = true;
      break;
    default:
      break;
  }

  const q = params.q?.trim();
  if (q) {
    const like = escapeLike(q);
    switch (params.field) {
      case 'name':
        conditions.push('p.name ILIKE ?');
        values.push(like);
        break;
      case 'model':
        conditions.push("coalesce(p.model, '') ILIKE ?");
        values.push(like);
        break;
      case 'sku':
        conditions.push('p.sku ILIKE ?');
        values.push(like);
        break;
      case 'barcode':
        conditions.push("coalesce(p.barcode, '') ILIKE ?");
        values.push(like);
        break;
      case 'all':
        // Mirrors the old client-side "All Fields" search.
        conditions.push(
          "(p.name ILIKE ? OR coalesce(p.model, '') ILIKE ? OR p.sku ILIKE ? OR coalesce(p.barcode, '') ILIKE ? OR b.name ILIKE ? OR c.name ILIKE ?)"
        );
        values.push(like, like, like, like, like, like);
        break;
      default:
        // Legacy fields=list q (Purchases picker): name/sku/model/brand/
        // barcode (purchase barcode scanning), plus slug for redirects.
        conditions.push(
          "(p.name ILIKE ? OR p.sku ILIKE ? OR coalesce(p.model, '') ILIKE ? OR coalesce(p.barcode, '') ILIKE ? OR b.name ILIKE ? OR p.slug ILIKE ?)"
        );
        values.push(like, like, like, like, like, like);
        break;
    }
  }

  return { where: conditions.join(' AND '), values, needsDetailJoins };
}

const DETAIL_JOINS = `
  LEFT JOIN product_descriptions pd ON pd.product_id = p.id
  LEFT JOIN product_seo seo ON seo.product_id = p.id`;

export async function fetchAdminProductList(
  params: AdminProductListParams,
  options: { withMeta: boolean }
): Promise<AdminProductListResult> {
  await Promise.all([ensureSpecialPriceTable(), ensureInventorySyncColumn()]);
  const page = Math.max(1, Math.floor(params.page) || 1);
  const limit = Math.min(Math.max(1, Math.floor(params.limit) || 48), 5000);
  const offset = (page - 1) * limit;
  const branchStockId = normalizedBranchStockId(params.branchStockId);
  const sep = await getCategoryBrandSeparation().catch(() => null);
  const effectiveParams = { ...params };
  if (sep && params.category && params.category !== 'all') {
    const wanted = params.category.trim().toLowerCase();
    const leaf = sep.categories.find((c: any) => sep.brandCategoryIds.has(c.id) && (String(c.id) === wanted || c.name.toLowerCase() === wanted || c.slug === wanted));
    if (leaf) {
      const parent = trueCategoryOf(sep, leaf.id);
      const brand = sep.brandByCategoryId.get(leaf.id);
      if (parent) effectiveParams.category = parent.name;
      if (!effectiveParams.brand && brand) effectiveParams.brand = brand.name;
    }
  }
  const { where, values, needsDetailJoins } = buildWhere(effectiveParams);

  const rowsPromise = query<any[]>(
    `SELECT ${listColumns(branchStockId)}
     FROM products p
     JOIN brands b ON p.brand_id = b.id
     JOIN categories c ON p.category_id = c.id
     ${DETAIL_JOINS}
     ${LIVE_SPECIAL_PRICE_JOIN}
     WHERE ${where}
     ORDER BY ${params.sort === 'views' ? 'COALESCE(p.views_count, 0) DESC, p.id DESC' : branchStockId ? 'branch_stock DESC, p.id DESC' : 'p.id DESC'}
     LIMIT ${limit} OFFSET ${offset}`,
    values
  );

  if (!options.withMeta) {
    const products = withTrueCategory(sep, (await rowsPromise) || []);
    return {
      products,
      total: products.length,
      page,
      limit,
      totalPages: 1,
      counts: { all: products.length, trending: 0, hotDeals: 0, pcBuilder: 0, missingDetails: 0 },
      categories: [],
      brands: [],
    };
  }

  // Meta queries run in parallel with the page rows. Counts/facets are
  // catalogue-wide (unfiltered), matching the old client-side pills and
  // dropdowns — except the dropdowns previously only contained brands /
  // categories present in the first 48 SSR rows; now they are complete.
  const [products, totalRows, countRows, categoryRows, brandRows] = await Promise.all([
    rowsPromise,
    query<any[]>(
      `SELECT COUNT(DISTINCT p.id) AS total
       FROM products p
       JOIN brands b ON p.brand_id = b.id
       JOIN categories c ON p.category_id = c.id
       ${needsDetailJoins ? DETAIL_JOINS : ''}
       WHERE ${where}`,
      values
    ),
    query<any[]>(
      `SELECT
         COUNT(DISTINCT p.id) AS all_count,
         COUNT(DISTINCT p.id) FILTER (WHERE p.is_featured = 1) AS trending,
         COUNT(DISTINCT p.id) FILTER (WHERE p.is_hot = 1) AS hot_deals,
         COUNT(DISTINCT p.id) FILTER (WHERE p.is_pc_builder = 1) AS pc_builder,
         COUNT(DISTINCT p.id) FILTER (WHERE ${MISSING_DETAILS_SQL}) AS missing_details
       FROM products p
       ${DETAIL_JOINS}
       WHERE p.status != 'archived'`
    ),
    query<any[]>(
      `SELECT DISTINCT c.id AS id, c.name AS name
       FROM products p JOIN categories c ON p.category_id = c.id
       WHERE p.status != 'archived'
       ORDER BY c.name ASC`
    ),
    query<any[]>(
      `SELECT DISTINCT b.name AS name
       FROM products p JOIN brands b ON p.brand_id = b.id
       WHERE p.status != 'archived'
       ORDER BY b.name ASC`
    ),
  ]);

  const rows = withTrueCategory(sep, products || []);
  // query() returns [] on SELECT error; fall back to the page size so the
  // pager degrades instead of claiming an empty catalogue.
  const total = Number(totalRows?.[0]?.total ?? rows.length) || 0;
  const countsRow = countRows?.[0] || {};
  return {
    products: rows,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    counts: {
      all: Number(countsRow.all_count ?? total) || 0,
      trending: Number(countsRow.trending ?? 0) || 0,
      hotDeals: Number(countsRow.hot_deals ?? 0) || 0,
      pcBuilder: Number(countsRow.pc_builder ?? 0) || 0,
      missingDetails: Number(countsRow.missing_details ?? 0) || 0,
    },
    categories: [...new Set((categoryRows || []).map((r: any) => (sep ? trueCategoryOf(sep, Number(r.id))?.name : r.name)).filter(Boolean))].sort(),
    brands: (brandRows || []).map((r: any) => r.name).filter(Boolean),
  };
}
