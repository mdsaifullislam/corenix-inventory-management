import { query } from '@/lib/db';
import { effectivePrice } from '@/lib/pricing';

/**
 * Stock Report data layer — shared by the on-screen preview
 * (GET /api/admin/stock-report) and the PDF (POST /api/pdf/stock-report)
 * so both always show identical numbers.
 *
 * Logic decisions:
 * - Published products only (drafts/archived are not sellable stock).
 * - Rows are per branch: one row per product per branch it is stocked
 *   in, so the report splits branch x category (Monitor in Branch A is
 *   its own section/page, Monitor in Branch B another). Selecting one
 *   branch returns only that branch's rows.
 * - Quantity = available stock in that branch:
 *   inventory.quantity - reserved_qty. The stock filter applies to the
 *   branch quantity (out of stock in Branch A shows there even when
 *   Branch B has units).
 * - Category selection includes all subcategories (recursive tree).
 * - Low stock = qty > 0 and qty <= min_stock_level (default 5),
 *   same rule as the dashboard low-stock count.
 * - Unit price = effectivePrice(selling, discount) — the store-wide
 *   price rule. Stock value uses that; cost value uses purchase_cost.
 * - Serials = product_serials with status 'available' in that branch,
 *   fetched in one array-parameter query.
 * - Summary cards stay overall: product counts are distinct products,
 *   quantity/value are summed across branches.
 */

export type StockFilter = 'all' | 'in' | 'out' | 'low';

export interface StockReportParams {
  categoryId: number | null;
  branchId: number | null;
  filter: StockFilter;
}

export interface StockReportRow {
  id: number;
  name: string;
  sku: string;
  /** Branch this row's quantity/serials belong to (null = no branch). */
  branchId: number | null;
  branchName: string;
  categoryId: number | null;
  /** Leaf category the product sits in (e.g. '4K Monitor'). */
  categoryName: string;
  /**
   * Group heading for the report: the root ancestor category
   * (e.g. 'Monitor' for a '4K Monitor' product) when viewing all
   * categories, or the selected category when one is chosen.
   */
  groupCategoryName: string;
  qty: number;
  unitPrice: number;
  costPrice: number;
  /** qty * unitPrice (selling value) */
  value: number;
  /** qty * costPrice */
  costValue: number;
  serials: string[];
  serialCount: number;
  /** Low-stock threshold for this product/branch. */
  minLevel: number;
}

export interface StockBranchTotal {
  branchId: number | null;
  branchName: string;
  /** Distinct products stocked in this branch (within the filter). */
  products: number;
  qty: number;
  value: number;
  costValue: number;
}

export interface StockReportSummary {
  totalProducts: number;
  totalQty: number;
  totalValue: number;
  totalCostValue: number;
  outOfStock: number;
  lowStock: number;
}

export interface StockReportResult {
  /** One row per product per branch, ordered branch, category, name. */
  rows: StockReportRow[];
  summary: StockReportSummary;
  /** Per-branch totals (branch order), for the PDF totals block. */
  branchTotals: StockBranchTotal[];
  /** Distinct branch x group-category sections (page estimate). */
  sectionCount: number;
  /** True when more product-branch rows matched than the cap allowed. */
  truncated: boolean;
}

/** Hard cap on product rows in one report (PDF + preview summary). */
export const STOCK_REPORT_MAX_ROWS = 5000;
/** Serials printed per product in the PDF; the rest become "+N more". */
export const STOCK_REPORT_MAX_SERIALS_PER_PRODUCT = 100;

export function parseStockReportParams(input: {
  categoryId?: unknown;
  branchId?: unknown;
  filter?: unknown;
}): StockReportParams {
  const cat = Number(input.categoryId);
  const branch = Number(input.branchId);
  const filter = ['in', 'out', 'low'].includes(String(input.filter))
    ? (String(input.filter) as StockFilter)
    : 'all';
  return {
    categoryId: Number.isFinite(cat) && cat > 0 ? Math.trunc(cat) : null,
    branchId: Number.isFinite(branch) && branch > 0 ? Math.trunc(branch) : null,
    filter,
  };
}

const QTY_EXPR = 'COALESCE(SUM(inv.quantity - COALESCE(inv.reserved_qty, 0)), 0)';
const MIN_EXPR = 'COALESCE(MAX(inv.min_stock_level), 5)';

export async function fetchStockReport(
  params: StockReportParams,
  opts: { includeSerials: boolean; rowLimit?: number }
): Promise<StockReportResult> {
  const rowLimit = Math.min(opts.rowLimit ?? STOCK_REPORT_MAX_ROWS, STOCK_REPORT_MAX_ROWS);
  const sqlParams: any[] = [];
  const ctes: string[] = [];
  const where: string[] = ["p.status = 'published'"];

  if (params.categoryId) {
    ctes.push(
      `cat_tree AS (
         SELECT id FROM categories WHERE id = ?
         UNION ALL
         SELECT c.id FROM categories c JOIN cat_tree t ON c.parent_id = t.id
       )`
    );
    sqlParams.push(params.categoryId);
    where.push('p.category_id IN (SELECT id FROM cat_tree)');
  }

  const branchJoin = params.branchId ? 'AND inv.branch_id = ?' : '';
  if (params.branchId) sqlParams.push(params.branchId);

  let having = '';
  if (params.filter === 'in') having = `HAVING ${QTY_EXPR} > 0`;
  else if (params.filter === 'out') having = `HAVING ${QTY_EXPR} <= 0`;
  else if (params.filter === 'low')
    having = `HAVING ${QTY_EXPR} > 0 AND ${QTY_EXPR} <= ${MIN_EXPR}`;

  // Branch list first: defines section order and labels, and names the
  // branch for products with no inventory row in the selected branch.
  const branchRows = await query<any[]>(
    params.branchId
      ? 'SELECT id, name FROM branches WHERE id = ?'
      : 'SELECT id, name FROM branches ORDER BY id ASC',
    params.branchId ? [params.branchId] : []
  );
  const branchNameById = new Map<number, string>(
    branchRows.map((b) => [Number(b.id), b.name || `Branch #${b.id}`])
  );
  const branchOrder = new Map<number, number>(
    branchRows.map((b, i) => [Number(b.id), i])
  );

  const raw = await query<any[]>(
    `${ctes.length ? `WITH RECURSIVE ${ctes.join(', ')}` : ''}
     SELECT p.id, p.name, p.sku, p.selling_price, p.discount_price,
            p.purchase_cost, p.category_id,
            COALESCE(c.name, 'Uncategorized') AS category_name,
            inv.branch_id,
            ${QTY_EXPR} AS qty,
            ${MIN_EXPR} AS min_level
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN inventory inv ON inv.product_id = p.id ${branchJoin}
     WHERE ${where.join(' AND ')}
     GROUP BY p.id, p.name, p.sku, p.selling_price, p.discount_price,
              p.purchase_cost, p.category_id, c.name, inv.branch_id
     ${having}
     ORDER BY inv.branch_id ASC NULLS LAST, category_name ASC, p.name ASC
     LIMIT ?`,
    [...sqlParams, rowLimit + 1]
  );

  // Resolve each product's group category: root ancestor of its leaf
  // category (4K Monitor -> Monitor), or the selected category itself
  // when the report is filtered to one category. The category tree
  // (~1,170 rows) is cached for 60s and root lookups are memoized per
  // category, so repeat prints skip this query entirely.
  const catById = await fetchCategoryMap();
  const rootMemo = new Map<number, string>();
  const rootNameOf = (categoryId: number | null, leafName: string): string => {
    if (params.categoryId) {
      return catById.get(params.categoryId)?.name || leafName;
    }
    if (categoryId == null) return leafName;
    const memoized = rootMemo.get(categoryId);
    if (memoized) return memoized;
    let current = catById.get(categoryId);
    if (!current) return leafName;
    const seen = new Set<number>();
    while (current.parent_id != null && !seen.has(Number(current.id))) {
      seen.add(Number(current.id));
      const parent = catById.get(Number(current.parent_id));
      if (!parent) break;
      current = parent;
    }
    const root = current.name || leafName;
    rootMemo.set(categoryId, root);
    return root;
  };

  const truncated = raw.length > rowLimit;
  const rows: StockReportRow[] = raw.slice(0, rowLimit).map((r) => {
    const qty = Number(r.qty) || 0;
    const unitPrice = effectivePrice(r.selling_price, r.discount_price);
    const costPrice = Number(r.purchase_cost) || 0;
    // No inventory row: with a branch selected the product still belongs
    // to that branch's section at qty 0; across all branches it has no
    // branch and sorts last under 'No Branch'.
    const branchId =
      r.branch_id != null ? Number(r.branch_id) : params.branchId;
    return {
      id: Number(r.id),
      name: r.name || '',
      sku: r.sku || '',
      branchId,
      branchName:
        branchId != null
          ? branchNameById.get(branchId) || `Branch #${branchId}`
          : 'No Branch',
      categoryId: r.category_id != null ? Number(r.category_id) : null,
      categoryName: r.category_name || 'Uncategorized',
      groupCategoryName: rootNameOf(
        r.category_id != null ? Number(r.category_id) : null,
        r.category_name || 'Uncategorized'
      ),
      qty,
      unitPrice,
      costPrice,
      value: qty * unitPrice,
      costValue: qty * costPrice,
      serials: [],
      serialCount: 0,
      minLevel: Number(r.min_level) || 5,
    };
  });

  const branchRank = (row: StockReportRow) =>
    row.branchId != null
      ? branchOrder.get(row.branchId) ?? branchRows.length
      : branchRows.length + 1;
  rows.sort(
    (a, b) =>
      branchRank(a) - branchRank(b) ||
      a.groupCategoryName.localeCompare(b.groupCategoryName) ||
      a.categoryName.localeCompare(b.categoryName) ||
      a.name.localeCompare(b.name)
  );

  if (opts.includeSerials && rows.length) {
    // One query for every serial (array parameter), instead of chunked
    // IN (...) round-trips. Uses idx_serials_product_status. Serials are
    // matched to the product's row in their own branch.
    const byProductBranch = new Map<string, StockReportRow>();
    const firstRowByProduct = new Map<number, StockReportRow>();
    for (const row of rows) {
      byProductBranch.set(`${row.id}:${row.branchId ?? ''}`, row);
      if (!firstRowByProduct.has(row.id)) firstRowByProduct.set(row.id, row);
    }
    const serialParams: any[] = [[...firstRowByProduct.keys()]];
    let branchClause = '';
    if (params.branchId) {
      branchClause = 'AND branch_id = ?';
      serialParams.push(params.branchId);
    }
    const serialRows = await query<any[]>(
      `SELECT product_id, branch_id, serial_number
       FROM product_serials
       WHERE status = 'available' AND product_id = ANY(?::int[]) ${branchClause}
       ORDER BY product_id ASC, branch_id ASC NULLS LAST, serial_number ASC`,
      serialParams
    );
    for (const s of serialRows) {
      if (!s.serial_number) continue;
      // A serial with no branch recorded still belongs to the product —
      // park it on its first row rather than dropping it. A serial in a
      // branch the stock filter excluded stays out of that branch's
      // section (it is not this branch's stock).
      const row =
        byProductBranch.get(
          `${Number(s.product_id)}:${s.branch_id != null ? Number(s.branch_id) : ''}`
        ) ||
        (s.branch_id == null
          ? firstRowByProduct.get(Number(s.product_id))
          : undefined);
      if (row) row.serials.push(String(s.serial_number));
    }
    for (const row of rows) row.serialCount = row.serials.length;
  }

  // Overall summary: distinct products, quantity/value across branches.
  const productTotals = new Map<number, { qty: number; minLevel: number }>();
  for (const row of rows) {
    const entry = productTotals.get(row.id) || { qty: 0, minLevel: row.minLevel };
    entry.qty += row.qty;
    entry.minLevel = Math.max(entry.minLevel, row.minLevel);
    productTotals.set(row.id, entry);
  }
  const summary: StockReportSummary = {
    totalProducts: productTotals.size,
    totalQty: rows.reduce((a, r) => a + r.qty, 0),
    totalValue: rows.reduce((a, r) => a + r.value, 0),
    totalCostValue: rows.reduce((a, r) => a + r.costValue, 0),
    outOfStock: [...productTotals.values()].filter((p) => p.qty <= 0).length,
    lowStock: [...productTotals.values()].filter(
      (p) => p.qty > 0 && p.qty <= p.minLevel
    ).length,
  };

  const branchTotalsMap = new Map<string, StockBranchTotal & { productIds: Set<number> }>();
  for (const row of rows) {
    const key = String(row.branchId ?? '');
    let total = branchTotalsMap.get(key);
    if (!total) {
      total = {
        branchId: row.branchId,
        branchName: row.branchName,
        products: 0,
        qty: 0,
        value: 0,
        costValue: 0,
        productIds: new Set(),
      };
      branchTotalsMap.set(key, total);
    }
    total.productIds.add(row.id);
    total.qty += row.qty;
    total.value += row.value;
    total.costValue += row.costValue;
  }
  const branchTotals: StockBranchTotal[] = [...branchTotalsMap.values()].map(
    ({ productIds, ...total }) => ({ ...total, products: productIds.size })
  );

  const sectionCount = new Set(
    rows.map((r) => `${r.branchId ?? ''}:${r.groupCategoryName}`)
  ).size;

  return { rows, summary, branchTotals, sectionCount, truncated };
}

export interface StockCategoryOption {
  id: number;
  name: string;
  parentId: number | null;
  depth: number;
  /** "Parent › Child" path for the searchable selector. */
  path: string;
}

let categoryMapCache: { map: Map<number, any>; loadedAt: number } | null = null;

async function fetchCategoryMap(): Promise<Map<number, any>> {
  if (categoryMapCache && Date.now() - categoryMapCache.loadedAt < 60_000) {
    return categoryMapCache.map;
  }
  const catRows = await query<any[]>('SELECT id, name, parent_id FROM categories');
  const map = new Map<number, any>(catRows.map((c) => [Number(c.id), c]));
  categoryMapCache = { map, loadedAt: Date.now() };
  return map;
}

/**
 * Just the labels the PDF header needs (selected category path + branch
 * name) — two tiny queries instead of building the full category tree
 * with depth/path for every category on each print.
 */
export async function fetchStockReportLabels(
  categoryId: number | null,
  branchId: number | null
): Promise<{ categoryLabel: string; categoryName: string | null; branchLabel: string }> {
  let categoryLabel = 'All Categories';
  let categoryName: string | null = null;
  let branchLabel = 'All Branches';
  const jobs: Promise<void>[] = [];
  if (categoryId) {
    jobs.push(
      (async () => {
        const catById = await fetchCategoryMap();
        const names: string[] = [];
        let current = catById.get(categoryId);
        const seen = new Set<number>();
        while (current && !seen.has(Number(current.id))) {
          seen.add(Number(current.id));
          names.unshift(current.name);
          current =
            current.parent_id != null ? catById.get(Number(current.parent_id)) : null;
        }
        if (names.length) {
          categoryLabel = names.join(' › ');
          categoryName = names[names.length - 1];
        }
      })()
    );
  }
  if (branchId) {
    jobs.push(
      (async () => {
        const rows = await query<any[]>('SELECT name FROM branches WHERE id = ?', [branchId]);
        if (rows[0]?.name) branchLabel = rows[0].name;
      })()
    );
  }
  await Promise.all(jobs);
  return { categoryLabel, categoryName, branchLabel };
}

/** Categories (with tree depth/path) + branches for the report filters. */
export async function fetchStockReportMeta(): Promise<{
  categories: StockCategoryOption[];
  branches: { id: number; name: string; code: string }[];
}> {
  const [cats, branches] = await Promise.all([
    query<any[]>('SELECT id, name, parent_id FROM categories ORDER BY name ASC'),
    query<any[]>('SELECT id, name, code FROM branches ORDER BY id ASC'),
  ]);

  const byId = new Map<number, any>(cats.map((c) => [Number(c.id), c]));
  const depthOf = (c: any, seen = new Set<number>()): number => {
    const pid = c.parent_id != null ? Number(c.parent_id) : null;
    if (!pid || seen.has(pid) || !byId.has(pid)) return 0;
    seen.add(pid);
    return 1 + depthOf(byId.get(pid), seen);
  };
  const pathOf = (c: any, seen = new Set<number>()): string => {
    const pid = c.parent_id != null ? Number(c.parent_id) : null;
    if (!pid || seen.has(pid) || !byId.has(pid)) return c.name;
    seen.add(pid);
    return `${pathOf(byId.get(pid), seen)} › ${c.name}`;
  };

  const categories = cats
    .map((c) => ({
      id: Number(c.id),
      name: c.name,
      parentId: c.parent_id != null ? Number(c.parent_id) : null,
      depth: depthOf(c),
      path: pathOf(c),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));

  return {
    categories,
    branches: branches.map((b) => ({ id: Number(b.id), name: b.name, code: b.code || '' })),
  };
}

export const STOCK_FILTER_LABELS: Record<StockFilter, string> = {
  all: 'All products',
  in: 'In stock only',
  out: 'Out of stock only',
  low: 'Low stock only',
};
