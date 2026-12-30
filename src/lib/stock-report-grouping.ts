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

/** Available qty of one product at one branch (All Branches columns). */
export interface StockBranchQty {
  branchId: number;
  qty: number;
}

export interface GroupableStockRow {
  /** Top heading: root category, or the selected category. */
  groupCategoryName: string;
  /** Item category under the top heading; '' = no item level. */
  itemCategoryName?: string;
  brandName: string;
  name: string;
  qty: number;
  value: number;
  /**
   * Per-branch available qty, All Branches mode only (one report
   * column per branch). Sums to `qty`. Empty/absent single-branch.
   */
  branchQty?: StockBranchQty[];
}

export interface StockBrandGroup<T extends GroupableStockRow> {
  name: string;
  rows: T[];
  totalQty: number;
  totalValue: number;
  /** Per-branch subtotal qty, aligned under the branch columns. */
  totalBranchQty: StockBranchQty[];
}

export interface StockItemCategoryGroup<T extends GroupableStockRow> {
  /** '' when there is no item level (brand-only report). */
  name: string;
  brands: StockBrandGroup<T>[];
  totalProducts: number;
  totalQty: number;
  totalValue: number;
  totalBranchQty: StockBranchQty[];
}

export interface StockCategoryGroup<T extends GroupableStockRow> {
  name: string;
  items: StockItemCategoryGroup<T>[];
  /** All brands across item categories, flattened (counts/labels). */
  brands: StockBrandGroup<T>[];
  totalProducts: number;
  totalQty: number;
  totalValue: number;
  totalBranchQty: StockBranchQty[];
}

/** Add a row's per-branch qty into a group's running branch totals. */
function addBranchQty(totals: StockBranchQty[], row: GroupableStockRow): void {
  for (const bq of row.branchQty || []) {
    const existing = totals.find((t) => t.branchId === bq.branchId);
    if (existing) existing.qty += bq.qty;
    else totals.push({ branchId: bq.branchId, qty: bq.qty });
  }
  totals.sort((a, b) => a.branchId - b.branchId);
}

/** Qty for one branch column from a per-branch list (0 when absent). */
export function branchQtyOf(list: StockBranchQty[] | undefined, branchId: number): number {
  return list?.find((b) => b.branchId === branchId)?.qty ?? 0;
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
        totalBranchQty: [],
      };
      categories.set(catKey, category);
      itemsByCategory.set(catKey, new Map());
    }

    const itemName = (row.itemCategoryName || '').trim();
    const itemKey = `${catKey}\u0000${normalize(itemName)}`;
    const itemMap = itemsByCategory.get(catKey)!;
    let item = itemMap.get(itemKey);
    if (!item) {
      item = { name: itemName, brands: [], totalProducts: 0, totalQty: 0, totalValue: 0, totalBranchQty: [] };
      itemMap.set(itemKey, item);
      category.items.push(item);
      brandsByItem.set(itemKey, new Map());
    }

    const brandMap = brandsByItem.get(itemKey)!;
    const brandKey = normalize(row.brandName) || 'no brand';
    let brand = brandMap.get(brandKey);
    if (!brand) {
      brand = { name: row.brandName.trim() || 'No Brand', rows: [], totalQty: 0, totalValue: 0, totalBranchQty: [] };
      brandMap.set(brandKey, brand);
      item.brands.push(brand);
    }

    category.name = betterDisplayName(category.name, row.groupCategoryName);
    if (itemName) item.name = betterDisplayName(item.name, itemName);
    brand.name = betterDisplayName(brand.name, row.brandName);
    brand.rows.push(row);
    brand.totalQty += row.qty;
    brand.totalValue += row.value;
    addBranchQty(brand.totalBranchQty, row);
    item.totalProducts += 1;
    item.totalQty += row.qty;
    item.totalValue += row.value;
    addBranchQty(item.totalBranchQty, row);
    category.totalProducts += 1;
    category.totalQty += row.qty;
    category.totalValue += row.value;
    addBranchQty(category.totalBranchQty, row);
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

/**
 * Brand nodes hiding in the category tree.
 *
 * The catalogue tree is largely Root -> Item -> Brand (e.g.
 * Accessories > Mouse > AJAZZ, Monitor > Xiaomi): in the Dec-2026
 * catalogue 667 of 1,170 category rows are named after a brand in the
 * brands table, plus 162 more brand rows whose brand is missing from
 * that table (ZOTAC, MCHOSE, INNO3D...). Brands are not categories
 * (Saiful), so the Stock Report category dropdown must not offer them
 * and grouping must roll products in them up to the real category
 * above. A node counts as a brand node when either:
 *  1. its name matches a brand name (case/punctuation-insensitive,
 *     trailing "(Intel)"/"(AMD)" style suffix stripped), or
 *  2. at least 30% of its siblings (and at least 2 of them) match
 *     rule 1 — a brand-level parent such as Graphics Card, or
 *     Bluetooth Speakers where only 6 of 16 brand children exist in
 *     the brands table (Ikarao, LDNIO, QCY... do not) — AND its own
 *     name carries no generic category word / parent word / root
 *     name. That keeps real categories sitting among brands (Gaming
 *     Monitor, Feature Phone, Graphics Tablet, Mobile Accessories,
 *     Portable Speaker) while catching ZOTAC-style rows. Validated
 *     against the full Dec-2026 tree: the 30% line hides exactly the
 *     Bluetooth Speakers / IP Phone / PABX / Feature Phone brand
 *     children and no real category; the next parent below it
 *     (Drones, 1 of 6) holds real subcategories.
 * Roots are never brand nodes.
 */
const GENERIC_CATEGORY_WORDS = new Set([
  'monitor','phone','tablet','accessory','cable','keyboard','mouse',
  'camera','pc','laptop','speaker','headphone','earphone','earbud',
  'neckband','microphone','webcam','watch','printer','scanner',
  'router','ups','battery','charger','stand','bag','case','cover',
  'adapter','converter','machine','system','software','console',
  'chair','desk','pad','arm','pen','holder','cooler','fan','light',
  'lamp','dryer','oven','cooker','blender','drone','gamepad',
  'controller','hub','dock','enclosure','casing','motherboard',
  'processor','ram','ssd','hdd','storage','memory','card','bank',
  'organizer','filter','flash','trigger','cabinet','softbox',
  'grinder','blower','drill','sander','saw','screwdriver','switcher',
  'interface','caddy','display','lens','studio','gaming','wireless',
  'wired','portable','curved','touch','feature','mobile','graphic',
]);
/** Lowercase words, singularized ("Speakers" -> "speaker"). */
const categoryWords = (name: string): string[] =>
  name
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) =>
      w.endsWith('ies') && w.length > 3
        ? `${w.slice(0, -3)}y`
        : w.endsWith('s') && w.length > 3
          ? w.slice(0, -1)
          : w
    );
const brandKey = (name: string) =>
  name.replace(/\(.*?\)/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function findBrandCategoryIds(
  categories: { id: number; name: string; parentId: number | null }[],
  brandNames: string[]
): Set<number> {
  const brandKeys = new Set(brandNames.map(brandKey).filter(Boolean));
  const byId = new Map(categories.map((c) => [c.id, c]));
  const rootNameOf = (c: { parentId: number | null }): string => {
    let cur: any = c; const seen = new Set<number>();
    while (cur?.parentId != null && byId.has(cur.parentId) && !seen.has(cur.id)) {
      seen.add(cur.id); cur = byId.get(cur.parentId);
    }
    return (cur?.name || '').toLowerCase();
  };
  const siblings = new Map<number, typeof categories>();
  for (const c of categories) {
    if (c.parentId == null) continue;
    const list = siblings.get(c.parentId) || [];
    list.push(c); siblings.set(c.parentId, list);
  }
  // Fixed point: heuristic brand leaves teach the detector their brand
  // name, which can reveal the same brand as a leaf elsewhere
  // (Security > DVR > Jovision, whose brand was missing from `brands`
  // but present as a heuristic leaf under another parent). Iterate
  // until stable so the app and the separation SQL agree exactly and
  // re-running the SQL changes nothing. Validated on the Dec-2026
  // tree: one extra leaf (Jovision), no true category swallowed.
  let result = new Set<number>();
  for (;;) {
    const named = new Set<number>();
    for (const c of categories) {
      if (c.parentId != null && brandKeys.has(brandKey(c.name))) named.add(c.id);
    }
    result = new Set(named);
    for (const c of categories) {
      if (c.parentId == null || result.has(c.id)) continue;
      const sibs = siblings.get(c.parentId) || [];
      if (sibs.length < 3) continue;
      const matched = sibs.filter((s) => named.has(s.id)).length;
      if (matched < 2 || matched / sibs.length < 0.3) continue;
      const lower = c.name.toLowerCase();
      const words = categoryWords(c.name);
      const parentName = (byId.get(c.parentId)?.name || '').toLowerCase();
      if (words.some((w) => GENERIC_CATEGORY_WORDS.has(w))) continue;
      if (parentName && lower.includes(parentName)) continue;
      const parentWords = categoryWords(parentName).filter((w) => w.length > 2);
      if (words.some((w) => parentWords.includes(w))) continue;
      const rootName = rootNameOf(c);
      if (rootName && lower.includes(rootName)) continue;
      result.add(c.id);
    }
    let grew = false;
    for (const id of result) {
      const key = brandKey(byId.get(id)?.name || '');
      if (key && !brandKeys.has(key)) { brandKeys.add(key); grew = true; }
    }
    if (!grew) break;
  }
  return result;
}

/**
 * Serials grouped by the branch each unit sits in. All Branches
 * prints a separate column per branch (Saiful), each branch's
 * serials inside its own column cell; a single selected branch
 * needs no label — every serial is there.
 */
export interface StockSerialBranchGroup {
  branchId: number | null;
  branchName: string;
  serials: string[];
}

/** Group flat {branch, serial} entries, branches in id order. */
export function groupSerialsByBranch(
  entries: { branchId: number | null; branchName: string; serial: string }[]
): StockSerialBranchGroup[] {
  const byBranch = new Map<string, StockSerialBranchGroup>();
  for (const e of entries) {
    if (!e.serial) continue;
    const key = e.branchId != null ? `id:${e.branchId}` : `name:${e.branchName}`;
    let group = byBranch.get(key);
    if (!group) {
      group = { branchId: e.branchId, branchName: e.branchName, serials: [] };
      byBranch.set(key, group);
    }
    group.serials.push(e.serial);
  }
  return [...byBranch.values()].sort((a, b) => {
    if (a.branchId != null && b.branchId != null) return a.branchId - b.branchId;
    return a.branchName.localeCompare(b.branchName);
  });
}

/**
 * Render branch-grouped serials as text (PDF cell): one branch per
 * line when `labelBranches`, plain comma list otherwise. `maxSerials`
 * caps the total shown across branches; the remainder is "+N more".
 */
export function formatSerialsByBranch(
  groups: StockSerialBranchGroup[],
  opts: {
    maxSerials?: number;
    labelBranches: boolean;
    /** Photo style: serials spaced wide, no commas. */
    spaced?: boolean;
    /** Photo style: 'Warehouse' / 'Shop 1' instead of full names. */
    shortLabels?: boolean;
  }
): string {
  const total = groups.reduce((a, g) => a + g.serials.length, 0);
  if (!total) return '—';
  const joiner = opts.spaced ? '    ' : ', ';
  const max = opts.maxSerials ?? total;
  let budget = max;
  const lines: string[] = [];
  for (const group of groups) {
    if (budget <= 0) break;
    const shown = group.serials.slice(0, budget);
    budget -= shown.length;
    lines.push(
      opts.labelBranches
        ? `${opts.shortLabels ? shortBranchLabel(group.branchName) : group.branchName}: ${shown.join(joiner)}`
        : shown.join(joiner)
    );
  }
  const extra = total - Math.min(total, max);
  if (extra > 0 && lines.length)
    lines[lines.length - 1] += `${opts.spaced ? '    ' : ', '}+${extra} more`;
  return lines.join('\n');
}

/**
 * Warranty Day(s) cell, photo style: 'Product Life Time' for lifetime
 * warranties, otherwise a plain day count. products.warranty_period is
 * free text in the catalogue ('1 Year Official Warranty', '03 years
 * Service Warranty (No parts warranty)', '6 Months', '07 Days Brand
 * warranty.', 'Lifetime Warranty', 'No Warranty', 'HPE 3Y Tech Care',
 * 'One-year Apple warranty'...). Years = 365 days, months = 30 days
 * (photo: 3 years prints 1095, 1 year prints 365). No warranty = 0.
 * Unrecognised text prints blank rather than inventing a number.
 */
const WARRANTY_WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};
export function formatWarrantyDays(raw: string | null | undefined): string {
  const text = (raw || '').trim();
  if (!text) return '';
  const lower = text.toLowerCase();
  if (/life\s*time/.test(lower)) return 'Product Life Time';
  const numUnit = lower.match(
    /(\d+(?:\.\d+)?)\s*-?\s*(years?|yrs?|y\b|months?|mos?\b|days?)\b/
  );
  if (numUnit) {
    const n = parseFloat(numUnit[1]);
    const unit = numUnit[2];
    const days = unit.startsWith('y')
      ? n * 365
      : unit.startsWith('m')
        ? n * 30
        : n;
    return String(Math.round(days));
  }
  const wordUnit = lower.match(
    /\b(one|two|three|four|five|six|seven|eight|nine|ten)\s*-?\s*(years?|months?|days?)\b/
  );
  if (wordUnit) {
    const n = WARRANTY_WORD_NUMBERS[wordUnit[1]];
    const unit = wordUnit[2];
    const days = unit.startsWith('y') ? n * 365 : unit.startsWith('m') ? n * 30 : n;
    return String(days);
  }
  if (/^no\b|no[-\s]?warranty|no parts warranty|not applicable/.test(lower)) return '0';
  return '';
}

/** Short branch label for serial lines: 'Warehouse', 'Shop 1', ... */
export function shortBranchLabel(name: string): string {
  if (/warehouse/i.test(name)) return 'Warehouse';
  const shop = name.match(/shop\s*\d+/i);
  if (shop) return shop[0].replace(/\s+/, ' ').replace(/^s/i, 'S');
  return name;
}
