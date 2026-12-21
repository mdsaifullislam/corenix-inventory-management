import { query } from '@/lib/db';
import { effectivePrice } from '@/lib/pricing';

/**
 * Stock Report data layer — shared by the on-screen preview
 * (GET /api/admin/stock-report) and the PDF (POST /api/pdf/stock-report)
 * so both always show identical numbers.
 *
 * Logic decisions:
 * - Published products only (drafts/archived are not sellable stock).
 * - Quantity = available stock: inventory.quantity - reserved_qty,
 *   summed over the selected branch (or all branches).
 * - Category selection includes all subcategories (recursive tree).
 * - Low stock = qty > 0 and qty <= min_stock_level (default 5),
 *   same rule as the dashboard low-stock count.
 * - Unit price = effectivePrice(selling, discount) — the store-wide
 *   price rule. Stock value uses that; cost value uses purchase_cost.
 * - Serials = product_serials with status 'available' (branch-filtered
 *   when a branch is selected), fetched in one array-parameter query.
 * - Opening / In / Out come from inventory_transactions in the selected
 *   period (default: 1st of current month to today). In = purchase_receipt,
 *   transfer_in, rma_in; Out = sale, transfer_out, damaged, rma_out;
 *   adjustment/unknown types fall back to the quantity sign. Quantity
 *   signs in that table are inconsistent across writers (POS sale is
 *   negative, online-order sale and transfer_out are positive), so the
 *   type decides and ABS(quantity) is used. Opening = Closing - In + Out.
 *   Movement history is sparse in the Dec-3 data (136 rows), so most
 *   products honestly show Opening = Closing, In = Out = 0.
 */

export type StockFilter = 'all' | 'in' | 'out' | 'low';

export interface StockReportParams {
  categoryId: number | null;
  branchId: number | null;
  filter: StockFilter;
  /** Movement period start, YYYY-MM-DD (inclusive). */
  fromDate: string;
  /** Movement period end / as-on date, YYYY-MM-DD (inclusive). */
  toDate: string;
}

export interface StockReportRow {
  id: number;
  name: string;
  sku: string;
  categoryId: number | null;
  /** Leaf category the product sits in (e.g. '4K Monitor'). */
  categoryName: string;
  /**
   * Group heading for the report: the root ancestor category
   * (e.g. 'Monitor' for a '4K Monitor' product) when viewing all
   * categories, or the selected category when one is chosen.
   */
  groupCategoryName: string;
  brandName: string;
  unit: string;
  /** Closing quantity (available stock now). */
  qty: number;
  openingQty: number;
  inQty: number;
  outQty: number;
  unitPrice: number;
  costPrice: number;
  /** qty * unitPrice (selling value) */
  value: number;
  /** qty * costPrice */
  costValue: number;
  serials: string[];
  serialCount: number;
}

export interface StockReportSummary {
  totalProducts: number;
  totalQty: number;
  totalOpeningQty: number;
  totalInQty: number;
  totalOutQty: number;
  totalValue: number;
  totalCostValue: number;
  outOfStock: number;
  lowStock: number;
}

export interface StockReportResult {
  rows: StockReportRow[];
  summary: StockReportSummary;
  /** True when more products matched than the row cap allowed. */
  truncated: boolean;
}

/** Hard cap on product rows in one report (PDF + preview summary). */
export const STOCK_REPORT_MAX_ROWS = 5000;
/** Serials printed per product in the PDF; the rest become "+N more". */
export const STOCK_REPORT_MAX_SERIALS_PER_PRODUCT = 100;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(v: unknown): string | null {
  const s = String(v ?? '');
  if (!DATE_RE.test(s)) return null;
  const d = new Date(`${s}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : s;
}

export function parseStockReportParams(input: {
  categoryId?: unknown;
  branchId?: unknown;
  filter?: unknown;
  fromDate?: unknown;
  toDate?: unknown;
}): StockReportParams {
  const cat = Number(input.categoryId);
  const branch = Number(input.branchId);
  const filter = ['in', 'out', 'low'].includes(String(input.filter))
    ? (String(input.filter) as StockFilter)
    : 'all';
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;
  let fromDate = validDate(input.fromDate) || monthStart;
  let toDate = validDate(input.toDate) || today;
  if (fromDate > toDate) [fromDate, toDate] = [toDate, fromDate];
  return {
    categoryId: Number.isFinite(cat) && cat > 0 ? Math.trunc(cat) : null,
    branchId: Number.isFinite(branch) && branch > 0 ? Math.trunc(branch) : null,
    filter,
    fromDate,
    toDate,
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

  const raw = await query<any[]>(
    `${ctes.length ? `WITH RECURSIVE ${ctes.join(', ')}` : ''}
     SELECT p.id, p.name, p.sku, p.selling_price, p.discount_price,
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
     GROUP BY p.id, p.name, p.sku, p.selling_price, p.discount_price,
              p.purchase_cost, p.category_id, c.name, b.name
     ${having}
     ORDER BY category_name ASC, p.name ASC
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
    return {
      id: Number(r.id),
      name: r.name || '',
      sku: r.sku || '',
      categoryId: r.category_id != null ? Number(r.category_id) : null,
      categoryName: r.category_name || 'Uncategorized',
      groupCategoryName: rootNameOf(
        r.category_id != null ? Number(r.category_id) : null,
        r.category_name || 'Uncategorized'
      ),
      brandName: r.brand_name || 'No Brand',
      unit: 'Pcs',
      qty,
      openingQty: qty,
      inQty: 0,
      outQty: 0,
      unitPrice,
      costPrice,
      value: qty * unitPrice,
      costValue: qty * costPrice,
      serials: [],
      serialCount: 0,
    };
  });

  rows.sort(
    (a, b) =>
      a.groupCategoryName.localeCompare(b.groupCategoryName) ||
      a.brandName.localeCompare(b.brandName) ||
      a.name.localeCompare(b.name)
  );

  // Opening / In / Out from inventory_transactions in the period.
  if (rows.length) {
    const byId = new Map(rows.map((r) => [r.id, r]));
    const moveParams: any[] = [rows.map((r) => r.id), params.fromDate, params.toDate];
    let branchClause = '';
    if (params.branchId) {
      branchClause = 'AND branch_id = ?';
      moveParams.push(params.branchId);
    }
    const moveRows = await query<any[]>(
      `SELECT product_id,
              COALESCE(SUM(CASE
                WHEN transaction_type IN ('purchase_receipt','transfer_in','rma_in')
                  THEN ABS(quantity)
                WHEN transaction_type IN ('sale','transfer_out','damaged','rma_out')
                  THEN 0
                WHEN quantity > 0 THEN quantity ELSE 0 END), 0) AS in_qty,
              COALESCE(SUM(CASE
                WHEN transaction_type IN ('sale','transfer_out','damaged','rma_out')
                  THEN ABS(quantity)
                WHEN transaction_type IN ('purchase_receipt','transfer_in','rma_in')
                  THEN 0
                WHEN quantity < 0 THEN ABS(quantity) ELSE 0 END), 0) AS out_qty
       FROM inventory_transactions
       WHERE product_id = ANY(?::int[])
         AND created_at >= ?::date
         AND created_at < (?::date + INTERVAL '1 day')
         ${branchClause}
       GROUP BY product_id`,
      moveParams
    );
    for (const m of moveRows) {
      const row = byId.get(Number(m.product_id));
      if (!row) continue;
      row.inQty = Number(m.in_qty) || 0;
      row.outQty = Number(m.out_qty) || 0;
      row.openingQty = row.qty - row.inQty + row.outQty;
    }
  }

  if (opts.includeSerials && rows.length) {
    // One query for every serial (array parameter), instead of chunked
    // IN (...) round-trips. Uses idx_serials_product_status.
    const byId = new Map(rows.map((r) => [r.id, r]));
    const serialParams: any[] = [rows.map((r) => r.id)];
    let branchClause = '';
    if (params.branchId) {
      branchClause = 'AND branch_id = ?';
      serialParams.push(params.branchId);
    }
    const serialRows = await query<any[]>(
      `SELECT product_id, serial_number
       FROM product_serials
       WHERE status = 'available' AND product_id = ANY(?::int[]) ${branchClause}
       ORDER BY product_id ASC, serial_number ASC`,
      serialParams
    );
    for (const s of serialRows) {
      const row = byId.get(Number(s.product_id));
      if (row && s.serial_number) row.serials.push(String(s.serial_number));
    }
    for (const row of rows) row.serialCount = row.serials.length;
  }

  const summary: StockReportSummary = {
    totalProducts: rows.length,
    totalQty: rows.reduce((a, r) => a + r.qty, 0),
    totalOpeningQty: rows.reduce((a, r) => a + r.openingQty, 0),
    totalInQty: rows.reduce((a, r) => a + r.inQty, 0),
    totalOutQty: rows.reduce((a, r) => a + r.outQty, 0),
    totalValue: rows.reduce((a, r) => a + r.value, 0),
    totalCostValue: rows.reduce((a, r) => a + r.costValue, 0),
    outOfStock: rows.filter((r) => r.qty <= 0).length,
    lowStock: rows.filter((r) => r.qty > 0).length, // refined below
  };
  // Low-stock count needs min_level, which only exists on raw rows.
  summary.lowStock = raw
    .slice(0, rowLimit)
    .filter((r) => Number(r.qty) > 0 && Number(r.qty) <= (Number(r.min_level) || 5)).length;

  return { rows, summary, truncated };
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
