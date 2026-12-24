/**
 * Stock Report grouping — item-wise, brand-wise.
 *
 * One shared, pure (no DB) grouping used by BOTH the on-screen preview
 * and the PDF so they can never drift:
 *
 *   Category: Keyboard            <- selected category (incl. all its
 *     Brand: Fantech                 subcategories) or, when viewing all
 *       <items, alphabetical>        categories, each root category
 *       Brand Subtotal — Fantech
 *     Brand: Logitech
 *       <items, alphabetical>
 *       Brand Subtotal — Logitech
 *     Category Total — Keyboard
 *   Grand Total
 *
 * Rows carry `groupCategoryName` (selected category, or root ancestor
 * in all-categories mode — resolved in stock-report.ts) and
 * `brandName`. Grouping merges case/whitespace variants of the same
 * category/brand name into one section instead of splitting a brand
 * into two, and sorts categories, brands and items alphabetically
 * regardless of the order rows arrive in.
 */

export interface GroupableStockRow {
  groupCategoryName: string;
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

export interface StockCategoryGroup<T extends GroupableStockRow> {
  name: string;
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

/** Sort rows Category -> Brand -> Item (all alphabetical). */
export function sortStockReportRows<T extends GroupableStockRow>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      byName(a.groupCategoryName, b.groupCategoryName) ||
      byName(a.brandName, b.brandName) ||
      byName(a.name, b.name)
  );
}

/** Group rows into Category -> Brand sections with subtotals. */
export function groupStockReportRows<T extends GroupableStockRow>(
  rows: T[]
): StockCategoryGroup<T>[] {
  const categories = new Map<string, StockCategoryGroup<T>>();
  const brandsByCategory = new Map<string, Map<string, StockBrandGroup<T>>>();

  for (const row of sortStockReportRows(rows)) {
    const catKey = normalize(row.groupCategoryName) || 'uncategorized';
    let category = categories.get(catKey);
    if (!category) {
      category = {
        name: row.groupCategoryName.trim() || 'Uncategorized',
        brands: [],
        totalProducts: 0,
        totalQty: 0,
        totalValue: 0,
      };
      categories.set(catKey, category);
      brandsByCategory.set(catKey, new Map());
    }

    const brandMap = brandsByCategory.get(catKey)!;
    const brandKey = normalize(row.brandName) || 'no brand';
    let brand = brandMap.get(brandKey);
    if (!brand) {
      brand = { name: row.brandName.trim() || 'No Brand', rows: [], totalQty: 0, totalValue: 0 };
      brandMap.set(brandKey, brand);
      category.brands.push(brand);
    }

    category.name = betterDisplayName(category.name, row.groupCategoryName);
    brand.name = betterDisplayName(brand.name, row.brandName);
    brand.rows.push(row);
    brand.totalQty += row.qty;
    brand.totalValue += row.value;
    category.totalProducts += 1;
    category.totalQty += row.qty;
    category.totalValue += row.value;
  }

  // sortStockReportRows already yields alphabetical order; sort again
  // explicitly so the guarantee does not depend on insertion order.
  const groups = [...categories.values()].sort((a, b) => byName(a.name, b.name));
  for (const group of groups) {
    group.brands.sort((a, b) => byName(a.name, b.name));
    for (const brand of group.brands) brand.rows.sort((a, b) => byName(a.name, b.name));
  }
  return groups;
}
