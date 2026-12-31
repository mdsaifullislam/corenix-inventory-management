import { query } from '@/lib/db';
import { findBrandCategoryIds } from '@/lib/stock-report-grouping';

/**
 * Categories and brands are separate taxonomies.
 *
 * The legacy catalogue contains brand leaves inside `categories`
 * (Phone > Samsung, Accessories > Mouse > AJAZZ). Those rows are kept
 * only as inactive redirect tombstones after
 * scripts/separate-brand-categories.sql runs. Every category list,
 * picker, menu, filter, report and URL resolver must therefore use
 * this separation instead of trusting `categories` alone: a brand may
 * appear as a brand filter/link (products.brand_id), never as a
 * category.
 *
 * Tombstone identity is STABLE, never name-derived:
 * scripts/brand-tombstone-identity.sql (also applied by
 * separate-brand-categories.sql) marks each tombstone row with
 * `categories.is_brand_tombstone = 1` and points
 * `categories.tombstone_brand_id` at its brand (ON DELETE SET NULL).
 * Once any marked row exists those columns are authoritative and the
 * name heuristic is not consulted at all, so renaming a brand cannot
 * resurrect its tombstones as categories, deleting a brand cannot
 * either (the flag stays, only the brand pointer nulls), and renaming
 * a brand onto a true category's name cannot hide that category.
 * The brand routes additionally reject a new/renamed brand whose name
 * matches a true category, and refresh stored tombstone redirect
 * URLs when a brand slug changes.
 *
 * Before that script runs (columns absent, or present but nothing
 * marked yet) identity falls back to the catalogue-validated name
 * detector in stock-report-grouping.ts PLUS the fingerprint the
 * separation script left on every tombstone it created: inactive,
 * non-root, link_url pointing at an ancestor category slug
 * (/<true-category> or /<true-category>?brand=<slug>) instead of its
 * own slug. The fingerprint survives brand rename/delete, so already
 * separated tombstones stay hidden even pre-script.
 *
 * Failure mode is FAIL-CLOSED. If the separation cannot be loaded
 * (DB error) callers must never fall back to the raw categories table:
 * that resurrects all ~829 brand tombstones as categories. A stale
 * cached separation is served when one exists (it still hides every
 * tombstone); with no cache a degraded separation is returned whose
 * brandCategoryIds contains every id, so category lists/menus/filters
 * come back empty and tombstone URLs redirect to /products until the
 * DB recovers. Write paths that need a trustworthy separation check
 * `sep.degraded` and refuse (503) instead of guessing.
 */
export interface CategoryBrandSeparation {
  categories: any[];
  brands: any[];
  brandCategoryIds: Set<number>;
  trueCategories: any[];
  categoryById: Map<number, any>;
  brandById: Map<number, any>;
  /** Brand-category id -> brand its products carry (stable
   * tombstone_brand_id, else dominant product brand, else the
   * leaf-name brand, else tombstone link_url brand). */
  brandByCategoryId: Map<number, any>;
  /** True when the DB load failed and this is the fail-closed
   * placeholder: brandCategoryIds matches every id, lists are empty.
   * Never cache-trust it for writes. */
  degraded: boolean;
  /** True when is_brand_tombstone/tombstone_brand_id columns exist
   * and at least one tombstone is marked, i.e. identity is stable. */
  hasStableTombstoneIdentity: boolean;
}

export const normalizeTaxonomyKey = (name: string) =>
  String(name || '').replace(/\(.*?\)/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const normalizeKey = normalizeTaxonomyKey;

/** A Set that contains every id: the fail-closed degraded state. */
class AllCategoryIds extends Set<number> {
  has(_value: number): boolean {
    return true;
  }
}

function degradedSeparation(): CategoryBrandSeparation {
  return {
    categories: [],
    brands: [],
    brandCategoryIds: new AllCategoryIds(),
    trueCategories: [],
    categoryById: new Map(),
    brandById: new Map(),
    brandByCategoryId: new Map(),
    degraded: true,
    hasStableTombstoneIdentity: false,
  };
}

/**
 * Fingerprint of a tombstone created by separate-brand-categories.sql,
 * used only until the stable identity columns are marked. Inactive
 * non-root row whose link_url redirects to an ancestor category slug
 * (optionally ?brand=<slug>) rather than to its own slug. Independent
 * of brand names, so brand rename/delete cannot resurrect the row.
 */
export function isStoredBrandTombstone(category: any, categoryById: Map<number, any>): boolean {
  if (!category || category.parent_id == null) return false;
  if (Number(category.is_active ?? 1) === 1) return false;
  const link = String(category.link_url || '').trim();
  const m = link.match(/^\/([^/?#]+)(?:\?([^#]*))?$/);
  if (!m) return false;
  if (m[2] !== undefined && !/^brand=[^&]+$/.test(m[2])) return false;
  let targetSlug = m[1];
  try { targetSlug = decodeURIComponent(targetSlug); } catch { /* keep raw */ }
  if (!targetSlug || targetSlug === String(category.slug || '')) return false;
  let cur = categoryById.get(Number(category.parent_id));
  const seen = new Set<number>();
  while (cur && !seen.has(Number(cur.id))) {
    if (String(cur.slug || '') === targetSlug) return true;
    seen.add(Number(cur.id));
    cur = cur.parent_id == null ? null : categoryById.get(Number(cur.parent_id));
  }
  return false;
}

let cache: { value: CategoryBrandSeparation; at: number } | null = null;
let inFlight: Promise<CategoryBrandSeparation> | null = null;
// Bumped on invalidate: a load that started before a brand/category
// edit must not repopulate the cache with pre-edit identity/slugs.
let generation = 0;
const TTL_MS = 30_000;
/** After a failed load, serve stale/degraded this long before retrying. */
const FAILURE_RETRY_MS = 5_000;

export function invalidateCategoryBrandSeparation() {
  cache = null;
  inFlight = null;
  generation++;
}

async function loadCategoryBrandSeparation(): Promise<CategoryBrandSeparation> {
  const [categories, brands] = await Promise.all([
    query<any[]>(`SELECT * FROM categories ORDER BY order_index ASC, name ASC`),
    query<any[]>(`SELECT * FROM brands ORDER BY name ASC`),
  ]);
  const cats = (categories || []).map((c: any) => ({ ...c, id: Number(c.id), parent_id: c.parent_id == null ? null : Number(c.parent_id) }));
  const brandRows = (brands || []).map((b: any) => ({ ...b, id: Number(b.id) }));
  const categoryById = new Map(cats.map((c: any) => [c.id, c]));
  const brandById = new Map(brandRows.map((b: any) => [b.id, b]));

  // Stable identity wins outright once marked. The name heuristic is
  // only a pre-script fallback: it must never add or remove a
  // tombstone afterwards, or a brand rename/delete would resurrect
  // tombstones and a rename onto a category name would hide it.
  const markedIds = new Set<number>(
    cats.filter((c: any) => Number(c.is_brand_tombstone ?? 0) === 1).map((c: any) => c.id)
  );
  const hasStableTombstoneIdentity = markedIds.size > 0;
  let brandCategoryIds: Set<number>;
  if (hasStableTombstoneIdentity) {
    brandCategoryIds = markedIds;
  } else {
    brandCategoryIds = findBrandCategoryIds(
      cats.map((c: any) => ({ id: c.id, name: String(c.name || ''), parentId: c.parent_id })),
      brandRows.map((b: any) => String(b.name || ''))
    );
    for (const c of cats) {
      if (isStoredBrandTombstone(c, categoryById)) brandCategoryIds.add(c.id);
    }
  }

  const brandByKey = new Map<string, any>();
  for (const b of brandRows) {
    const key = normalizeKey(b.name);
    if (key && !brandByKey.has(key)) brandByKey.set(key, b);
  }
  const brandByCategoryId = new Map<number, any>();
  const stableBrandCategoryIds = new Set<number>();
  for (const c of cats) {
    if (!brandCategoryIds.has(c.id)) continue;
    const stableBrand = c.tombstone_brand_id == null ? null : brandById.get(Number(c.tombstone_brand_id));
    if (stableBrand) {
      // Authoritative across renames: redirect uses the brand's
      // current slug. After brand deletion the FK nulls this and the
      // fallbacks below simply find nothing, leaving a redirect to
      // the true category with no brand filter.
      brandByCategoryId.set(c.id, stableBrand);
      stableBrandCategoryIds.add(c.id);
      continue;
    }
    const brand = brandByKey.get(normalizeKey(c.name));
    if (brand) brandByCategoryId.set(c.id, brand);
  }
  // A leaf name is not always the products' brand: Phone > Redmi holds
  // 9 Xiaomi-brand phones and no Redmi brand row exists. Redirects and
  // legacy category filters must land on the brand the products
  // actually carry, otherwise /phone?brand=redmi is an empty page.
  // Before the SQL moves products, use each leaf's dominant product
  // brand; after it, the tombstone link_url the SQL stored
  // (/phone?brand=xiaomi) carries the same answer. Neither overrides
  // a stable tombstone_brand_id.
  if (brandCategoryIds.size) {
    const ids = [...brandCategoryIds].map((n) => Number(n)).filter(Number.isFinite);
    const rows = await query<any[]>(
      `SELECT category_id, brand_id, COUNT(*) AS n FROM products
        WHERE category_id IN (${ids.join(',')}) AND brand_id IS NOT NULL
        GROUP BY category_id, brand_id`
    ).catch((error: any) => {
      // Identity is already known; only the redirect brand degrades
      // to leaf-name/link_url. Tombstones stay hidden either way.
      console.error('Category/brand separation: dominant-brand lookup failed:', error?.message || error);
      return [];
    });
    const best = new Map<number, { brandId: number; n: number }>();
    for (const r of rows || []) {
      const cid = Number(r.category_id); const bid = Number(r.brand_id); const n = Number(r.n) || 0;
      if (!best.has(cid) || n > best.get(cid)!.n) best.set(cid, { brandId: bid, n });
    }
    for (const [cid, v] of best) {
      if (stableBrandCategoryIds.has(cid)) continue;
      const brand = brandById.get(v.brandId);
      if (brand) brandByCategoryId.set(cid, brand);
    }
    const brandBySlug = new Map(brandRows.map((b: any) => [String(b.slug || ''), b]));
    for (const c of cats) {
      if (!brandCategoryIds.has(c.id) || best.has(c.id) || stableBrandCategoryIds.has(c.id)) continue;
      const m = String(c.link_url || '').match(/[?&]brand=([^&]+)/);
      let slug = m ? m[1] : '';
      try { slug = decodeURIComponent(slug); } catch { /* keep raw */ }
      const brand = slug ? brandBySlug.get(slug) : null;
      if (brand) brandByCategoryId.set(c.id, brand);
    }
  }
  return {
    categories: cats,
    brands: brandRows,
    brandCategoryIds,
    trueCategories: cats.filter((c: any) => !brandCategoryIds.has(c.id)),
    categoryById,
    brandById,
    brandByCategoryId,
    degraded: false,
    hasStableTombstoneIdentity,
  };
}

export async function getCategoryBrandSeparation(): Promise<CategoryBrandSeparation> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  if (inFlight) return inFlight;
  const gen = generation;
  inFlight = loadCategoryBrandSeparation()
    .then((value) => {
      if (gen === generation) cache = { value, at: Date.now() };
      return value;
    })
    .catch((error: any) => {
      // Fail closed, never open: returning/throwing into callers'
      // `.catch(() => null)` fallbacks used to expose every brand
      // tombstone as a category. Serve the stale separation if we
      // have one; otherwise the degraded all-ids placeholder.
      console.error('Category/brand separation load failed; failing closed:', error?.message || error);
      const fallback = cache && !cache.value.degraded ? cache.value : degradedSeparation();
      // Brief negative cache so a DB outage is not retried per request.
      if (gen === generation) {
        cache = { value: fallback, at: Date.now() - TTL_MS + FAILURE_RETRY_MS };
      }
      return fallback;
    })
    .finally(() => { if (gen === generation) inFlight = null; });
  return inFlight;
}

export function trueCategoryOf(sep: CategoryBrandSeparation, categoryId: number | null | undefined): any | null {
  let cur = categoryId ? sep.categoryById.get(Number(categoryId)) : null;
  const seen = new Set<number>();
  while (cur && sep.brandCategoryIds.has(cur.id) && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = cur.parent_id ? sep.categoryById.get(cur.parent_id) : null;
  }
  return cur || null;
}

export function filterTrueCategories<T extends { id: any }>(sep: CategoryBrandSeparation | null, rows: T[] | null | undefined): T[] {
  // No separation = unknown which rows are brand tombstones: show
  // none rather than resurrecting them as categories.
  if (!sep || sep.degraded) return [];
  return (rows || []).filter((r) => !sep.brandCategoryIds.has(Number(r.id)));
}

/** Replace a legacy brand-leaf category on product rows with its true parent category. */
export function withTrueCategory<T extends Record<string, any>>(sep: CategoryBrandSeparation | null, rows: T[] | null | undefined): T[] {
  if (!sep || sep.degraded) {
    // Unknown whether category_id is a brand tombstone: do not
    // present it as the product's category at all.
    return (rows || []).map((row) => ({
      ...row,
      category_id: null,
      ...(row.category_name !== undefined ? { category_name: '' } : {}),
      ...(row.category_slug !== undefined ? { category_slug: '' } : {}),
    }));
  }
  return (rows || []).map((row) => {
    const categoryId = Number(row.category_id);
    if (!categoryId || !sep.brandCategoryIds.has(categoryId)) return row;
    const parent = trueCategoryOf(sep, categoryId);
    if (!parent) return row;
    return {
      ...row,
      category_id: parent.id,
      ...(row.category_name !== undefined ? { category_name: parent.name } : {}),
      ...(row.category_slug !== undefined ? { category_slug: parent.slug } : {}),
    };
  });
}

/**
 * Normalize a product assignment: brand leaf -> true parent category,
 * brand preserved; the leaf's brand only fills a missing brand_id.
 * Throws when the separation is degraded: assigning a product without
 * knowing whether the category is a brand tombstone could resurrect
 * the leaf, so the write fails closed instead.
 */
export async function normalizeProductCategoryBrand(categoryId: any, brandId: any) {
  const sep = await getCategoryBrandSeparation();
  if (sep.degraded) {
    throw new Error('Category/brand separation is temporarily unavailable; please retry.');
  }
  const cid = Number(categoryId) || null;
  const bid = Number(brandId) || null;
  if (!cid || !sep.brandCategoryIds.has(cid)) return { categoryId: cid, brandId: bid, changed: false };
  const parent = trueCategoryOf(sep, cid);
  const leafBrand = sep.brandByCategoryId.get(cid);
  return {
    categoryId: parent?.id ?? cid,
    brandId: bid ?? leafBrand?.id ?? null,
    changed: true,
  };
}

/** Old brand-category URL -> true category filtered by that brand. */
export function brandCategoryRedirect(sep: CategoryBrandSeparation, category: any): string | null {
  if (!category || !sep.brandCategoryIds.has(Number(category.id))) return null;
  const parent = trueCategoryOf(sep, Number(category.id));
  if (!parent) return '/products';
  const brand = sep.brandByCategoryId.get(Number(category.id));
  return brand ? `/${parent.slug}?brand=${brand.slug}` : `/${parent.slug}`;
}

export function categoryNameIsBrand(sep: CategoryBrandSeparation, name: string): any | null {
  const key = normalizeKey(name);
  return sep.brands.find((b) => normalizeKey(b.name) === key) || null;
}

/**
 * True category whose name a brand would collide with. Creating or
 * renaming a brand onto a true category's name must be rejected:
 * pre-script the name detector would hide that category, and even
 * with stable identity the two taxonomies would be indistinguishable
 * in admin pickers and search.
 */
export function trueCategoryNamed(sep: CategoryBrandSeparation, name: string): any | null {
  const key = normalizeKey(name);
  if (!key) return null;
  return sep.trueCategories.find((c) => normalizeKey(c.name) === key) || null;
}
