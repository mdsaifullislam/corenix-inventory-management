/**
 * Stock Report grouping — root category -> item category -> brand.
 *
 * One shared, pure (no DB) grouping used by BOTH the on-screen preview
 * and the PDF so they can never drift. Saiful's hierarchy, e.g.
 * Accessories -> Keyboard -> Logitech:
 *
 *   Category: Accessories           <- root category (fresh PDF page)
 *     Keyboard                      <- item category (child of root)
 *       Brand: Fantech
 *         <items, alphabetical>
 *         Brand Subtotal — Fantech
 *       Brand: Logitech
 *         <items, alphabetical>
 *         Brand Subtotal — Logitech
 *       Item Category Total — Keyboard
 *     Mouse
 *       ...
 *     Category Total — Accessories
 *   Grand Total
 *
 * Which levels appear depends on the selection (resolved in
 * stock-report.ts, which fills the row fields below):
 * - All categories:      root -> item category -> brand.
 * - Selected root (Accessories): item category -> brand, under the
 *   Accessories heading/page.
 * - Selected item category or deeper (Keyboard): brand only, under
 *   the Keyboard heading/page — `itemCategoryName` is '' then, and
 *   renderers skip the item heading and item total.
 * - Products sitting directly in a root category also get
 *   `itemCategoryName` '' (no invented item level).
 *
 * The category tree is root -> item -> leaf (max depth 2 in the
 * catalogue, e.g. Accessories > Keyboard > Gaming Keyboard), so the
 * item category is the node directly under the root; deeper leaves
 * roll into it.
 *
 * Grouping merges case/whitespace variants of the same category/item/
 * brand name into one section instead of splitting it into two, and
 * sorts every level alphabetically regardless of row arrival order.
 * The same item/brand name under two roots (Keyboard exists under
 * both Accessories and Gaming) stays separate per root.
 */

export interface GroupableStockRow {
  /** Top heading: root category, or the selected category. */
  groupCategoryName: string;
  /** Item category under the top heading; '' = no item level. */
  itemCategoryName?: string;
  brandName: string;
  name: string;
  qty: number;
  value: number;
}

export interface StockBrandGroup<T extends GroupableStockRow> {
  name: string;
  rows: T[];
  totalQty: number;
  totalValue: number;
}

export interface StockItemCategoryGroup<T extends GroupableStockRow> {
  /** '' when there is no item level (brand-only report). */
  name: string;
  brands: StockBrandGroup<T>[];
  totalProducts: number;
  totalQty: number;
  totalValue: number;
}

export interface StockCategoryGroup<T extends GroupableStockRow> {
  name: string;
  items: StockItemCategoryGroup<T>[];
  /** All brands across item categories, flattened (counts/labels). */
  brands: StockBrandGroup<T>[];
  totalProducts: number;
  totalQty: number;
  totalValue: number;
}

const normalize = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
/** Prefer a properly-cased display name over an all-lowercase variant. */
const betterDisplayName = (current: string, candidate: string): string => {
  const next = candidate.trim();
  if (!next) return current;
  const currentAllLower = current === current.toLowerCase() && current !== current.toUpperCase();
  const nextHasUpper = next !== next.toLowerCase();
  return currentAllLower && nextHasUpper ? next : current;
};
const byName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

/** Sort rows Category -> Item Category -> Brand -> Item (alphabetical). */
export function sortStockReportRows<T extends GroupableStockRow>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      byName(a.groupCategoryName, b.groupCategoryName) ||
      byName(a.itemCategoryName || '', b.itemCategoryName || '') ||
      byName(a.brandName, b.brandName) ||
      byName(a.name, b.name)
  );
}

/** Group rows into Category -> Item Category -> Brand sections. */
export function groupStockReportRows<T extends GroupableStockRow>(
  rows: T[]
): StockCategoryGroup<T>[] {
  const categories = new Map<string, StockCategoryGroup<T>>();
  const itemsByCategory = new Map<string, Map<string, StockItemCategoryGroup<T>>>();
  const brandsByItem = new Map<string, Map<string, StockBrandGroup<T>>>();

  for (const row of sortStockReportRows(rows)) {
    const catKey = normalize(row.groupCategoryName) || 'uncategorized';
    let category = categories.get(catKey);
    if (!category) {
      category = {
        name: row.groupCategoryName.trim() || 'Uncategorized',
        items: [],
        brands: [],
        totalProducts: 0,
        totalQty: 0,
        totalValue: 0,
      };
      categories.set(catKey, category);
      itemsByCategory.set(catKey, new Map());
    }

    const itemName = (row.itemCategoryName || '').trim();
    const itemKey = `${catKey}\u0000${normalize(itemName)}`;
    const itemMap = itemsByCategory.get(catKey)!;
    let item = itemMap.get(itemKey);
    if (!item) {
      item = { name: itemName, brands: [], totalProducts: 0, totalQty: 0, totalValue: 0 };
      itemMap.set(itemKey, item);
      category.items.push(item);
      brandsByItem.set(itemKey, new Map());
    }

    const brandMap = brandsByItem.get(itemKey)!;
    const brandKey = normalize(row.brandName) || 'no brand';
    let brand = brandMap.get(brandKey);
    if (!brand) {
      brand = { name: row.brandName.trim() || 'No Brand', rows: [], totalQty: 0, totalValue: 0 };
      brandMap.set(brandKey, brand);
      item.brands.push(brand);
    }

    category.name = betterDisplayName(category.name, row.groupCategoryName);
    if (itemName) item.name = betterDisplayName(item.name, itemName);
    brand.name = betterDisplayName(brand.name, row.brandName);
    brand.rows.push(row);
    brand.totalQty += row.qty;
    brand.totalValue += row.value;
    item.totalProducts += 1;
    item.totalQty += row.qty;
    item.totalValue += row.value;
    category.totalProducts += 1;
    category.totalQty += row.qty;
    category.totalValue += row.value;
  }

  // sortStockReportRows already yields alphabetical order; sort again
  // explicitly so the guarantee does not depend on insertion order.
  // The unnamed item group ('') sorts first.
  const groups = [...categories.values()].sort((a, b) => byName(a.name, b.name));
  for (const group of groups) {
    group.items.sort((a, b) => byName(a.name, b.name));
    for (const item of group.items) {
      item.brands.sort((a, b) => byName(a.name, b.name));
      for (const brand of item.brands) brand.rows.sort((a, b) => byName(a.name, b.name));
    }
    group.brands = group.items.flatMap((item) => item.brands);
  }
  return groups;
}
