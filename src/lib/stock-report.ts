import { query } from '@/lib/db';
import { effectivePrice } from '@/lib/pricing';
import {
  availableQtySql,
  isSellableBranch,
  minStockLevelSql,
  RMA_BRANCH_ID,
} from '@/lib/branch-stock';
import {
  branchQtyOf,
  findBrandCategoryIds,
  formatWarrantyDays,
  groupSerialsByBranch,
  sortStockReportRows,
  type StockBranchQty,
  type StockSerialBranchGroup,
} from '@/lib/stock-report-grouping';

export {
  branchQtyOf,
  findBrandCategoryIds,
  formatSerialsByBranch,
  formatWarrantyDays,
  shortBranchLabel,
  groupSerialsByBranch,
  groupStockReportRows,
  sortStockReportRows,
} from '@/lib/stock-report-grouping';
export type {
  StockBranchQty,
  StockBrandGroup,
  StockCategoryGroup,
  StockItemCategoryGroup,
  StockSerialBranchGroup,
} from '@/lib/stock-report-grouping';

/**
 * Stock Report data layer — shared by the on-screen preview
 * (GET /api/admin/stock-report) and the PDF (POST /api/pdf/stock-report)
 * so both always show identical numbers.
 *
 * Logic decisions:
 * - Published products only (drafts/archived are not sellable stock).
 * - Quantity = available stock: inventory.quantity - reserved_qty,
 *   summed over the selected branch (or all SELLABLE branches — the
 *   RMA hub is excluded from all-branch totals, since its units are
 *   not sellable; selecting it explicitly still reports it).
 * - Category selection includes all subcategories (recursive tree).
 * - Grouping is root -> item category -> brand (see
 *   stock-report-grouping.ts), e.g. Accessories -> Keyboard ->
 *   Logitech. All categories: every root with its item categories
 *   and brands. Selecting a root (Accessories): item category ->
 *   brand under it. Selecting an item category or deeper
 *   (Keyboard): brand only, never rolled up to its root ancestor.
 *   The item category is the node directly under the root; deeper
 *   leaves (Gaming Keyboard) roll into it.
 * - Low stock = qty > 0 and qty <= min_stock_level (default 5),
 *   same rule as the dashboard low-stock count.
 * - Unit price = effectivePrice(selling, discount) — the store-wide
 *   price rule. Stock value uses that; cost value uses purchase_cost.
 * - Serials = product_serials with status 'available' (branch-filtered
 *   when a branch is selected), fetched in one array-parameter query
 *   joined to branches. The RMA hub is excluded in All Branches mode,
 *   same as quantity, so serials stay consistent with qty.
 * - Photo style (Saiful's Potaka.Com print): Product | Quantity |
 *   Unit Type | Ware House | Warranty Day(s). All Branches: Ware
 *   House is the warehouse-branch qty (row.warehouseQty, from
 *   branchQty per sellable branch) and serials under the product
 *   name are branch-labelled. branchColumns still lists every
 *   sellable branch (RMA hub excluded) for those lookups.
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
  categoryId: number | null;
  /** Leaf category the product sits in (e.g. '4K Monitor'). */
  categoryName: string;
  /**
   * Top group heading for the report: the root ancestor category
   * (e.g. 'Accessories' for a Gaming Keyboard product) when viewing
   * all categories, or the selected category when one is chosen.
   */
  groupCategoryName: string;
  /**
   * Item category under the top heading (e.g. 'Keyboard' inside
   * Accessories) in all-categories mode or when a root category is
   * selected. '' when an item category/deeper is selected (brand
   * only) or the product sits directly in the root category.
   */
  itemCategoryName: string;
  brandName: string;
  unit: string;
  /** Warranty Day(s) display: 'Product Life Time', day count, '0', ''. */
  warranty: string;
  /**
   * Available qty at the warehouse branch, All Branches mode only
   * (the photo's Ware House column). 0 single-branch / none there.
   */
  warehouseQty: number;
  /** Available quantity now. */
  qty: number;
  unitPrice: number;
  costPrice: number;
  /** qty * unitPrice (selling value) */
  value: number;
  /** qty * costPrice */
  costValue: number;
  /** Available qty per branch, All Branches only (sums to qty). */
  branchQty: StockBranchQty[];
  /** Flat available serials (all shown branches), branch order. */
  serials: string[];
  /** Same serials grouped by the branch each unit sits in. */
  serialsByBranch: StockSerialBranchGroup[];
  serialCount: number;
}

export interface StockReportSummary {
  totalProducts: number;
  totalQty: number;
  /** Grand-total qty per branch (All Branches mode). */
  totalBranchQty: StockBranchQty[];
  totalValue: number;
  totalCostValue: number;
  outOfStock: number;
  lowStock: number;
}

export interface StockBranchColumn {
  id: number;
  name: string;
  code: string;
  /** branches.type ('warehouse' | 'shop' | ...), '' when unknown. */
  type: string;
}

/** Serials printed inside one branch column cell in the PDF. */
export const STOCK_REPORT_MAX_SERIALS_PER_BRANCH = 30;

export interface StockReportResult {
  rows: StockReportRow[];
  summary: StockReportSummary;
  /** Sellable branches in All Branches mode (RMA excluded); [] single. */
  branchColumns: StockBranchColumn[];
  /** True when more products matched than the row cap allowed. */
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

const QTY_EXPR = `COALESCE(SUM(${availableQtySql('inv')}), 0)`;
const MIN_EXPR = minStockLevelSql('inv');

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

  const branchJoin = params.branchId ? 'AND inv.branch_id = ?' : `AND inv.branch_id <> ${RMA_BRANCH_ID}`;
  if (params.branchId) sqlParams.push(params.branchId);

  let having = '';
  if (params.filter === 'in') having = `HAVING ${QTY_EXPR} > 0`;
  else if (params.filter === 'out') having = `HAVING ${QTY_EXPR} <= 0`;
  else if (params.filter === 'low')
    having = `HAVING ${QTY_EXPR} > 0 AND ${QTY_EXPR} <= ${MIN_EXPR}`;

  const raw = await query<any[]>(
    `${ctes.length ? `WITH RECURSIVE ${ctes.join(', ')}` : ''}
     SELECT p.id, p.name, p.sku, p.warranty_period, p.selling_price, p.discount_price,
            p.purchase_cost, p.category_id,
            COALESCE(c.name, 'Uncategorized') AS category_name,
            COALESCE(b.name, 'No Brand') AS brand_name,
            ${QTY_EXPR} AS qty,
            ${MIN_EXPR} AS min_level
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN brands b ON b.id = p.brand_id
     LEFT JOIN inventory inv ON inv.product_id = p.id ${branchJoin}
     WHERE ${where.join(' AND ')}
     GROUP BY p.id, p.name, p.sku, p.warranty_period, p.selling_price, p.discount_price,
              p.purchase_cost, p.category_id, c.name, b.name
     ${having}
     ORDER BY category_name ASC, p.name ASC
     LIMIT ?`,
    [...sqlParams, rowLimit + 1]
  );

  // Resolve each product's grouping names from its category path
  // (root -> item -> leaf, e.g. Accessories > Keyboard > Gaming
  // Keyboard; the tree is max depth 2):
  // - All categories: group = root, item = child of root.
  // - Selected root (Accessories): group = Accessories, item = child
  //   of the selected root on the product's path.
  // - Selected item category or deeper (Keyboard): group = Keyboard,
  //   item = '' (brand only).
  // - Product directly in a root: item = '' (no invented level).
  // The category tree (~1,170 rows) is cached for 60s and lookups are
  // memoized per category, so repeat prints skip this query entirely.
  const { map: catById, brandCategoryIds } = await fetchCategoryTree();
  const groupMemo = new Map<number, { group: string; item: string }>();
  const groupingNamesOf = (
    categoryId: number | null,
    leafName: string
  ): { group: string; item: string } => {
    const selected = params.categoryId ? catById.get(params.categoryId) : null;
    if (categoryId == null || !catById.has(categoryId)) {
      return { group: selected?.name || leafName, item: '' };
    }
    const memoized = groupMemo.get(categoryId);
    if (memoized) return memoized;
    // Path root -> ... -> leaf.
    const path: any[] = [];
    let current = catById.get(categoryId);
    const seen = new Set<number>();
    while (current && !seen.has(Number(current.id))) {
      seen.add(Number(current.id));
      path.unshift(current);
      current =
        current.parent_id != null ? catById.get(Number(current.parent_id)) : null;
    }
    // Brand nodes are not categories: drop them from the path so a
    // product in Accessories > Keyboard > AJAZZ groups under Keyboard,
    // and one in Monitor > Xiaomi groups brand-wise under Monitor
    // (no invented Xiaomi item category).
    const effPath = path.filter((c) => !brandCategoryIds.has(Number(c.id)));
    let result: { group: string; item: string };
    if (!selected) {
      result = { group: effPath[0]?.name || leafName, item: effPath[1]?.name || '' };
    } else if (brandCategoryIds.has(Number(selected.id))) {
      // Legacy/defensive: a brand node was selected (the dropdown no
      // longer offers them). Head the report with the real category
      // above it, brand sections inside.
      const above = effPath[effPath.length - 1];
      result = { group: above?.name || selected.name, item: '' };
    } else {
      const idx = effPath.findIndex((c) => Number(c.id) === params.categoryId);
      if (idx === 0) {
        // Selected a root category: item categories inside it.
        result = { group: selected.name, item: effPath[1]?.name || '' };
      } else {
        // Selected an item category or deeper (or, defensively, the
        // selection is not on this path): brand only.
        result = { group: selected.name, item: '' };
      }
    }
    groupMemo.set(categoryId, result);
    return result;
  };

  const truncated = raw.length > rowLimit;
  const rows: StockReportRow[] = raw.slice(0, rowLimit).map((r) => {
    const qty = Number(r.qty) || 0;
    const unitPrice = effectivePrice(r.selling_price, r.discount_price);
    const costPrice = Number(r.purchase_cost) || 0;
    return {
      id: Number(r.id),
      name: r.name || '',
      sku: r.sku || '',
      categoryId: r.category_id != null ? Number(r.category_id) : null,
      // A brand-node leaf (Accessories > Keyboard > AJAZZ) is not a
      // subcategory label; report the real category above it instead
      // so no "(AJAZZ)" suffix prints under the item.
      categoryName:
        r.category_id != null && brandCategoryIds.has(Number(r.category_id))
          ? (() => {
              let cur = catById.get(Number(r.category_id));
              const seen = new Set<number>();
              while (cur && brandCategoryIds.has(Number(cur.id)) && !seen.has(Number(cur.id))) {
                seen.add(Number(cur.id));
                cur = cur.parent_id != null ? catById.get(Number(cur.parent_id)) : null;
              }
              return cur?.name || r.category_name || 'Uncategorized';
            })()
          : r.category_name || 'Uncategorized',
      ...(() => {
        const g = groupingNamesOf(
          r.category_id != null ? Number(r.category_id) : null,
          r.category_name || 'Uncategorized'
        );
        return { groupCategoryName: g.group, itemCategoryName: g.item };
      })(),
      brandName: r.brand_name || 'No Brand',
      unit: 'Pcs',
      warranty: formatWarrantyDays(r.warranty_period),
      warehouseQty: 0,
      qty,
      unitPrice,
      costPrice,
      value: qty * unitPrice,
      costValue: qty * costPrice,
      branchQty: [],
      serials: [],
      serialsByBranch: [],
      serialCount: 0,
    };
  });

  const sortedRows = sortStockReportRows(rows);
  rows.length = 0;
  rows.push(...sortedRows);

  if (opts.includeSerials && rows.length) {
    // One query for every serial (array parameter), instead of chunked
    // IN (...) round-trips. Uses idx_serials_product_status.
    const byId = new Map(rows.map((r) => [r.id, r]));
    const serialParams: any[] = [rows.map((r) => r.id)];
    let branchClause = `AND ps.branch_id <> ${RMA_BRANCH_ID}`;
    if (params.branchId) {
      branchClause = 'AND ps.branch_id = ?';
      serialParams.push(params.branchId);
    }
    // Join branches so All Branches can label each serial with the
    // branch it sits in; a serial whose branch row is missing still
    // shows, labelled by branch id, never silently dropped.
    const serialRows = await query<any[]>(
      `SELECT ps.product_id, ps.serial_number, ps.branch_id,
              COALESCE(b.name, 'Branch ' || ps.branch_id::text) AS branch_name
       FROM product_serials ps
       LEFT JOIN branches b ON b.id = ps.branch_id
       WHERE ps.status = 'available' AND ps.product_id = ANY(?::int[]) ${branchClause}
       ORDER BY ps.product_id ASC, ps.branch_id ASC, ps.serial_number ASC`,
      serialParams
    );
    const entriesByProduct = new Map<
      number,
      { branchId: number | null; branchName: string; serial: string }[]
    >();
    for (const s of serialRows) {
      if (!s.serial_number) continue;
      const productId = Number(s.product_id);
      const list = entriesByProduct.get(productId) || [];
      list.push({
        branchId: s.branch_id != null ? Number(s.branch_id) : null,
        branchName: s.branch_name || 'Unknown branch',
        serial: String(s.serial_number),
      });
      entriesByProduct.set(productId, list);
    }
    for (const row of rows) {
      row.serialsByBranch = groupSerialsByBranch(entriesByProduct.get(row.id) || []);
      row.serials = row.serialsByBranch.flatMap((g) => g.serials);
      row.serialCount = row.serials.length;
    }
  }

  // All Branches: per-branch qty (Ware House column + totals).
  // Branches are every sellable branch (RMA hub excluded, as in
  // qty/serials), plus any branch id stock or serials actually sit
  // in. Per-branch qty uses the same available definition
  // (quantity - reserved_qty), summed over inventory rows (no unique
  // product+branch constraint exists).
  let branchColumns: StockBranchColumn[] = [];
  if (!params.branchId) {
    const branchRows = await query<any[]>(
      'SELECT id, name, code, type FROM branches ORDER BY id ASC'
    );
    const columnById = new Map<number, StockBranchColumn>();
    for (const b of branchRows) {
      const id = Number(b.id);
      if (!isSellableBranch(id, b.type)) continue;
      columnById.set(id, { id, name: b.name || `Branch ${id}`, code: b.code || '', type: b.type || '' });
    }
    const ensureColumn = (branchId: number, name?: string) => {
      if (branchId === RMA_BRANCH_ID || columnById.has(branchId)) return;
      const known = branchRows.find((b) => Number(b.id) === branchId);
      columnById.set(branchId, {
        id: branchId,
        name: name || known?.name || `Branch ${branchId}`,
        code: known?.code || '',
        type: known?.type || '',
      });
    };

    if (rows.length) {
      const byId = new Map(rows.map((r) => [r.id, r]));
      const invRows = await query<any[]>(
        `SELECT inv.product_id, inv.branch_id,
                COALESCE(SUM(${availableQtySql('inv')}), 0) AS qty
         FROM inventory inv
         WHERE inv.product_id = ANY(?::int[])
           AND inv.branch_id <> ${RMA_BRANCH_ID}
         GROUP BY inv.product_id, inv.branch_id
         ORDER BY inv.branch_id ASC`,
        [rows.map((r) => r.id)]
      );
      for (const inv of invRows) {
        const row = byId.get(Number(inv.product_id));
        const branchId = Number(inv.branch_id);
        if (!row || !Number.isFinite(branchId)) continue;
        ensureColumn(branchId);
        row.branchQty.push({ branchId, qty: Number(inv.qty) || 0 });
      }
      // Serials in a branch with no inventory row still need that
      // branch listed for labelling/warehouse lookup.
      for (const row of rows) {
        for (const g of row.serialsByBranch) {
          if (g.branchId != null) ensureColumn(g.branchId, g.branchName);
        }
        row.branchQty.sort((a, b) => a.branchId - b.branchId);
      }
    }
    branchColumns = [...columnById.values()].sort((a, b) => a.id - b.id);
    // Ware House column (photo style): qty at the warehouse branch.
    const warehouse = branchColumns.find(
      (c) => c.type === 'warehouse' || /warehouse/i.test(c.name)
    );
    if (warehouse) {
      for (const row of rows) row.warehouseQty = branchQtyOf(row.branchQty, warehouse.id);
    }
  }

  const totalBranchQty: StockBranchQty[] = branchColumns.map((col) => ({
    branchId: col.id,
    qty: rows.reduce((a, r) => a + branchQtyOf(r.branchQty, col.id), 0),
  }));

  const summary: StockReportSummary = {
    totalProducts: rows.length,
    totalQty: rows.reduce((a, r) => a + r.qty, 0),
    totalBranchQty,
    totalValue: rows.reduce((a, r) => a + r.value, 0),
    totalCostValue: rows.reduce((a, r) => a + r.costValue, 0),
    outOfStock: rows.filter((r) => r.qty <= 0).length,
    lowStock: rows.filter((r) => r.qty > 0).length, // refined below
  };
  // Low-stock count needs min_level, which only exists on raw rows.
  summary.lowStock = raw
    .slice(0, rowLimit)
    .filter((r) => Number(r.qty) > 0 && Number(r.qty) <= (Number(r.min_level) || 5)).length;

  return { rows, summary, branchColumns, truncated };
}

export interface StockCategoryOption {
  id: number;
  name: string;
  parentId: number | null;
  depth: number;
  /** "Parent › Child" path for the searchable selector. */
  path: string;
}

let categoryMapCache: {
  map: Map<number, any>;
  brandCategoryIds: Set<number>;
  loadedAt: number;
} | null = null;

async function fetchCategoryTree(): Promise<{
  map: Map<number, any>;
  brandCategoryIds: Set<number>;
}> {
  if (categoryMapCache && Date.now() - categoryMapCache.loadedAt < 60_000) {
    return categoryMapCache;
  }
  const [catRows, brandRows] = await Promise.all([
    query<any[]>('SELECT id, name, parent_id FROM categories'),
    query<any[]>('SELECT name FROM brands'),
  ]);
  const map = new Map<number, any>(catRows.map((c) => [Number(c.id), c]));
  // Brands are not categories: much of the tree is Root -> Item ->
  // Brand (Accessories > Mouse > AJAZZ). Those brand nodes are hidden
  // from the category dropdown and rolled up in grouping.
  const brandCategoryIds = findBrandCategoryIds(
    catRows.map((c) => ({
      id: Number(c.id),
      name: c.name,
      parentId: c.parent_id != null ? Number(c.parent_id) : null,
    })),
    brandRows.map((b) => b.name || '')
  );
  categoryMapCache = { map, brandCategoryIds, loadedAt: Date.now() };
  return categoryMapCache;
}

async function fetchCategoryMap(): Promise<Map<number, any>> {
  return (await fetchCategoryTree()).map;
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
  const [cats, brandRows, branches] = await Promise.all([
    query<any[]>('SELECT id, name, parent_id FROM categories ORDER BY name ASC'),
    query<any[]>('SELECT name FROM brands'),
    query<any[]>('SELECT id, name, code FROM branches ORDER BY id ASC'),
  ]);
  // Brands are not categories — brand nodes in the tree (Accessories >
  // Mouse > AJAZZ, Monitor > Xiaomi) never appear in the dropdown.
  const brandCategoryIds = findBrandCategoryIds(
    cats.map((c) => ({
      id: Number(c.id),
      name: c.name,
      parentId: c.parent_id != null ? Number(c.parent_id) : null,
    })),
    brandRows.map((b) => b.name || '')
  );
  const realCats = cats.filter((c) => !brandCategoryIds.has(Number(c.id)));

  const byId = new Map<number, any>(realCats.map((c) => [Number(c.id), c]));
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

  const categories = realCats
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
